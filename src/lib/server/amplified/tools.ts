import { z } from 'zod';
import type { McpToolDefinition } from '$lib/server/mcp/handler';
import { downsample, findAssets, kindFilters, leaseProduction, tankActivity, wellHealth } from './analytics.ts';
import { fieldNames } from './catalog.ts';
import { AmplifiedError, getAssets, getData, getTags } from './client.ts';
import { isAmplifiedConfigured } from './config.ts';
import { meterReadings, operatorNotes, problemWells, waterInjection, wellHistory } from './operations.ts';
import { assetTypes, queryModeOf, type AssetResult, type TagData } from './types.ts';

/**
 * MCP tools over the Amplified Customer API. All are read-only (the upstream API has
 * only GET endpoints) and gated by DATA_READ like the rest of the data tools.
 *
 * The shared handler turns a thrown error into a generic "data unavailable" message, so
 * expected failures (not configured, bad window, rate limited, revoked key) are returned
 * as `{ error: { code, message } }` instead, letting the client explain what happened.
 *
 * Asset IDs follow LeaCo's scheme (Nov 2026): `<LEASE>-<NNN>-<KIND>`, e.g. MLM-204-INJ,
 * EU-021-PRD, MRWF-001-OT, EU-001-FM, MLM-071-CHP; leases are MLM, EU, RHODES, ….
 */

const DEFAULT_MAX_POINTS_PER_TAG = 500;

/** Keeps the handler's input typed from its own shape, then widens for the shared list. */
function defineTool<Shape extends z.ZodRawShape>(tool: McpToolDefinition<Shape>): McpToolDefinition {
	return tool as unknown as McpToolDefinition;
}

async function safely<T>(operation: () => Promise<T>) {
	if (!isAmplifiedConfigured()) {
		return {
			error: {
				code: 'NOT_CONFIGURED',
				message: 'The Amplified connector is not configured in this environment (AMPLIFIED_API_KEY is unset).'
			}
		};
	}
	try {
		return await operation();
	} catch (error) {
		if (error instanceof AmplifiedError) return { error: { code: error.code, message: error.message } };
		throw error;
	}
}

/** Accepts epoch milliseconds or an ISO-8601 string; the upstream API only takes epoch ms. */
const timestampInput = z
	.union([z.number().int().nonnegative(), z.iso.datetime({ offset: true })])
	.transform((value) => (typeof value === 'number' ? value : Date.parse(value)));

const fieldInput = z
	.enum(fieldNames as [string, ...string[]])
	.optional()
	.describe(`Limit to one field (lease group): ${fieldNames.join(', ')}.`);

const reportDateInput = z.iso
	.date()
	.optional()
	.describe('Report date YYYY-MM-DD (UTC); "yesterday" is the day before. Defaults to today.');

const assetIdInput = z.string().trim().min(1).max(200);

function truncateSeries(tag: TagData, maxPoints: number) {
	if (!tag.values || tag.values.length <= maxPoints) return tag;
	return { ...tag, values: tag.values.slice(0, maxPoints), truncated: true, totalPoints: tag.values.length };
}

function shapeAsset(asset: AssetResult, maxPoints: number, interval: 'raw' | 'hour' | 'day') {
	return {
		...asset,
		data: Object.fromEntries(
			Object.entries(asset.data).map(([name, tag]) => [
				name,
				interval === 'raw' ? truncateSeries(tag, maxPoints) : downsample(tag, interval)
			])
		)
	};
}

export const amplifiedTools: readonly McpToolDefinition[] = [
	defineTool({
		name: 'amplified_find_assets',
		description:
			'Finds Amplified wells, injectors, tanks, meters and leases by name or ID and returns their exact id (customer_asset_id), ' +
			'type, kind, lease, field and map position (latitude/longitude) for the other amplified_* tools. ' +
			'IDs look like MLM-204-INJ (lease-number-kind: PRD producer, INJ injector, OT oil tank, WT water tank, FM flow meter, ' +
			'CHP casing head pressure sensor); leases are MLM, EU, RHODES, WHRB, …. ' +
			'Matching ignores case, punctuation and leading zeros; numbers match exactly ("13" does not match "130"). ' +
			'Understands MLMU (Myers Langlie Mattix Unit) and EEU (East Eumont Unit). ' +
			"Examples: 'East Eumont Unit 13' → { query: \"east eumont 13\" }; 'all MLMU injectors' → { query: \"mlmu\", kind: \"injector\" }; " +
			"'which tanks are on Rhodes?' → { kind: \"tank\", field: \"Rhodes\" }; 'where is well 24 on WH Rhodes B?' → { query: \"WHRB 24\" }.",
		inputSchema: {
			query: z.string().trim().max(200).optional().describe('Name, ID or part of one, e.g. "MLMU #204", "EU-021" or "east eumont tank".'),
			kind: z.enum(kindFilters).optional().describe(`One of: ${kindFilters.join(', ')}. "other" is the MLM battery.`),
			field: fieldInput
		},
		requiredScope: 'DATA_READ',
		handler: async (input) => safely(() => findAssets(input))
	}),
	defineTool({
		name: 'amplified_assets',
		description:
			'Lists the id (customer_asset_id) of every well, tank, lease and meter available from Amplified. ' +
			'Prefer amplified_find_assets, which also returns names, leases and coordinates. ' +
			'Returns { wells, tanks, leases, meters } (string arrays).',
		inputSchema: {},
		requiredScope: 'DATA_READ',
		handler: async () => safely(getAssets)
	}),
	defineTool({
		name: 'amplified_tags',
		description:
			'Lists the Amplified tags per asset type (well_tags, tank_tags, lease_tags, meter_tags) and tag_limits: ' +
			"each tag's grain and max TIME_SERIES window in days (minute and interval grain = 7 days, daily/event = 1098). " +
			'LATEST only: last_connection, daily_runtime, daily_cycles, well_run_status, high_level, high_high_level, capacity, height, diameter. ' +
			'LATEST and CLOSEST only: dynacard, problem_status, problem_wells, last_operator_activity — whatever tag_limits says.',
		inputSchema: {},
		requiredScope: 'DATA_READ',
		handler: async () => safely(getTags)
	}),
	defineTool({
		name: 'amplified_lease_production',
		description:
			"Daily oil, produced water and injected water per lease, in the shape of LeaCo's daily report: yesterday, prior day, % change, " +
			'7-day average, month-to-date total and average, and 30-day total, plus a total row. ' +
			'groupBy "field" (default) rolls the 11 Amplified leases into fields (Myers Langlie Mattix, East Eumont, Mr Wills Federal, ' +
			'Wills Federal, Mary E Wills A Federal, Rhodes); "lease" keeps each lease separate. ' +
			'Oil is per lease only: Amplified has no per-well production. Per-injector water: amplified_water_injection. ' +
			"Example: 'how much oil did we make yesterday and this month?' → {}.",
		inputSchema: {
			reportDate: reportDateInput,
			groupBy: z.enum(['field', 'lease']).optional()
		},
		requiredScope: 'DATA_READ',
		handler: async ({ reportDate, groupBy = 'field' }) =>
			safely(() => leaseProduction({ reportDate: reportDate ? Date.parse(`${reportDate}T00:00:00Z`) : undefined, groupBy }))
	}),
	defineTool({
		name: 'amplified_water_injection',
		description:
			'Water injection, daily report style: barrels injected yesterday, prior day, % change, 7-day average, month to date and 30-day total — ' +
			'for all leases together, per field, and per injector (with its latest injection pressure in psig) — plus water hauled off tanks by run ticket. ' +
			'Third-party water received and disposal volumes are not recorded by Amplified. ' +
			"Examples: 'how much water did we inject yesterday?' → {}; 'which MLMU injectors took the most water this month?' → { field: \"Myers Langlie Mattix\" }.",
		inputSchema: { reportDate: reportDateInput, field: fieldInput },
		requiredScope: 'DATA_READ',
		handler: async ({ reportDate, field }) =>
			safely(() => waterInjection({ reportDate: reportDate ? Date.parse(`${reportDate}T00:00:00Z`) : undefined, field }))
	}),
	defineTool({
		name: 'amplified_well_health',
		description:
			'One-call fleet check across every Amplified well. Producers: running, idle, shut down or offline (no report for more than staleHours), ' +
			'the state they are in now and since when (current.since, with the stop reason: timer_off, shut_off or unexpected_stop), ' +
			"the daily-report problem level (critical, warning, shut_off) with its issues, and yesterday's runtime %. " +
			'Injectors: whether they report, their newest daily injected barrels and injection pressure. ' +
			'Set includeTickets for open tickets per well (slower). Rows are sorted worst first. ' +
			"Examples: 'which wells are down and since when?' → {}; 'any East Eumont wells offline?' → { field: \"East Eumont\" }.",
		inputSchema: {
			field: fieldInput,
			staleHours: z.number().min(1).max(720).optional().describe('Hours without a report before a device counts as offline. Default 24.'),
			lowRuntimePct: z.number().min(1).max(100).optional().describe('Runtime % below which a running well is listed as low. Default 10.'),
			includeTickets: z.boolean().optional()
		},
		requiredScope: 'DATA_READ',
		handler: async ({ field, staleHours = 24, lowRuntimePct = 10, includeTickets = false }) =>
			safely(() => wellHealth({ field, staleHours, lowRuntimePct, includeTickets }))
	}),
	defineTool({
		name: 'amplified_problem_wells',
		description:
			"The problem-well list of Amplified's daily report email, as of now: every producing well with an open issue, most serious first, " +
			'with its level (critical, warning, shut_off), the issues by name, since when and for how many days. ' +
			"Examples: 'what are the biggest problems right now?' → {}; 'problem wells on Rhodes' → { field: \"Rhodes\" }.",
		inputSchema: { field: fieldInput },
		requiredScope: 'DATA_READ',
		handler: async ({ field }) => safely(() => problemWells({ field }))
	}),
	defineTool({
		name: 'amplified_well_history',
		description:
			'Run history of up to 10 wells over the last N days (max 30): the state now and since when, the run mode and timer in force ' +
			'(shut_off, hand, smart_mode or timer; on time, period, who set it) and its changes, hours running/off, downtime, ' +
			'number of runs, stops by reason (timer_off, shut_off, unexpected_stop), the longest run, the last stop, and per UTC day ' +
			'the measured runtime %, running hours and stops; plus the latest raw on/off intervals. ' +
			'Not available from Amplified: the time of day a well produced the most. ' +
			"Examples: 'how long has EU-021-PRD been down and why?' → { ids: [\"EU-021-PRD\"], days: 7 }; " +
			"'what is the timer on MLM-139-PRD and how long did it run each day this month?' → { ids: [\"MLM-139-PRD\"], days: 30 }.",
		inputSchema: {
			ids: z.array(assetIdInput).min(1).max(10).describe('Well ids from amplified_find_assets, e.g. ["EU-021-PRD"].'),
			days: z.number().int().min(1).max(30).optional().describe('Window length in days, ending now. Default 7.'),
			maxIntervals: z.number().int().min(0).max(500).optional().describe('Raw intervals returned per well, newest first. Default 50.')
		},
		requiredScope: 'DATA_READ',
		handler: async ({ ids, days = 7, maxIntervals = 50 }) => safely(() => wellHistory({ ids, days, maxIntervals }))
	}),
	defineTool({
		name: 'amplified_notes',
		description:
			'Pumper notes: the notes operators wrote on wells, tanks and leases in the Amplified dashboard or field app, newest first, ' +
			'with time, author and asset; optionally filtered by text. Also when each asset was last touched by an operator ' +
			'(newest note, operation log entry or hand-entered reading, and who) — the closest Amplified has to a last site check. ' +
			'Leave ids empty for every asset (or every asset of a field). ' +
			"Examples: 'what did the pumpers note this week?' → {}; 'notes on MLM-139-PRD this year' → { ids: [\"MLM-139-PRD\"], days: 365 }; " +
			"'which wells has nobody checked in a while?' → { includeActivity: true, days: 1 }.",
		inputSchema: {
			ids: z.array(assetIdInput).max(60).optional().describe('Well, tank or lease ids. Empty = all (within field).'),
			field: fieldInput,
			days: z.number().int().min(1).max(1098).optional().describe('Notes written in the last N days. Default 7.'),
			query: z.string().trim().max(200).optional().describe('Only notes containing this text (case-insensitive).'),
			maxNotes: z.number().int().min(1).max(1000).optional().describe('Default 200.'),
			includeActivity: z.boolean().optional().describe('Also return last operator activity per asset. Default true.')
		},
		requiredScope: 'DATA_READ',
		handler: async ({ ids, field, days = 7, query, maxNotes = 200, includeActivity = true }) =>
			safely(() => operatorNotes({ ids, field, days, query, maxNotes, includeActivity }))
	}),
	defineTool({
		name: 'amplified_tank_activity',
		description:
			'Every tank over the last N hours: current volume, capacity and % full, level, change in volume, filed pickups as whole run tickets ' +
			'(ticket number, fluid, hauler, corrected and gross volumes, BS&W, gauges, gravity, temperature, seals), BS&W cleanings, ' +
			'oil and water hauled, and gauges that have stopped reporting. Amplified records the hauler, not the purchaser. ' +
			"Examples: 'any oil pickups today?' → { hours: 24 }; 'which tank gauges are offline?' → {}.",
		inputSchema: {
			hours: z.number().min(1).max(168).optional().describe('Window length in hours (max 7 days). Default 24.'),
			staleHours: z.number().min(1).max(720).optional().describe('Hours without a gauge report before it counts as stale. Default 24.')
		},
		requiredScope: 'DATA_READ',
		handler: async ({ hours = 24, staleHours = 24 }) => safely(() => tankActivity({ hours, staleHours }))
	}),
	defineTool({
		name: 'amplified_meters',
		description:
			'Latest readings of every Amplified meter: the East Eumont separator flow meter (EU-001-FM: flow rate, daily volume) and the ' +
			'casing head pressure sensors on the MLM injectors (MLM-…-CHP: static pressure = casing head pressure, psig). ' +
			'Producers have no casing sensor. Set days for each meter\'s daily volumes. ' +
			"Examples: 'what is the separator flowing?' → {}; 'casing pressure on the MLMU injectors' → {}.",
		inputSchema: {
			days: z.number().int().min(0).max(1098).optional().describe('Also return daily volumes for the last N days. Default 0.')
		},
		requiredScope: 'DATA_READ',
		handler: async ({ days = 0 }) => safely(() => meterReadings({ days }))
	}),
	defineTool({
		name: 'amplified_data',
		description:
			'Reads any well, tank, lease or meter tag from Amplified by id (use amplified_find_assets to get ids; amplified_tags lists tags). ' +
			'Mode follows the time arguments: neither start nor end = LATEST (most recent value per tag); ' +
			'start only = CLOSEST (point nearest that instant; for daily tags, the UTC day containing it); ' +
			'start and end = TIME_SERIES (all points in the window, limited per tag — see amplified_tags). ' +
			'For trends, set interval "hour" or "day" to get {avg,min,max,count} buckets instead of raw minute points. ' +
			"A tag that cannot serve the request appears in that asset's errors array while other tags are still returned. " +
			'Each asset\'s metadata carries its name, lease and latitude/longitude. ' +
			'Lease daily_oil_production/daily_water_production already include the tank run tickets: never add the two together. ' +
			'A day with no value is absent, not zero. All timestamps are UTC. ' +
			"Example: 'tubing pressure on EU-021-PRD over the last week, hourly' → " +
			'{ assets: [{ type: "well", customer_asset_id: "EU-021-PRD", tags: ["tubing_pressure"] }], start: "<ISO now-7d>", end: "<ISO now>", interval: "hour" }. ' +
			'Returns { mode, assets: [{ metadata, data, errors }] }.',
		inputSchema: {
			assets: z
				.array(
					z.object({
						type: z.enum(assetTypes),
						customer_asset_id: assetIdInput,
						tags: z.array(z.string().trim().min(1).max(100)).min(1).max(30),
						unit: z.enum(['inch', 'ft']).optional().describe('Tank level/gauge tags only. Defaults to ft.')
					})
				)
				.min(1)
				.max(60)
				.describe('Assets to read. More than 20 are split into several upstream requests.'),
			start: timestampInput.optional().describe('Epoch milliseconds or ISO-8601 with offset (e.g. 2026-01-15T10:30:00Z).'),
			end: timestampInput.optional().describe('Epoch milliseconds or ISO-8601 with offset. Requires start.'),
			interval: z
				.enum(['raw', 'hour', 'day'])
				.optional()
				.describe('TIME_SERIES only: "hour"/"day" return {avg,min,max,count} buckets. Default raw.'),
			maxPointsPerTag: z
				.number()
				.int()
				.min(1)
				.max(10_000)
				.optional()
				.describe(`Raw mode only: caps each series to keep responses small. Default ${DEFAULT_MAX_POINTS_PER_TAG}.`)
		},
		requiredScope: 'DATA_READ',
		handler: async ({ assets, start, end, interval = 'raw', maxPointsPerTag = DEFAULT_MAX_POINTS_PER_TAG }) =>
			safely(async () => {
				const results = await getData({
					// `ft` is the upstream default, so only `inch` is sent.
					assets: assets.map(({ unit, ...asset }) => (unit === 'inch' ? { ...asset, unit } : asset)),
					start,
					end
				});
				return {
					mode: queryModeOf({ start, end }),
					timezone: 'UTC',
					assets: results.map((asset) => shapeAsset(asset, maxPointsPerTag, interval))
				};
			})
	})
];
