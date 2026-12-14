import { z } from 'zod';
import { buildFacts, type DispatchFacts } from '$lib/leaco/dispatch/facts';
import { composeText, MAX_DESCRIPTION, NEEDS, type Need } from '$lib/leaco/dispatch/message';
import { MAX_TRIP, medianReplyMinutes, replyText } from '$lib/leaco/dispatch/assign';
import { choicePrompt, keyword, parseChoice, phoneText, toE164 } from '$lib/leaco/dispatch/replies';
import { loadDashboard } from '$lib/server/leaco/dashboardLoad';
import { loadRules } from '$lib/server/leaco/issues';
import { prisma } from '$lib/server/prisma';
import { textingTrial } from '$lib/server/settings';
import { sendText, trialTemplate } from '$lib/server/sms/twilio';

/**
 * Text contractor: dispatch texts, the contractor's replies in the same thread, and the repair
 * report read on the issue. Routes check site permissions (Text contractors to send and pick the
 * report; See or Text contractors to read threads) except the Twilio webhooks, which check Twilio's signature. Audit metadata never holds phone numbers or text.
 */

/** A job stays open for replies while its issue is unresolved, and for a week after it resolves. */
const AFTER_RESOLVE_MS = 7 * 86_400_000;

export type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };

/** The facts a draft is made from, for one issue. */
export async function factsForIssue(issueId: string): Promise<DispatchFacts | null> {
	const issue = await prisma.leacoIssue.findUnique({ where: { id: issueId } });
	if (!issue) return null;
	const [dashboard, rules] = await Promise.all([loadDashboard(), loadRules()]);
	const snap = dashboard.live.status === 'none' ? null : dashboard.live.snapshot;
	const live = snap?.wells[issue.assetKey] ?? null;
	const asset = dashboard.ops?.assets.find((a) => a.key === issue.assetKey) ?? null;
	return buildFacts({
		issue: { ...issue, firstSeenAt: issue.firstSeenAt.toISOString() },
		lease: live?.leaseName ?? null,
		asset,
		live,
		rules
	});
}

/** A contractor as the Assign panel shows them: open jobs, how fast they reply, where they've worked. */
export type ContractorOption = {
	id: string;
	name: string;
	company: string | null;
	phone: string;
	optedOut: boolean;
	/** Open jobs, one per trip: the well and its property. */
	openJobs: { assetName: string; property: string | null; lease: string | null }[];
	/** "usually replies in 25 min", or null when they've never replied. */
	replies: string | null;
	/** How many jobs they've had at each property. */
	jobsByProperty: Record<string, number>;
};

export async function listContractors(): Promise<ContractorOption[]> {
	const since = new Date(Date.now() - AFTER_RESOLVE_MS);
	const rows = await prisma.contractor.findMany({
		orderBy: { name: 'asc' },
		include: {
			workOrders: {
				select: {
					id: true,
					tripId: true,
					status: true,
					sentAt: true,
					issue: { select: { assetName: true, assetKey: true, property: true, status: true, resolvedAt: true } },
					events: { where: { direction: 'INBOUND' }, orderBy: { createdAt: 'asc' }, take: 1, select: { createdAt: true } }
				},
				orderBy: { sentAt: 'desc' }
			}
		}
	});
	const live = await liveLeases();
	return rows.map((c) => {
		// A trip's partner jobs hold no texts; count the trip once, by its first job.
		const primary = c.workOrders.filter((o) => !o.tripId || o.tripId === o.id);
		const open = c.workOrders.filter((o) => o.status === 'OPEN' && (o.issue.status !== 'RESOLVED' || (o.issue.resolvedAt && o.issue.resolvedAt >= since)));
		const jobsByProperty: Record<string, number> = {};
		for (const o of c.workOrders) if (o.issue.property) jobsByProperty[o.issue.property] = (jobsByProperty[o.issue.property] ?? 0) + 1;
		return {
			id: c.id,
			name: c.name,
			company: c.company,
			phone: phoneText(c.phone),
			optedOut: c.optedOutAt !== null,
			openJobs: open.map((o) => ({ assetName: o.issue.assetName, property: o.issue.property, lease: live.get(o.issue.assetKey) ?? null })),
			replies: replyText(medianReplyMinutes(primary.map((o) => ({ sentAt: o.sentAt.toISOString(), firstReplyAt: o.events[0]?.createdAt.toISOString() ?? null })))),
			jobsByProperty
		};
	});
}

/** Each well's Amplified lease, from the dashboard's current copy (no API call). */
async function liveLeases(): Promise<Map<string, string>> {
	try {
		const dashboard = await loadDashboard();
		const snap = dashboard.live.status === 'none' ? null : dashboard.live.snapshot;
		return new Map(Object.entries(snap?.wells ?? {}).flatMap(([key, w]) => (w.leaseName ? [[key, w.leaseName] as [string, string]] : [])));
	} catch {
		return new Map();
	}
}

const Need = z.enum(NEEDS);
const who = z.union([
	z.object({ contractorId: z.string().min(1).max(64) }),
	z.object({
		name: z.string().trim().min(1).max(120),
		company: z.string().trim().max(120).optional(),
		phone: z.string().trim().min(7).max(24),
		/** How they agreed to texts, e.g. "Said yes on the phone, Dec 4". */
		consent: z.string().trim().min(3).max(200)
	})
]);

/**
 * Assign: one issue, or several on one trip (the first is the one the panel was opened on), to
 * one contractor, needed today, tomorrow or this week. With `text`, they get one text; without,
 * the job is recorded only (they were reached another way).
 */
export const AssignInput = z.intersection(
	z.object({
		issueIds: z.array(z.string().min(1).max(64)).min(1).max(MAX_TRIP),
		need: Need,
		text: z.boolean(),
		description: z.string().trim().max(MAX_DESCRIPTION).optional()
	}),
	who
);

export async function assignJob(input: z.infer<typeof AssignInput>, actorId: string): Promise<Result<{ contractor: string }>> {
	const ids = [...new Set(input.issueIds)];
	const found = await prisma.leacoIssue.findMany({ where: { id: { in: ids } } });
	if (found.length !== ids.length) return { ok: false, message: 'An issue you picked no longer exists. Reload the page.' };
	if (found.some((i) => i.status === 'RESOLVED')) return { ok: false, message: 'An issue you picked has resolved. Reload to see its status.' };
	const issues = ids.map((id) => found.find((i) => i.id === id)!);
	if (input.text && !input.description) return { ok: false, message: 'Write the message, or assign without texting.' };

	let contractor;
	if ('contractorId' in input) {
		contractor = await prisma.contractor.findUnique({ where: { id: input.contractorId } });
		if (!contractor) return { ok: false, message: 'That contractor is no longer on the list.' };
	} else {
		const phone = toE164(input.phone);
		if (!phone) return { ok: false, message: 'Enter a US mobile number (10 digits), or a number starting with +.' };
		contractor = await prisma.contractor.upsert({
			where: { phone },
			update: { name: input.name, company: input.company || null },
			create: { name: input.name, company: input.company || null, phone, consentAt: new Date(), consentMethod: input.consent, consentById: actorId }
		});
	}

	let sent: { sid: string; status: string } | null = null;
	let body = '';
	if (input.text) {
		if (contractor.optedOutAt) return { ok: false, message: `${contractor.name} replied STOP, so they can’t be texted until they reply START. Assign without texting if you reached them another way.` };
		const facts = await factsForIssue(issues[0].id);
		// A Twilio trial account takes only a template name as the body (Admin → Texting, settings.ts).
		const template = (await textingTrial()) ? trialTemplate(input.description!) : null;
		body = template ?? composeText(input.description!, facts?.location ?? null, input.need);
		const r = await sendText(contractor.phone, body);
		if (!r.ok) return r;
		sent = r;
	}

	const now = new Date();
	await prisma.$transaction(async (tx) => {
		let tripId: string | null = null;
		for (const [n, issue] of issues.entries()) {
			const order: { id: string } = await tx.workOrder.create({
				data: { issueId: issue.id, contractorId: contractor.id, sentById: actorId, sentAt: now, neededBy: input.need, texted: input.text, tripId },
				select: { id: true }
			});
			// A trip's first job holds the text and the replies; the rest point at it.
			if (n === 0 && issues.length > 1) {
				tripId = order.id;
				await tx.workOrder.update({ where: { id: order.id }, data: { tripId } });
			}
			if (n === 0 && sent) {
				await tx.jobEvent.create({
					data: { contractorId: contractor.id, workOrderId: order.id, direction: 'OUTBOUND', body, providerSid: sent.sid, deliveryStatus: sent.status, readAt: now, mediaUrls: [] }
				});
			}
			await tx.leacoIssue.update({ where: { id: issue.id }, data: { status: 'CONTRACTOR_SENT', archiveReason: null, returnOn: null } });
			await tx.auditEvent.create({
				data: {
					actorId,
					action: input.text ? 'issue_contractor_texted' : 'issue_contractor_assigned',
					resource: 'LeacoIssue',
					resourceId: issue.id,
					metadata: { asset: issue.assetKey, kind: issue.kind, contractorId: contractor.id, workOrderId: order.id, need: input.need, ...(tripId ? { tripId } : {}) }
				}
			});
		}
	});
	return { ok: true, contractor: contractor.name };
}

/** Who each issue is assigned to now (its newest job): shown as "Assigned to …" on the row. */
export async function assignedTo(issueIds: string[]): Promise<Record<string, { contractor: string; need: Need | null; texted: boolean; at: string }>> {
	if (!issueIds.length) return {};
	const orders = await prisma.workOrder.findMany({
		where: { issueId: { in: issueIds } },
		include: { contractor: { select: { name: true } } },
		orderBy: { sentAt: 'desc' }
	});
	const out: Record<string, { contractor: string; need: Need | null; texted: boolean; at: string }> = {};
	for (const o of orders) out[o.issueId] ??= { contractor: o.contractor.name, need: o.neededBy, texted: o.texted, at: o.sentAt.toISOString() };
	return out;
}

/** Twilio's delivery status for a text we sent. Unknown SIDs are ignored. */
export async function updateDelivery(sid: string, status: string): Promise<void> {
	await prisma.jobEvent.updateMany({ where: { providerSid: sid, direction: 'OUTBOUND' }, data: { deliveryStatus: status.slice(0, 20) } });
}

async function openJobs(contractorId: string) {
	const since = new Date(Date.now() - AFTER_RESOLVE_MS);
	const orders = await prisma.workOrder.findMany({
		where: { contractorId, status: 'OPEN', issue: { OR: [{ status: { not: 'RESOLVED' } }, { resolvedAt: { gte: since } }] } },
		include: { issue: { select: { id: true, assetName: true } } },
		orderBy: { sentAt: 'desc' }
	});
	// One choice per issue (a second text about it goes to the latest job) and one per trip, filed
	// to the trip's first job (tripId), which holds the text.
	const seen = new Set<string>();
	return orders.flatMap((o) => {
		const key = o.tripId ? `trip:${o.tripId}` : `issue:${o.issueId}`;
		if (seen.has(key)) return [];
		seen.add(key);
		return [{ ...o, id: o.tripId ?? o.id }];
	});
}

/** File a reply to a job; the first reply on a job becomes its repair report. */
async function fileTo(eventId: string, workOrderId: string): Promise<void> {
	const hasReport = await prisma.jobEvent.count({ where: { workOrderId, isReport: true } });
	await prisma.jobEvent.update({ where: { id: eventId }, data: { workOrderId, isReport: hasReport === 0 } });
}

export type Inbound = { from: string; body: string; sid: string; media: string[] };

/**
 * A text from a contractor to LeaCo's number. Returns the text to reply with, or null for no
 * reply. STOP/START/HELP are recorded here; Twilio's Messaging Service sends the replies to them.
 */
export async function receiveText(msg: Inbound): Promise<string | null> {
	const phone = toE164(msg.from);
	if (!phone) return null;
	const contractor = await prisma.contractor.findUnique({ where: { phone } });
	if (!contractor) return null;
	if (await prisma.jobEvent.findUnique({ where: { providerSid: msg.sid } })) return null; // Twilio retry

	const word = keyword(msg.body);
	if (word === 'stop') {
		await prisma.contractor.update({ where: { id: contractor.id }, data: { optedOutAt: new Date(), pendingEventId: null, pendingChoices: [] } });
		return null;
	}
	if (word === 'start') {
		await prisma.contractor.update({ where: { id: contractor.id }, data: { optedOutAt: null } });
		return null;
	}
	if (word === 'help') return null;

	// The answer to "Which well?": file the waiting reply to the chosen job.
	if (contractor.pendingEventId && contractor.pendingChoices.length && !msg.media.length) {
		const pick = parseChoice(msg.body, contractor.pendingChoices.length);
		if (pick !== null) {
			const orderId = contractor.pendingChoices[pick];
			// Every reply still waiting (they may have sent more than one before answering).
			const waiting = await prisma.jobEvent.findMany({ where: { contractorId: contractor.id, direction: 'INBOUND', workOrderId: null }, orderBy: { createdAt: 'asc' } });
			for (const w of waiting) await fileTo(w.id, orderId);
			await prisma.contractor.update({ where: { id: contractor.id }, data: { pendingEventId: null, pendingChoices: [] } });
			const order = await prisma.workOrder.findUnique({ where: { id: orderId }, include: { issue: { select: { assetName: true } } } });
			return order ? `Thanks. Filed under ${order.issue.assetName}.` : null;
		}
	}

	const event = await prisma.jobEvent.create({
		data: { contractorId: contractor.id, direction: 'INBOUND', body: msg.body.slice(0, 1600), providerSid: msg.sid, mediaUrls: msg.media.slice(0, 10) }
	});
	const jobs = await openJobs(contractor.id);
	if (jobs.length === 1) {
		await fileTo(event.id, jobs[0].id);
		return null;
	}
	if (jobs.length === 0) {
		// Nothing open: keep it with their latest job, so it is still seen.
		const latest = await prisma.workOrder.findFirst({ where: { contractorId: contractor.id }, orderBy: { sentAt: 'desc' } });
		if (latest) await fileTo(event.id, latest.tripId ?? latest.id);
		return null;
	}
	const choices = jobs.slice(0, 9);
	await prisma.contractor.update({ where: { id: contractor.id }, data: { pendingEventId: event.id, pendingChoices: choices.map((j) => j.id) } });
	return choicePrompt(choices.map((j) => j.issue.assetName));
}

export type ThreadEvent = {
	id: string;
	direction: 'OUTBOUND' | 'INBOUND';
	body: string;
	photos: number;
	deliveryStatus: string | null;
	isReport: boolean;
	unread: boolean;
	at: string;
};
export type Thread = { workOrderId: string; contractor: string; company: string | null; phone: string; sentAt: string; events: ThreadEvent[] };

/** Each issue's texts, newest job first. Only for See or Text contractors (phone numbers). */
export async function threadsFor(issueIds: string[]): Promise<Record<string, Thread[]>> {
	if (!issueIds.length) return {};
	const orders = await prisma.workOrder.findMany({
		where: { issueId: { in: issueIds } },
		include: { contractor: true, events: { orderBy: { createdAt: 'asc' } } },
		orderBy: { sentAt: 'desc' }
	});
	// A trip's text and replies are on its first job: show them under every issue on the trip.
	const tripIds = [...new Set(orders.map((o) => o.tripId).filter((t): t is string => !!t))];
	const firsts = tripIds.length
		? await prisma.workOrder.findMany({ where: { id: { in: tripIds } }, include: { events: { orderBy: { createdAt: 'asc' } } } })
		: [];
	const tripEvents = new Map(firsts.map((f) => [f.id, f.events]));
	const out: Record<string, Thread[]> = {};
	for (const o of orders) {
		const events = o.tripId ? (tripEvents.get(o.tripId) ?? o.events) : o.events;
		if (!events.length) continue; // assigned without a text: shown as "Assigned to …", no thread
		(out[o.issueId] ??= []).push({
			workOrderId: o.tripId ?? o.id,
			contractor: o.contractor.name,
			company: o.contractor.company,
			phone: phoneText(o.contractor.phone),
			sentAt: o.sentAt.toISOString(),
			events: events.map((e) => ({
				id: e.id,
				direction: e.direction,
				body: e.body,
				photos: e.mediaUrls.length,
				deliveryStatus: e.deliveryStatus,
				isReport: e.isReport,
				unread: e.direction === 'INBOUND' && e.readAt === null,
				at: e.createdAt.toISOString()
			}))
		});
	}
	return out;
}

/** Replies no admin has opened yet, for the header. */
export async function unreadReplies(): Promise<number> {
	return prisma.jobEvent.count({ where: { direction: 'INBOUND', readAt: null, workOrderId: { not: null } } });
}

/** Someone opened the issue's thread: its replies are no longer new. */
export async function markSeen(issueId: string): Promise<void> {
	const trips = (await prisma.workOrder.findMany({ where: { issueId, tripId: { not: null } }, select: { tripId: true } })).map((o) => o.tripId!);
	await prisma.jobEvent.updateMany({
		where: { direction: 'INBOUND', readAt: null, workOrder: { OR: [{ issueId }, { id: { in: trips } }] } },
		data: { readAt: new Date() }
	});
}

/** Make one reply the job's repair report (only one per job). */
export async function setReport(eventId: string, actorId: string): Promise<Result> {
	const event = await prisma.jobEvent.findUnique({ where: { id: eventId }, include: { workOrder: { include: { issue: true } } } });
	if (!event || !event.workOrder || event.direction !== 'INBOUND') return { ok: false, message: 'That reply is no longer there. Reload the page.' };
	const order = event.workOrder;
	await prisma.$transaction([
		prisma.jobEvent.updateMany({ where: { workOrderId: order.id, isReport: true }, data: { isReport: false } }),
		prisma.jobEvent.update({ where: { id: event.id }, data: { isReport: true } }),
		prisma.auditEvent.create({
			data: { actorId, action: 'issue_report_marked', resource: 'LeacoIssue', resourceId: order.issueId, metadata: { asset: order.issue.assetKey, kind: order.issue.kind, workOrderId: order.id, eventId: event.id } }
		})
	]);
	return { ok: true };
}

/* ---- Contractors page (/issues/contractors, admins only) ------------------------------- */

export type ContractorRow = {
	id: string;
	name: string;
	company: string | null;
	/** Display form, e.g. (505) 555-0142. */
	phone: string;
	consentMethod: string;
	consentAt: string;
	addedBy: string | null;
	optedOutAt: string | null;
	openJobs: number;
	totalJobs: number;
	lastTextedAt: string | null;
	lastDelivery: string | null;
};

export async function contractorRows(): Promise<ContractorRow[]> {
	const since = new Date(Date.now() - AFTER_RESOLVE_MS);
	const rows = await prisma.contractor.findMany({
		orderBy: { name: 'asc' },
		include: {
			workOrders: { select: { status: true, issue: { select: { status: true, resolvedAt: true } } } },
			events: { where: { direction: 'OUTBOUND' }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true, deliveryStatus: true } }
		}
	});
	const adders = [...new Set(rows.map((r) => r.consentById).filter((v): v is string => Boolean(v)))];
	const users = adders.length ? await prisma.user.findMany({ where: { id: { in: adders } }, select: { id: true, displayName: true, email: true } }) : [];
	const who = new Map(users.map((u) => [u.id, u.displayName || u.email]));
	return rows.map((c) => ({
		id: c.id,
		name: c.name,
		company: c.company,
		phone: phoneText(c.phone),
		consentMethod: c.consentMethod,
		consentAt: c.consentAt.toISOString(),
		addedBy: c.consentById ? (who.get(c.consentById) ?? null) : null,
		optedOutAt: c.optedOutAt?.toISOString() ?? null,
		openJobs: c.workOrders.filter((o) => o.status === 'OPEN' && (o.issue.status !== 'RESOLVED' || (o.issue.resolvedAt && o.issue.resolvedAt >= since))).length,
		totalJobs: c.workOrders.length,
		lastTextedAt: c.events[0]?.createdAt.toISOString() ?? null,
		lastDelivery: c.events[0]?.deliveryStatus ?? null
	}));
}

export const ContractorInput = z.object({
	name: z.string().trim().min(1).max(120),
	company: z.string().trim().max(120).optional(),
	phone: z.string().trim().min(7).max(24),
	consent: z.string().trim().min(3).max(200)
});

const isUniqueClash = (e: unknown) => typeof e === 'object' && e !== null && 'code' in e && (e as { code?: string }).code === 'P2002';

export async function addContractor(input: z.infer<typeof ContractorInput>, actorId: string): Promise<Result> {
	const phone = toE164(input.phone);
	if (!phone) return { ok: false, message: 'Enter a US mobile number (10 digits), or a number starting with +.' };
	try {
		await prisma.$transaction(async (tx) => {
			const c = await tx.contractor.create({ data: { name: input.name, company: input.company || null, phone, consentAt: new Date(), consentMethod: input.consent, consentById: actorId } });
			await tx.auditEvent.create({ data: { actorId, action: 'contractor_added', resource: 'Contractor', resourceId: c.id } });
		});
	} catch (e) {
		if (isUniqueClash(e)) return { ok: false, message: 'A contractor with that mobile number is already on the list.' };
		throw e;
	}
	return { ok: true };
}

/** A changed number needs a fresh record of consent: the yes was for the old number. */
export async function editContractor(id: string, input: z.infer<typeof ContractorInput>, actorId: string): Promise<Result> {
	const c = await prisma.contractor.findUnique({ where: { id } });
	if (!c) return { ok: false, message: 'That contractor is no longer on the list.' };
	const phone = toE164(input.phone);
	if (!phone) return { ok: false, message: 'Enter a US mobile number (10 digits), or a number starting with +.' };
	const newNumber = phone !== c.phone;
	if (newNumber && input.consent === c.consentMethod) return { ok: false, message: 'A new number needs a new record of how they agreed to texts at that number.' };
	const consentChanged = input.consent !== c.consentMethod;
	try {
		await prisma.$transaction(async (tx) => {
			await tx.contractor.update({
				where: { id },
				data: {
					name: input.name,
					company: input.company || null,
					phone,
					consentMethod: input.consent,
					...(consentChanged ? { consentAt: new Date(), consentById: actorId } : {}),
					// A new number hasn't replied STOP; any waiting "Which well?" belongs to the old one.
					...(newNumber ? { optedOutAt: null, pendingEventId: null, pendingChoices: [] } : {})
				}
			});
			await tx.auditEvent.create({ data: { actorId, action: 'contractor_edited', resource: 'Contractor', resourceId: id, metadata: { numberChanged: newNumber, consentChanged } } });
		});
	} catch (e) {
		if (isUniqueClash(e)) return { ok: false, message: 'Another contractor already has that mobile number.' };
		throw e;
	}
	return { ok: true };
}

/** Only a contractor who was never texted: past texts and repair reports stay on their issues. */
export async function removeContractor(id: string, actorId: string): Promise<Result> {
	const c = await prisma.contractor.findUnique({ where: { id }, include: { _count: { select: { workOrders: true, events: true } } } });
	if (!c) return { ok: false, message: 'That contractor is no longer on the list.' };
	if (c._count.workOrders || c._count.events) return { ok: false, message: `${c.name} has been texted before, so they stay on the list to keep their texts on the issues.` };
	await prisma.$transaction([
		prisma.contractor.delete({ where: { id } }),
		prisma.auditEvent.create({ data: { actorId, action: 'contractor_removed', resource: 'Contractor', resourceId: id } })
	]);
	return { ok: true };
}

/** One of a reply's pictures, for the media route. Admins only. */
export async function mediaUrl(eventId: string, n: number): Promise<string | null> {
	const event = await prisma.jobEvent.findUnique({ where: { id: eventId }, select: { mediaUrls: true } });
	return event?.mediaUrls[n] ?? null;
}
