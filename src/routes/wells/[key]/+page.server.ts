import { error, redirect } from '@sveltejs/kit';
import { PROPERTIES } from '$lib/leaco/ops/properties';
import { injectorPeriod, wellStatus } from '$lib/leaco/ops/status';
import { currentSince, fitPoints, neighbours, runEvents, shutdownsSince } from '$lib/leaco/wells/detail';
import { dailyStatus, lastDays } from '$lib/leaco/wells/history';
import { byName, wellRows } from '$lib/leaco/wells/list';
import { pumperNotes } from '$lib/leaco/wells/notes';
import { GROUPS } from '$lib/leaco/documents/library';
import { hasGrantedScope, hasPermission } from '$lib/server/auth/guards';
import type { Brief } from '$lib/leaco/documents/brief';
import { briefsFor } from '$lib/server/leaco/documentBriefs';
import { documentsForWell } from '$lib/server/leaco/documentLibrary';
import { loadDashboard } from '$lib/server/leaco/dashboardLoad';
import { dormantNow, issuesForAsset, loadRules, refreshIssues } from '$lib/server/leaco/issues';
import { statusHistory } from '$lib/server/leaco/statusHistory';
import { notesForWell } from '$lib/server/leaco/wellNotes';
import { complianceForWell } from '$lib/server/leaco/wellTests';
import { permitLimits } from '$lib/server/leaco/wellPermits';
import { mitDue } from '$lib/leaco/wells/tests';
import { overLimit } from '$lib/leaco/wells/permits';
import type { PageServerLoad } from './$types';

/**
 * One well or injector (direction A, "Well detail" artboard): status, runtime or water by day,
 * run/stop history, lease production, issues and tickets, notes, readings, location, state
 * record and IDs. Everything comes from the same sources as the Overview; anything a source
 * doesn't give reads "No data". Run/stop history is the app's own record of Amplified's status
 * changes (Amplified keeps only the current status), so it starts when recording began.
 */
const MAP_W = 340;
const MAP_H = 200;

export const load: PageServerLoad = async ({ locals, params, url }) => {
	if (!locals.user) throw redirect(303, `/api/auth/google/login?redirectTo=${encodeURIComponent(url.pathname)}`);
	const key = params.key;
	if (!/^[A-Za-z0-9_.#-]{1,120}$/.test(key)) throw error(404, 'No well with that ID');

	const dashboard = await loadDashboard();
	void refreshIssues(dashboard);
	const ops = dashboard.ops;
	const snap = dashboard.live.status === 'ok' || dashboard.live.status === 'error' ? dashboard.live.snapshot : null;
	const asset = ops?.assets.find((a) => a.key === key) ?? null;
	const live = snap?.wells[key] ?? null;
	if (!asset && !live) throw error(404, 'No well or injector with that ID');

	const now = Date.now();
	// The whole history on hand: every day the dashboard has (30 in Amplified mode), at least 14.
	const shown = Math.max(14, ops?.dates.length ?? 0);
	const days = lastDays(shown, now);
	const since30 = now - 30 * 86_400_000;
	// Dropbox files about this well, only for people granted documents:read (as on /documents).
	const canReadDocs = hasGrantedScope(locals.user, 'DOCUMENTS_READ');
	const [events, issues, files, noteHistory, compliance, permits, rules] = await Promise.all([
		statusHistory(key, new Date(Math.min(Date.parse(`${days[0]}T00:00:00Z`), since30))).catch(() => []),
		issuesForAsset(key).catch(() => []),
		canReadDocs ? documentsForWell(key).catch(() => null) : Promise.resolve(null),
		// Every pumper note Amplified holds for the well (it keeps the history; nothing is stored here).
		live ? notesForWell(live.customerAssetId) : Promise.resolve(null),
		// Last pressure tests (read from the test files in the background) and state notices.
		complianceForWell(key, now),
		// Permitted injection pressure (read from the injection orders in the background).
		permitLimits().catch(() => null),
		loadRules().catch(() => null)
	]);
	const pumper = pumperNotes(
		noteHistory,
		live?.latestNote ?? (asset?.pumperNote ? { text: asset.pumperNote, at: null, author: null } : null)
	);

	const open = issues.filter((i) => i.status === 'OPEN' || i.status === 'CONTRACTOR_SENT');
	const rows = wellRows(ops, snap, open, now, await dormantNow(snap, now).catch(() => null));
	const row = rows.find((r) => r.key === key)!;
	const kind = row.kind;

	// Prev / next on the same lease (or property, when Amplified has no lease for it).
	const mates = rows.filter((r) => (row.lease ? r.lease === row.lease : r.area === row.area)).sort(byName);
	const { prev, next } = neighbours(mates, key);

	// Day by day across the dashboard's dates: runtime % (producer) or barrels (injector).
	const dates = ops?.dates ?? [];
	const daily = new Map((live?.daily ?? []).map((d) => [d.day, d.value]));
	const series = dates.map((date, i) => {
		const day = asset?.days[i];
		const fromReport = kind === 'injector' && day ? (day.volumeSource === 'reading' ? day.volume : null) : null;
		return { date, value: fromReport ?? daily.get(date) ?? null };
	});

	// Injectors: status and pressure per day, from the daily volumes (or the reports).
	const reportDays =
		ops && asset && asset.days.some((d) => d.status !== null || d.pressure !== null)
			? ops.dates.map((date, i) => {
					const p = { s: i, e: i };
					const day = asset.days[i];
					return {
						date,
						status: asset.kind === 'well' ? wellStatus(asset, p) : injectorPeriod(asset, p).status,
						volume: day?.volumeSource === 'reading' ? day.volume : null,
						pressure: day?.pressure ?? null
					};
				})
			: null;

	// Lease production: Amplified's ledger for this well's lease; the property's when there is no lease.
	const lease = row.lease ? (snap?.leases.find((l) => l.name === row.lease) ?? null) : null;
	const leaseDays = new Map((lease?.days ?? []).map((d) => [d.day, d]));
	const production = ops
		? {
				scope: lease ? ('lease' as const) : ('property' as const),
				name: lease?.name ?? PROPERTIES[row.area].name,
				producers: rows.filter((r) => r.kind === 'well' && (lease ? r.lease === lease.name : r.area === row.area)).length,
				days: ops.dates.map((date, i) => {
					if (lease) {
						const d = leaseDays.get(date);
						return { date, oil: d?.oil ?? null, water: d?.water ?? null };
					}
					const a = ops.areas[row.area][i];
					return { date, oil: a?.oil ?? null, water: (ops.mode === 'reports' ? a?.water : a?.producedWater) ?? null };
				})
			}
		: null;

	const notes = asset
		? asset.days
				.map((d, i) => ({ date: ops!.dates[i], notes: d.notes }))
				.filter((d) => d.notes.length)
				.slice(-6)
				.reverse()
		: [];

	// The mini map: this property's located wells and injectors, fitted to the card.
	const points = fitPoints(
		rows.filter((r) => r.area === row.area),
		MAP_W,
		MAP_H
	).map((p) => ({ key: p.key, name: p.name, kind: p.kind, state: p.state, x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }));

	// Injectors have no Amplified run status (their state comes from the daily volume), so a
	// recorded "since" only means something for producing wells.
	const recordedStatus = live && kind === 'well' ? (live.status ?? 'None') : null;

	const documents = files
		? {
				total: files.length,
				// Each group's newest few; files that fit no group come last as "Other files".
				groups: [...GROUPS.map((g) => ({ key: g.key as string | null, title: g.title })), { key: null, title: 'Other files' }]
					.map((g) => {
						const all = files.filter((f) => f.group === g.key);
						return { ...g, count: all.length, files: all.slice(0, 4).map((f) => ({ id: f.id, name: f.name, modifiedAt: f.modifiedAt, extraction: f.extraction, group: f.group })) };
					})
					.filter((g) => g.count)
			}
		: null;
	// What each listed file says, under its name.
	const briefs = documents
		? await briefsFor(documents.groups.flatMap((g) => g.files), documents.groups.map((g) => g.files.map((x) => x.id))).catch(() => ({}) as Record<string, Brief>)
		: ({} as Record<string, Brief>);
	return {
		key,
		now,
		canChange: hasPermission(locals.user, 'ISSUES_MANAGE'),
		canText: hasPermission(locals.user, 'CONTRACTORS_TEXT'),
		syncedAt: snap?.syncedAt ?? null,
		mode: ops?.mode ?? null,
		row: { name: row.name, kind, state: row.state, lease: row.lease, area: row.area, property: PROPERTIES[row.area].name, value: row.value, checkIn: row.checkIn, checkInSource: row.checkInSource, dormantDays: row.dormantDays },
		latestDay: dates.at(-1) ?? null,
		prev: prev ? { key: prev.key, name: prev.name } : null,
		next: next ? { key: next.key, name: next.name } : null,
		asset: asset
			? {
					lat: asset.lat,
					lon: asset.lon,
					api: asset.api,
					stateName: asset.stateName,
					operator: asset.operator,
					landType: asset.landType,
					amplifiedId: asset.amplifiedId,
					customerId: asset.customerId,
					idNote: asset.idNote,
					pumperNote: asset.pumperNote,
					controlMode: asset.controlMode
				}
			: null,
		live: live
			? {
					status: live.status,
					runtimeYesterday: live.runtimeYesterday,
					tubingPressure: live.tubingPressure,
					casingPressure: live.casingPressure,
					injectionPressure: live.injectionPressure ?? null,
					injectionPressureAt: live.injectionPressureAt ?? null,
					casingPressureAt: live.casingPressureAt ?? null,
					tubingPressureAt: live.tubingPressureAt ?? null,
					casingSensor: live.casingSensor,
					lastConnection: live.lastConnection,
					tickets: live.tickets,
					linkNote: live.linkNote,
					customerAssetId: live.customerAssetId,
					amplifiedId: live.amplifiedId
				}
			: null,
		since: recordedStatus ? currentSince(events, recordedStatus) : null,
		shutdowns30: shutdownsSince(events, since30),
		recordingFrom: events.length ? (events[0].observedAt as string) : null,
		notLinked: snap?.notLinked[key] ?? null,
		days,
		recorded: dailyStatus(events, days),
		runEvents: runEvents(events).filter((e) => Date.parse(e.at) >= since30 || e.lastedMs === null),
		series,
		reportDays,
		production,
		notes,
		pumper,
		issues,
		// What the tests and notices say is shown to everyone signed in, like issue text; the files
		// they were read from are named and linked only with documents:read.
		compliance: {
			...compliance,
			// The five-year MIT applies to injectors (19.15.26.11 NMAC); producers get none.
			mit: kind === 'injector' ? ((m) => ('file' in m ? { ...m, file: canReadDocs ? m.file : null } : m))(mitDue(compliance.tests, now, rules?.mit_due.threshold ?? undefined)) : null,
			permit:
				kind === 'injector' && permits
					? (() => {
							const limit = permits.byWell.get(key) ?? null;
							const near = limit && live ? overLimit(live, limit, rules?.injector_over_permit.threshold ?? undefined) : null;
							return {
								limit: limit ? { ...limit, file: canReadDocs ? limit.file : null } : null,
								near: near ? { share: near.share, psi: near.psi, over: near.psi > (limit?.maxPsi ?? Infinity) } : null,
								unread: permits.unread,
								files: permits.files,
								reading: permits.reading
							};
						})()
					: null,
			tests: {
				latest: compliance.tests.latest.map((t) => ({ ...t, file: canReadDocs ? t.file : null })),
				history: compliance.tests.history.map((t) => ({ ...t, file: canReadDocs ? t.file : null, files: canReadDocs ? t.files : [] }))
			},
			notices: compliance.notices?.map((n) => ({ ...n, file: canReadDocs ? n.file : null })) ?? null
		},
		canReadDocs,
		documents,
		briefs,
		map: { width: MAP_W, height: MAP_H, points }
	};
};

