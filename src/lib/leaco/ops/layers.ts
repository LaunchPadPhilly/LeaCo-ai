import { MORE_LAYERS, OTHER_LAND, PROSPECTS, areaBounds, isLandLayer, kindOfLayer, landLayerDefault, type LandArea, type LandLayerKey } from './landAreas';
import { HOLDING, LAND_KIND, LINE, POINT, PIPE_COLORS, areaSwatch, dotSwatch, lineSwatch, type Holding } from './mapStyle';
import type { AreaKey, LonLat, PropertyKey } from './types';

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
/**
 * Which layers are on. The fixed layers always have a value; a land layer from LeaCo's map
 * files (`land:<group>:<kind>`, landAreas.ts) only once someone has switched it, and until
 * then takes its default (`landLayerDefault`).
 */
export type LayerState = Record<LayerId, boolean> & Partial<Record<LandLayerKey, boolean>>;
/** A fixed layer or a land layer from LeaCo's map files. */
export type AnyLayerId = LayerId | LandLayerKey;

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
	id: AnyLayerId;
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
	/** Land from LeaCo's map files on no known property: where "Go to" goes. */
	bounds?: [LonLat, LonLat];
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
		layers: [{ id: 'crawford', name: 'Boundary', source: 'BLM NM surface ownership', confidence: 'Surface owned by others', swatch: areaSwatch(HOLDING.sua) }],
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
			{ id: 'supply', name: 'XRI supply area (T26S R37E)', source: 'XRI Water Services Agreement, Annex IV; outline BLM PLSS', swatch: areaSwatch(LINE.supply) },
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

const KIND_ORDER = Object.keys(LAND_KIND);
/** A map file's name as people read it: no folder, no extension, underscores as spaces. */
const fileName = (path: string) => (path.split('/').pop() ?? path).replace(/\.km[lz]$/i, '').replace(/_+/g, ' ');

/** One panel row per land layer: the kind's swatch, the files it comes from. */
function landLayerDef(id: LandLayerKey, areas: LandArea[]): LayerDef {
	const kind = kindOfLayer(id);
	const s = LAND_KIND[kind];
	const files = [...new Set(areas.map((a) => fileName(a.file)))];
	const onlyPoints = areas.every((a) => !a.polygons.length && !a.lines.length);
	const onlyLines = areas.every((a) => !a.polygons.length && a.lines.length);
	return {
		id,
		name: areas[0].category,
		source: `LeaCo map files · ${files.length > 2 ? `${files.length} files` : files.join(', ')}`,
		confidence: kind === 'other' ? 'Folder not recognised; shown as it is in the file' : undefined,
		swatch: onlyPoints ? dotSwatch(s.color, 3.5) : onlyLines ? lineSwatch(s) : areaSwatch(s)
	};
}

/**
 * The panel's groups with LeaCo's map-file land added: a property's land joins its card, land
 * on no known property gets a card of its own (named from its folder, e.g. "Chevron") after
 * the properties, and anything unrecognised goes in a last card, off by default.
 */
export function layerGroupsWith(areas: LandArea[]): LayerGroup[] {
	const byLayer = new Map<LandLayerKey, LandArea[]>();
	for (const a of areas) byLayer.set(a.layer, [...(byLayer.get(a.layer) ?? []), a]);
	const layersOf = (group: string) =>
		[...byLayer.entries()]
			.filter(([, list]) => list[0].group === group)
			.sort(([a, la], [b, lb]) => KIND_ORDER.indexOf(kindOfLayer(a)) - KIND_ORDER.indexOf(kindOfLayer(b)) || la[0].category.localeCompare(lb[0].category))
			.map(([id, list]) => landLayerDef(id, list));

	const fixed = LAYER_GROUPS.map((g) => (g.property ? { ...g, layers: [...g.layers, ...layersOf(g.property)] } : g));
	const extraKeys = [...new Set(areas.map((a) => a.group))].filter((k) => !fixed.some((g) => g.property === k));
	const extra = extraKeys.map((key): LayerGroup => {
		const list = areas.filter((a) => a.group === key);
		return {
			key,
			title: list[0].groupTitle,
			sub:
				key === MORE_LAYERS.key
					? 'Other folders in the map files, off until switched on'
					: key === PROSPECTS.key
						? 'Places LeaCo may buy, not owned · admins only'
						: 'LeaCo map files',
			layers: layersOf(key),
			bounds: areaBounds(list) ?? undefined
		};
	});
	const order = (g: LayerGroup) => (g.key === MORE_LAYERS.key ? 3 : g.key === PROSPECTS.key ? 2 : g.key === OTHER_LAND.key ? 1 : 0);
	const named = extra.filter((g) => order(g) === 0).sort((a, b) => a.title.localeCompare(b.title));
	const firstShared = fixed.findIndex((g) => !g.property);
	return [
		...fixed.slice(0, firstShared),
		...named,
		...extra.filter((g) => order(g) === 1),
		...extra.filter((g) => order(g) === 2),
		...fixed.slice(firstShared),
		...extra.filter((g) => order(g) === 3)
	];
}

/** Every land layer the areas are drawn on. */
export const landLayerIds = (areas: LandArea[]) => [...new Set(areas.map((a) => a.layer))];

/** Whether a layer is on: a land layer nobody has switched takes its default. */
export function layerOn(state: LayerState, id: AnyLayerId): boolean {
	if (isLandLayer(id)) return state[id] ?? landLayerDefault(id);
	return state[id as LayerId];
}

/** The panel's "Show" filter: every property, or only those LeaCo holds a given way. */
export type HoldingFilter = 'all' | Holding;

/** How a layer's land is held, for the Show filter: its property's holding, or a land layer's kind. Null: not land. */
export function layerHolding(id: AnyLayerId, holdingOf: (k: PropertyKey) => Holding): Holding | null {
	if (isLandLayer(id)) return LAND_KIND[kindOfLayer(id)].holding;
	const p = LAYER_PROPERTY[id as LayerId];
	return p ? holdingOf(p) : null;
}

/** Whether the Show filter keeps a group's card: shared groups always; a property's or a land group's when any of its land is held that way. */
export function groupShown(g: LayerGroup, filter: HoldingFilter, holdingOf: (k: PropertyKey) => Holding): boolean {
	if (filter === 'all') return true;
	if (g.property && holdingOf(g.property) === filter) return true;
	const land = g.layers.filter((l) => isLandLayer(l.id));
	if (!g.property && !land.length) return true;
	return land.some((l) => layerHolding(l.id, holdingOf) === filter);
}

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

/** A quick set. Land layers from the map files take their defaults, except in Everything, which turns them all on. */
export function viewState(view: LayerView, land: LandLayerKey[] = []): LayerState {
	const on = new Set(VIEWS[view].on);
	const state = Object.fromEntries(LAYER_IDS.map((id) => [id, on.has(id)])) as LayerState;
	if (view === 'all') for (const id of land) state[id] = true;
	return state;
}

export function allLayers(on: boolean, land: LandLayerKey[] = []): LayerState {
	const state = Object.fromEntries(LAYER_IDS.map((id) => [id, on])) as LayerState;
	for (const id of land) state[id] = on;
	return state;
}

/** Every quick set the state matches exactly. */
export function viewsOf(state: LayerState, land: LandLayerKey[] = []): LayerView[] {
	return (['ops', 'land', 'all'] as const).filter((v) => {
		const want = viewState(v, land);
		return [...LAYER_IDS, ...land].every((id) => layerOn(want, id) === layerOn(state, id));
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
		for (const [id, v] of Object.entries(obj)) if (isLandLayer(id) && typeof v === 'boolean') base[id] = v;
		return base;
	} catch {
		return null;
	}
}

/**
 * What the map actually draws: the selection, land layers resolved to their defaults, and
 * everything the Show filter hides switched off (a fixed layer by its property's holding, a
 * land layer by its own kind).
 */
export function visibleLayers(state: LayerState, filter: HoldingFilter, holdingOf: (k: PropertyKey) => Holding, land: LandLayerKey[] = []): LayerState {
	const out = { ...state };
	for (const id of land) out[id] = layerOn(state, id);
	if (filter === 'all') return out;
	for (const id of [...LAYER_IDS, ...land]) {
		const h = layerHolding(id, holdingOf);
		if (h && h !== filter) out[id] = false;
	}
	return out;
}

export function parseHoldingFilter(raw: string | null): HoldingFilter | null {
	return raw === 'all' || raw === 'owned' || raw === 'sua' || raw === 'planned' || raw === 'operated' || raw === 'prospect' ? raw : null;
}

/** Whether any of the land is a possible acquisition (only admins are sent any: withoutProspects). */
export const hasProspects = (areas: LandArea[]) => areas.some((a) => a.kind === 'possible');

/** The Show filter as it can apply: "Prospects" saved by an admin's browser means All when no prospects are drawn. */
export function effectiveFilter(filter: HoldingFilter, prospects: boolean): HoldingFilter {
	return filter === 'prospect' && !prospects ? 'all' : filter;
}
