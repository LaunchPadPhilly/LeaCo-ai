/**
 * Map layers: name, source and confidence in one table, so no layer can be drawn without
 * its citation (brief §4 rules 2 and 3). The layers panel, the legend and the map all
 * read from here.
 */
export const LAYER_IDS = [
	'state',
	'injectors',
	'wells',
	'areas',
	'dp',
	'winkler',
	'crawford',
	'supply',
	'swd',
	'flow',
	'fw',
	'pond',
	'power',
	'road',
	'routes',
	'oncor',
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

/**
 * Layers drawn from LeaCo's own map files and contracts (data/private/, never committed): only
 * present where those files are, i.e. locally. Elsewhere the panel says they aren't loaded.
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

export type LayerGroup = { title: string; layers: LayerDef[] };

const line = (stroke: string, w: number, dash = '') =>
	`<svg width="22" height="10"><line x1="1" y1="5" x2="21" y2="5" stroke="${stroke}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/></svg>`;
const dot = (color: string, r: number, hollow = false) =>
	`<svg width="14" height="14"><circle cx="7" cy="7" r="${r}" fill="${hollow ? 'none' : color}"${hollow ? ` stroke="${color}"` : ''}/></svg>`;
const box = (attrs: string) => `<svg width="22" height="14"><rect x="1.5" y="1.5" width="19" height="11" ${attrs}/></svg>`;

/**
 * Same groups, order and names as the reference LeaCo Map (claude.ai artifact "LeaCo Map").
 * "Public roads (U.S. Census)" stays out (owner request 2026-11-20, decision A6).
 */
export const LAYER_GROUPS: LayerGroup[] = [
	{
		title: 'Reference',
		layers: [{ id: 'state', name: 'State line (Texas / New Mexico)', source: 'U.S. Census TIGER' }]
	},
	{
		title: 'LeaCo operations (selected period)',
		layers: [
			{ id: 'injectors', name: 'Injectors', source: 'LeaCo Daily Reports; locations NM OCD', confidence: 'Locations approximate' },
			{ id: 'wells', name: 'Producing wells', source: 'LeaCo Daily Reports; locations NM OCD', confidence: 'Locations approximate' },
			{ id: 'areas', name: 'Operating areas (approximate)', source: 'Drawn around LeaCo’s well locations', confidence: 'Approximate, not lease lines' },
			{ id: 'dp', name: 'XRI water delivery point', source: 'XRI Water Services Agreement, Annex I' }
		]
	},
	{
		title: 'LeaCo land',
		layers: [
			{ id: 'winkler', name: 'Winkler Ranch', source: 'LeaCo KMZ' },
			{ id: 'crawford', name: 'Crawford Ranch', source: 'BLM NM surface ownership', confidence: 'Ownership unconfirmed' },
			{ id: 'supply', name: 'XRI supply area (T26S R37E)', source: 'XRI Water Services Agreement, Annex IV', swatch: box('fill="rgba(221,107,32,.08)" stroke="#dd6b20" stroke-dasharray="4 3"') },
			{ id: 'swd', name: 'Winkler SWD pads (24 planned, 3 permitted)', source: 'LeaCo map files', swatch: '<svg width="14" height="14"><rect x="2" y="2" width="10" height="10" fill="#1f5f6b"/></svg>' },
			{ id: 'flow', name: 'Winkler planned water lines', source: 'LeaCo map files', swatch: line('#2b6cb0', 2) },
			{ id: 'fw', name: 'Winkler planned fresh water wells', source: 'LeaCo map files', swatch: dot('#3d8fd1', 3.5) },
			{ id: 'pond', name: 'Winkler planned ponds', source: 'LeaCo map files', swatch: box('fill="#29a3b8" opacity=".7" stroke="none"') },
			{ id: 'power', name: 'Winkler planned power lines', source: 'LeaCo map files', swatch: line('#d69e2e', 2, '4 3') },
			{ id: 'road', name: 'Winkler planned roads', source: 'LeaCo map files', swatch: line('#9a8f7c', 2) }
		]
	},
	{
		title: 'Roads',
		layers: [
			{
				id: 'routes',
				name: 'Routes between LeaCo areas',
				source: 'Computed on U.S. Census TIGER roads',
				confidence: 'Shortest drive on public roads, not confirmed with LeaCo'
			}
		]
	},
	{
		title: 'Easements & third parties',
		layers: [
			{ id: 'oncor', name: 'Oncor 345 kV & 765 kV', source: 'LeaCo map files; Oncor survey', swatch: '<svg width="22" height="14"><rect x="1.5" y="3" width="19" height="8" fill="rgba(197,48,48,.18)" stroke="#c53030"/></svg>' },
			{ id: 'oneok', name: 'ONEOK Lizard Loop (proposed)', source: 'LeaCo map files', swatch: line('#2f855a', 2.6) }
		]
	},
	{
		title: 'Public records (~5 mi)',
		layers: [
			{ id: 'nmw', name: 'NM wells, other operators', source: 'NM Oil Conservation Division', swatch: dot('#7d7a73', 2.6) },
			{ id: 'txw', name: 'TX wells, active/permitted', source: 'Railroad Commission of Texas', swatch: dot('#5f5a52', 2.6) },
			{ id: 'txp', name: 'TX wells, plugged/dry', source: 'Railroad Commission of Texas', swatch: dot('#a8a294', 2.2, true) },
			{ id: 'pipes', name: 'Texas pipelines, in service (RRC)', source: 'Railroad Commission of Texas', swatch: line('#e8590c', 2) },
			{ id: 'pipesab', name: 'Texas pipelines, abandoned (RRC)', source: 'Railroad Commission of Texas', swatch: line('#9a948a', 1.4, '2 3') },
			{ id: 'eia', name: 'New Mexico major pipelines (EIA, approximate)', source: 'U.S. EIA', confidence: 'Approximate routes', swatch: line('#e8590c', 2.4, '7 3') },
			{ id: 'surv', name: 'TX survey sections', source: 'Railroad Commission of Texas', swatch: box('fill="none" stroke="#b8ad95" stroke-dasharray="3 2"') }
		]
	}
];

export const LAYERS: Record<LayerId, LayerDef> = Object.fromEntries(
	LAYER_GROUPS.flatMap((g) => g.layers).map((l) => [l.id, l])
) as Record<LayerId, LayerDef>;

export type LayerView = 'ops' | 'land' | 'all';

/** Quick sets, as on the reference map (less "Public roads", decision A6). */
export const VIEWS: Record<LayerView, { label: string; on: LayerId[] }> = {
	ops: { label: 'Operations', on: ['state', 'injectors', 'wells', 'areas', 'dp', 'winkler', 'crawford', 'routes'] },
	land: {
		label: 'Land & rights',
		on: ['state', 'injectors', 'wells', 'dp', 'winkler', 'crawford', 'supply', 'swd', 'flow', 'oncor', 'oneok', 'txw', 'pipes', 'eia', 'surv', 'nmw']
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

/** Reads a saved selection, ignoring anything malformed or unknown. Layers it doesn't mention start off. */
export function parseLayerState(raw: string | null): LayerState | null {
	if (!raw) return null;
	try {
		const obj = JSON.parse(raw) as Record<string, unknown>;
		const base = viewState('ops');
		for (const id of LAYER_IDS) if (typeof obj[id] === 'boolean') base[id] = obj[id] as boolean;
		return base;
	} catch {
		return null;
	}
}
