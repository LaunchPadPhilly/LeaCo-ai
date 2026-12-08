import { HOLDING, LINE, POINT, PIPE_COLORS, areaSwatch, dotSwatch, lineSwatch, type Holding } from './mapStyle';
import type { AreaKey, PropertyKey } from './types';

/**
 * Map layers: name, source and confidence in one table, so no layer can be drawn without
 * its citation (brief §4 rules 2 and 3). The layers panel, the legend and the map all
 * read from here; how each layer looks is in mapStyle.ts.
 *
 * Layers are grouped by property (each operated lease, Winkler Ranch, Crawford Ranch), then
 * what connects the properties, then reference and public records. An operated lease's
 * area, wells and injectors are its own layers (`mlmu_wells`, …) so each property can be
 * switched on its own.
 */
export const AREA_LAYER_KINDS = ['area', 'wells', 'inj'] as const;
export type AreaLayerKind = (typeof AREA_LAYER_KINDS)[number];
export type AreaLayerId = `${AreaKey}_${AreaLayerKind}`;

const AREAS = ['mlmu', 'eeu', 'rw'] as const satisfies readonly AreaKey[];
const areaIds = (k: AreaKey) => AREA_LAYER_KINDS.map((kind) => `${k}_${kind}` as AreaLayerId);

export const LAYER_IDS = [
	'state',
	...areaIds('mlmu'),
	...areaIds('eeu'),
	...areaIds('rw'),
	'winkler',
	'road',
	'flow',
	'power',
	'swd',
	'fw',
	'pond',
	'oncor',
	'crawford',
	'routes',
	'dp',
	'supply',
	'oneok',
	'nmw',
	'txw',
	'txp',
	'pipes',
	'pipesab',
	'eia',
	'surv'
] as const;
export type LayerId = (typeof LAYER_IDS)[number];
export type LayerState = Record<LayerId, boolean>;

/** The layer id for one operated lease's area, wells or injectors. */
export const areaLayer = (k: AreaKey, kind: AreaLayerKind) => `${k}_${kind}` as AreaLayerId;

/**
 * Layers drawn from LeaCo's own map files and contracts (data/private/ locally; Dropbox KMZs
 * when deployed). Where there's no data the panel says they aren't loaded.
 */
export const LAND_LAYER_IDS = ['supply', 'swd', 'flow', 'fw', 'pond', 'power', 'road', 'oncor', 'oneok'] as const;
export type LandLayerId = (typeof LAND_LAYER_IDS)[number];

/** Public-record layers, from the committed reference/public-records.json, fetched when one is turned on. */
export const PUBLIC_LAYER_IDS = ['nmw', 'txw', 'txp', 'pipes', 'pipesab', 'eia', 'surv'] as const;
export type PublicLayerId = (typeof PUBLIC_LAYER_IDS)[number];

export type LayerDef = {
	id: LayerId;
	name: string;
	/** Who the data comes from. */
	source: string;
	/** Shown when the layer is approximate or unconfirmed. */
	confidence?: string;
	/** Static SVG for the legend swatch (layers without a hand-drawn one in the panel). */
	swatch?: string;
};

export type LayerGroup = {
	/** Stable key (the panel remembers which groups are open). */
	key: string;
	title: string;
	/** Set on a property's group: its holding badge, "Go to" and the Show filter. */
	property?: PropertyKey;
	/** One line under the title. */
	sub?: string;
	layers: LayerDef[];
	/** Things this property has that no map file covers yet: listed, greyed, never invented. */
	missing?: string[];
};

const AREA_SOURCE = 'LeaCo Daily Reports / Amplified; locations NM OCD';
const areaGroup = (k: AreaKey, title: string, sub: string): LayerGroup => ({
	key: k,
	title,
	property: k,
	sub,
	layers: [
		{ id: areaLayer(k, 'area'), name: 'Operating area', source: 'Drawn around LeaCo’s well locations', confidence: 'Approximate, not lease lines' },
		{ id: areaLayer(k, 'wells'), name: 'Producing wells', source: AREA_SOURCE, confidence: 'Locations approximate' },
		{ id: areaLayer(k, 'inj'), name: 'Injectors', source: AREA_SOURCE, confidence: 'Locations approximate' }
	],
	missing: ['Lease roads · no map file yet']
});

export const LAYER_GROUPS: LayerGroup[] = [
	{
		key: 'winkler',
		title: 'Winkler Ranch',
		property: 'winkler',
		sub: 'Winkler Co., TX · 1,933 ac',
		layers: [
			{ id: 'winkler', name: 'Boundary', source: 'LeaCo KMZ; deed Doc. C39760', swatch: areaSwatch(HOLDING.owned) },
			{ id: 'road', name: 'Planned roads', source: 'LeaCo map files', swatch: lineSwatch(LINE.road) },
			{ id: 'flow', name: 'Planned water lines', source: 'LeaCo map files', swatch: lineSwatch(LINE.flow) },
			{ id: 'power', name: 'Planned power lines', source: 'LeaCo map files', swatch: lineSwatch(LINE.power) },
			{ id: 'swd', name: 'SWD pads (24 planned, 3 permitted)', source: 'LeaCo map files', swatch: '<svg width="14" height="14"><rect x="2" y="2" width="10" height="10" fill="' + POINT.swd.color + '"/></svg>' },
			{ id: 'fw', name: 'Fresh water wells (planned)', source: 'LeaCo map files', swatch: dotSwatch(POINT.fw.color, 3.5) },
			{ id: 'pond', name: 'Ponds (planned)', source: 'LeaCo map files', swatch: '<svg width="22" height="14"><rect x="3" y="3" width="16" height="9" rx="2" fill="' + POINT.pond.color + '" opacity=".7"/></svg>' },
			{ id: 'oncor', name: 'Oncor 345 kV & 765 kV corridor', source: 'LeaCo map files; Oncor survey', swatch: areaSwatch(LINE.oncor) }
		]
	},
	{
		key: 'crawford',
		title: 'Crawford Ranch',
		property: 'crawford',
		sub: 'Lea Co., NM · ~2,400 ac',
		layers: [{ id: 'crawford', name: 'Boundary', source: 'BLM NM surface ownership', confidence: 'Ownership unconfirmed', swatch: areaSwatch(HOLDING.planned) }],
		missing: ['Planned XRI disposal wells · not mapped yet']
	},
	areaGroup('mlmu', 'Myers Langlie Mattix', 'near Jal, NM'),
	areaGroup('eeu', 'East Eumont', 'near Eunice, NM'),
	areaGroup('rw', 'Rhodes & Wills', 'NM–TX line'),
	{
		key: 'connections',
		title: 'Connections between properties',
		sub: 'Roads, water and pipelines that join them',
		layers: [
			{
				id: 'routes',
				name: 'Driving routes',
				source: 'Computed on U.S. Census TIGER roads',
				confidence: 'Shortest drive on public roads, not confirmed with LeaCo'
			},
			{ id: 'dp', name: 'XRI water delivery point', source: 'XRI Water Services Agreement, Annex I' },
			{ id: 'supply', name: 'XRI supply area (T26S R37E)', source: 'XRI Water Services Agreement, Annex IV', swatch: areaSwatch(LINE.supply) },
			{ id: 'oneok', name: 'ONEOK Lizard Loop (proposed)', source: 'LeaCo map files', swatch: lineSwatch(LINE.oneok) }
		]
	},
	{
		key: 'reference',
		title: 'Reference',
		layers: [{ id: 'state', name: 'State line (Texas / New Mexico)', source: 'U.S. Census TIGER', swatch: lineSwatch(LINE.state) }]
	},
	{
		key: 'public',
		title: 'Public records (~5 mi)',
		sub: 'Other operators’ wells, pipelines, survey sections',
		layers: [
			{ id: 'nmw', name: 'NM wells, other operators', source: 'NM Oil Conservation Division', swatch: dotSwatch('#7d7a73', 2.6) },
			{ id: 'txw', name: 'TX wells, active/permitted', source: 'Railroad Commission of Texas', swatch: dotSwatch('#5f5a52', 2.6) },
			{ id: 'txp', name: 'TX wells, plugged/dry', source: 'Railroad Commission of Texas', swatch: dotSwatch('#a8a294', 2.2, true) },
			{ id: 'pipes', name: 'Texas pipelines, in service (RRC)', source: 'Railroad Commission of Texas', swatch: lineSwatch(LINE.pipe) },
			{ id: 'pipesab', name: 'Texas pipelines, abandoned (RRC)', source: 'Railroad Commission of Texas', swatch: lineSwatch(LINE.pipeAbandoned) },
			{
				id: 'eia',
				name: 'New Mexico major pipelines (EIA, approximate)',
				source: 'U.S. EIA',
				confidence: 'Approximate routes',
				swatch: lineSwatch({ ...LINE.eia, color: PIPE_COLORS.gas })
			},
			{ id: 'surv', name: 'TX survey sections', source: 'Railroad Commission of Texas', swatch: areaSwatch({ ...LINE.survey, dash: '1.5 2' }) }
		]
	}
];

export const LAYERS: Record<LayerId, LayerDef> = Object.fromEntries(
	LAYER_GROUPS.flatMap((g) => g.layers).map((l) => [l.id, l])
) as Record<LayerId, LayerDef>;

/** Which property a layer belongs to, if any (connections, reference and public records belong to none). */
export const LAYER_PROPERTY: Partial<Record<LayerId, PropertyKey>> = Object.fromEntries(
	LAYER_GROUPS.flatMap((g) => (g.property ? g.layers.map((l) => [l.id, g.property]) : []))
);

/** The panel's "Show" filter: every property, or only those LeaCo holds a given way. */
export type HoldingFilter = 'all' | Holding;

export type LayerView = 'ops' | 'land' | 'all';

const ALL_AREA_LAYERS = AREAS.flatMap(areaIds);
const WELLS_AND_INJECTORS = AREAS.flatMap((k) => [areaLayer(k, 'wells'), areaLayer(k, 'inj')]);

/** Quick sets, as on the reference map (less "Public roads", decision A6). */
export const VIEWS: Record<LayerView, { label: string; on: LayerId[] }> = {
	ops: { label: 'Operations', on: ['state', ...ALL_AREA_LAYERS, 'dp', 'winkler', 'crawford', 'routes'] },
	land: {
		label: 'Land & rights',
		on: ['state', ...WELLS_AND_INJECTORS, 'dp', 'winkler', 'crawford', 'supply', 'swd', 'flow', 'oncor', 'oneok', 'txw', 'pipes', 'eia', 'surv', 'nmw']
	},
	all: { label: 'Everything', on: [...LAYER_IDS] }
};

export function viewState(view: LayerView): LayerState {
	const on = new Set(VIEWS[view].on);
	return Object.fromEntries(LAYER_IDS.map((id) => [id, on.has(id)])) as LayerState;
}

export function allLayers(on: boolean): LayerState {
	return Object.fromEntries(LAYER_IDS.map((id) => [id, on])) as LayerState;
}

/** Every quick set the state matches exactly. */
export function viewsOf(state: LayerState): LayerView[] {
	return (['ops', 'land', 'all'] as const).filter((v) => {
		const want = viewState(v);
		return LAYER_IDS.every((id) => want[id] === state[id]);
	});
}

/** Selections saved before layers were grouped by property used one switch for every lease. */
const LEGACY: Record<string, AreaLayerKind> = { areas: 'area', wells: 'wells', injectors: 'inj' };

/** Reads a saved selection, ignoring anything malformed or unknown. Layers it doesn't mention start as in the Operations set. */
export function parseLayerState(raw: string | null): LayerState | null {
	if (!raw) return null;
	try {
		const obj = JSON.parse(raw) as Record<string, unknown>;
		if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
		const base = viewState('ops');
		for (const [old, kind] of Object.entries(LEGACY))
			if (typeof obj[old] === 'boolean') for (const k of AREAS) base[areaLayer(k, kind)] = obj[old] as boolean;
		for (const id of LAYER_IDS) if (typeof obj[id] === 'boolean') base[id] = obj[id] as boolean;
		return base;
	} catch {
		return null;
	}
}

/** The selection with every property the Show filter hides switched off: what the map actually draws. */
export function visibleLayers(state: LayerState, filter: HoldingFilter, holdingOf: (k: PropertyKey) => Holding): LayerState {
	if (filter === 'all') return state;
	const out = { ...state };
	for (const id of LAYER_IDS) {
		const p = LAYER_PROPERTY[id];
		if (p && holdingOf(p) !== filter) out[id] = false;
	}
	return out;
}

export function parseHoldingFilter(raw: string | null): HoldingFilter | null {
	return raw === 'all' || raw === 'owned' || raw === 'planned' || raw === 'operated' ? raw : null;
}
