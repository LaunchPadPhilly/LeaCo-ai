import type { FeatureInfo } from './feature';
import type { LandLayerId } from './layers';
import { PIPE_COLORS } from './mapStyle';
import type { LonLat, Polygon } from './types';

/**
 * The map's context layers: LeaCo's own map files (land layers, local only) and public records
 * (committed reference/public-records.json). Classification, colours and click-through details
 * follow the reference LeaCo Map so both read the same.
 */

/** One placemark from LeaCo's map files, split by geometry kind. */
export type LandFeature = { name: string; note: string; points: LonLat[]; lines: LonLat[][]; polygons: Polygon[] };

/** Which land layer a LeaCo KMZ placemark belongs to (the reference map's rule), or null to leave it off. */
export function landLayerOf(name: string, src: string | undefined): LandLayerId | null {
	if (name.startsWith('Road')) return 'road';
	if (name.startsWith('Flow Line')) return 'flow';
	if (name.startsWith('Power Line')) return 'power';
	if (name.startsWith('PW POND') || name.startsWith('FW POND')) return 'pond';
	if (name.startsWith('FW #')) return 'fw';
	if (name.startsWith('Existing SWD') || name.startsWith('SWD')) return 'swd';
	if (name.startsWith('Proposed Oncor 345') || name.startsWith('345 kV ROW') || name.startsWith('DH - LS')) return 'oncor';
	if (src === 'oneok') return 'oneok';
	return null;
}

/** What each land layer's features are, and any fixed facts the reference map shows with them. */
const LAND_INFO: Record<LandLayerId, { label: string; extra?: [string, string][] }> = {
	supply: { label: 'XRI dedicated supply area' },
	swd: { label: 'SWD pad' },
	flow: { label: 'Planned water line' },
	fw: { label: 'Fresh water well (planned)' },
	pond: { label: 'Pond (planned)' },
	power: { label: 'Planned power line' },
	road: { label: 'Planned road' },
	oncor: { label: 'Oncor transmission', extra: [['Easement per Oncor survey', '160 ft wide, 50.625 ac (map file draws 238 ft)']] },
	oneok: {
		label: 'ONEOK pipeline (proposed)',
		extra: [
			['Length on ranch', '338 rods (Sec. 6)'],
			['Offer', '$203,040']
		]
	}
};

export function landTip(id: LandLayerId, f: LandFeature): [string, string] {
	if (id === 'supply') return ['XRI dedicated supply area', 'Township 26 South, Range 37 East · XRI Water Services Agreement'];
	return [f.name, `${LAND_INFO[id].label} · LeaCo map files`];
}

export function landInfo(id: LandLayerId, f: LandFeature): FeatureInfo {
	if (id === 'supply')
		return {
			title: 'XRI dedicated supply area',
			source: 'XRI Water Services Agreement, Annex IV',
			rows: [
				['Legal', 'LeaCo’s interests in T26S R37E, Lea County, NM'],
				['Includes', 'Rhodes & Wills assets bought from HPPC Inc. (Lea Co. records Vol. 2200, p. 662)']
			]
		};
	const rows: [string, string][] = [];
	if (f.note) rows.push(['Notes', f.note]);
	rows.push(...(LAND_INFO[id].extra ?? []));
	return { title: f.name, source: `${LAND_INFO[id].label} · LeaCo map files`, rows };
}

// ---------- public records

type Line = LonLat[];
export type NmWell = { n: string; t: string; op: string; api: string; x: number; y: number };
export type TxWell = { n: string; t: string; x: number; y: number };
export type TxPipe = { op: string; sys: string; c: string; t: string; s: string; dia: number | null; mi: number; g: Line[] };
export type EiaPipe = { op: string; nm: string; c: string; s: string; mi: number; g: Line[] };
export type Survey = { n: string; a: string; o: string; g: Line };
export type PublicRecords = { note: string; nmw: NmWell[]; txw: TxWell[]; pipes: TxPipe[]; eia: EiaPipe[]; surveys: Survey[] };

/** RRC well types that count as active or permitted; everything else is plugged, dry or cancelled. */
const TX_ACTIVE = new Set([
	'Oil Well',
	'Oil/Gas Well',
	'Gas Well',
	'Injection / Disposal from Oil',
	'Injection / Disposal',
	'Water Supply Well',
	'Permitted Location',
	'Injection / Disposal from Gas',
	'Service Well'
]);
export const isTxActive = (w: TxWell) => TX_ACTIVE.has(w.t);
export const isInService = (p: TxPipe) => p.s === 'In Service';

/** NM OCD well type colours (the first four are the legend). */
export const NM_WELL_COLORS: Record<string, string> = {
	Oil: '#7d7a73',
	Injection: '#74a9cf',
	'Salt Water Disposal': '#8e5bd8',
	Gas: '#c9a227',
	Water: '#4dabf7',
	Miscellaneous: '#b0aaa0'
};
export const NM_WELL_OTHER = '#999999';

export function pipeColor(commodity: string): string {
	const c = commodity.toLowerCase();
	if (c.includes('natural gas')) return PIPE_COLORS.gas;
	if (c.includes('crude')) return PIPE_COLORS.crude;
	if (c.includes('volatile') || c.includes('ngl')) return PIPE_COLORS.ngl;
	return PIPE_COLORS.other;
}
export const PIPE_LEGEND: [string, string][] = [
	['Gas', PIPE_COLORS.gas],
	['Crude', PIPE_COLORS.crude],
	['NGL', PIPE_COLORS.ngl]
];

export function nmWellTip(w: NmWell): [string, string] {
	return [w.n, `${w.t} · ${w.op}`];
}
export function nmWellInfo(w: NmWell): FeatureInfo {
	return {
		title: w.n,
		source: 'New Mexico well · NM Oil Conservation Division',
		rows: [
			['Type', w.t],
			['Operator', w.op],
			['API', w.api]
		]
	};
}

export function txWellTip(w: TxWell): [string, string] {
	return [w.n, w.t];
}
export function txWellInfo(w: TxWell): FeatureInfo {
	return { title: w.n, source: 'Texas well · Railroad Commission of Texas', rows: [['Status', w.t]] };
}

export function txPipeTip(p: TxPipe): [string, string] {
	return [p.op, `${p.c.toLowerCase()} · ${p.t}${p.dia ? ` · ${p.dia}"` : ''} · ${p.mi} mi`];
}
export function txPipeInfo(p: TxPipe): FeatureInfo {
	const rows: [string, string][] = [
		['System', p.sys],
		['Commodity', p.c],
		['Type', p.t]
	];
	if (p.dia) rows.push(['Diameter', `${p.dia} in`]);
	rows.push(['Status', p.s], ['Length in view area', `${p.mi} mi`]);
	return { title: p.op, source: 'Texas pipeline · Railroad Commission permit data', rows };
}

export function eiaTip(p: EiaPipe): [string, string] {
	return [p.op || 'Pipeline', `${p.c}${p.nm ? ` · ${p.nm}` : ''} · approximate route`];
}
export function eiaInfo(p: EiaPipe): FeatureInfo {
	return {
		title: p.op || 'Pipeline',
		source: 'New Mexico major pipeline · U.S. EIA (Jan 2020)',
		rows: [
			['Commodity', p.c],
			['Name / type', p.nm],
			['Status', p.s],
			['Length in view area', `${p.mi} mi`]
		],
		note: {
			head: 'How accurate is this?',
			text: 'Approximate. Where both sources cover Texas, EIA lines sit a median ~460 ft (up to ~2,000 ft) from the state-permitted routes.'
		}
	};
}

export function surveyTip(s: Survey): [string, string] {
	return [s.n, `${s.a}${s.o ? ` · ${s.o}` : ''}`];
}
export function surveyInfo(s: Survey): FeatureInfo {
	return {
		title: s.n,
		source: 'Texas survey section · Railroad Commission of Texas',
		rows: [
			['Abstract', s.a],
			['Original grantee', s.o]
		]
	};
}
