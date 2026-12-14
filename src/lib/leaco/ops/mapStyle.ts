/**
 * How every map layer is drawn, in one place: the map (OpsMap.svelte) and the legend swatches
 * (layers.ts, LayersPanel.svelte) both read from here, so the two can't drift apart.
 *
 * The rules (DESIGN.md, "Map"):
 * - colour says what kind of thing a line is: pipelines by product (gas orange, crude brown,
 *   NGL magenta), power amber, water blue/cyan, roads cased tan, driving routes purple,
 *   boundaries neutral grey; red is kept for alerts;
 * - the pattern says its status, the same on every layer: solid exists, dashed planned or
 *   proposed, dotted abandoned, a thin long dash an approximate route;
 * - width says importance; a halo or casing keeps a line readable over the aerial photo, and
 *   power lines carry pylon ticks so they never read as a pipeline.
 *
 * Map colours are fixed (they sit on published base tiles), so they don't follow the theme.
 */

export type LineStyle = {
	color: string;
	width: number;
	/** SVG stroke-dasharray, in screen pixels (the map draws non-scaling strokes). */
	dash?: string;
	opacity?: number;
	/** Round caps turn a "0.1 n" dash into dots. */
	cap?: 'round' | 'butt';
	/** Drawn underneath, wider: a white halo, or a road's dark edge. */
	halo?: { color: string; width: number };
	/** Pylon ticks across the line (power). */
	ticks?: boolean;
	/** Area fill, for polygons; may be a pattern from MAP_PATTERNS. */
	fill?: string;
};

const halo = (width: number, color = '#ffffff') => ({ color, width: width + 3.5 });

/** Pylon ticks: wide, very short dashes on the same period as the power line's own dash. */
export const TICKS = { width: 8, dash: '1.4 11.6' } as const;

/** Patterns the map defines once in its <defs>; fills refer to them by id. */
export const MAP_PATTERNS = {
	power: 'ops-hatch-power',
	planned: 'ops-hatch-planned'
} as const;

const pattern = (id: string) => `url(#${id})`;

export const PIPE_COLORS = {
	gas: '#e8590c',
	crude: '#6b4226',
	ngl: '#c2255c',
	other: '#6c757d'
} as const;

/** Line layers. Pipeline colours come from PIPE_COLORS by product; these give the rest of the style. */
export const LINE = {
	state: { color: '#3b3f45', width: 2.4, dash: '12 4 2 4', halo: { color: 'rgb(255 255 255 / 70%)', width: 6 } },
	survey: { color: '#bdb8ad', width: 1, dash: '0.1 3.5', cap: 'round' },
	supply: { color: '#0c8599', width: 1.6, dash: '10 4', fill: 'rgb(12 133 153 / 8%)' },
	oncor: { color: '#b7791f', width: 1.6, fill: pattern(MAP_PATTERNS.power) },
	power: { color: '#b7791f', width: 1.4, dash: '8 5', ticks: true },
	road: { color: '#f1e4c3', width: 2.2, dash: '6 4', halo: { color: '#6b5e4a', width: 5 } },
	flow: { color: '#1c7ed6', width: 2.2, dash: '8 5', halo: halo(2.2) },
	oneok: { color: '#ae3ec9', width: 3, dash: '10 5', halo: halo(3) },
	pipe: { color: PIPE_COLORS.gas, width: 1.5, opacity: 0.95, cap: 'round', halo: halo(1.5) },
	pipeTransmission: { color: PIPE_COLORS.gas, width: 2.6, opacity: 0.95, cap: 'round', halo: halo(2.6) },
	pipeAbandoned: { color: '#7e8794', width: 1.8, dash: '0.1 4.5', cap: 'round', opacity: 0.8 },
	eia: { color: PIPE_COLORS.gas, width: 1.4, dash: '14 6', opacity: 0.9, cap: 'round' },
	route: { color: '#5b3cc4', width: 3.6, cap: 'round', halo: { color: '#ffffff', width: 7 } },
	gap: { color: '#c53030', width: 3, dash: '5 4' }
} as const satisfies Record<string, LineStyle>;

/** Point layers (LeaCo map files): dot colour and radius in screen pixels. */
export const POINT = {
	pond: { color: '#29a3b8', fill: 'rgb(41 163 184 / 50%)', r: 4 },
	fw: { color: '#3d8fd1', r: 2.6 },
	swd: { color: '#1f5f6b', fill: 'rgb(31 95 107 / 35%)', r: 3.4 }
} as const;

/** How LeaCo holds each piece of land. Drives the outline style and the panel's "Show" filter. */
export type Holding = 'owned' | 'sua' | 'planned' | 'operated' | 'prospect';

/**
 * Land outlines: owned is solid with a tint, a surface use agreement (others own the surface) an
 * olive dashed edge, planned dashed and hatched, an operated lease a dashed accent outline.
 */
export const HOLDING: Record<Holding, LineStyle & { label: string; describe: string }> = {
	owned: { label: 'Owned', describe: 'solid edge', color: '#1b2127', width: 2.2, fill: 'rgb(11 106 135 / 12%)' },
	sua: { label: 'Surface use', describe: 'others own the surface', color: '#5f7d16', width: 2, dash: '4 3', fill: 'rgb(95 125 22 / 12%)' },
	planned: { label: 'Planned', describe: 'dashed edge, hatched', color: '#1b2127', width: 2, dash: '7 3', fill: pattern(MAP_PATTERNS.planned) },
	operated: { label: 'Operated lease', describe: 'area around the wells', color: '#0b6a87', width: 1.6, dash: '6 3', fill: 'rgb(11 106 135 / 6%)' },
	prospect: { label: 'Prospect', describe: 'not owned, dotted edge', color: '#59626b', width: 1.8, dash: '0.1 4', cap: 'round', fill: 'none' }
};

/**
 * Kinds of land in LeaCo's map files (landAreas.ts sorts each shape into one by its KML folder).
 * The four holdings reuse their outline; the rest get their own. `other` is anything a folder
 * name doesn't say: drawn plainly, off until switched on.
 */
export type LandKind = 'owned' | 'sua' | 'lease' | 'rights' | 'access' | 'planned' | 'possible' | 'other';

export const LAND_KIND: Record<LandKind, LineStyle & { label: string; holding: Holding | null; r: number }> = {
	owned: { ...HOLDING.owned, label: 'Owned land (fee surface)', holding: 'owned', r: 3 },
	sua: { ...HOLDING.sua, label: 'Surface use agreement', holding: 'sua', r: 3 },
	lease: { ...HOLDING.operated, label: 'Oil & gas lease', holding: 'operated', r: 3 },
	rights: { label: 'Rights granted to others', color: '#0c8599', width: 1.6, dash: '2 3', fill: 'rgb(12 133 153 / 8%)', holding: null, r: 3 },
	access: { label: 'Access road or right-of-way', color: '#6b5e4a', width: 2, dash: '6 3', fill: 'rgb(107 94 74 / 10%)', holding: null, r: 3 },
	planned: { ...HOLDING.planned, label: 'Planned land project', holding: 'planned', r: 3 },
	possible: { ...HOLDING.prospect, label: 'Possible acquisition (not owned)', holding: 'prospect', r: 3 },
	other: { label: 'From LeaCo’s map files', color: '#495057', width: 1.2, fill: 'rgb(73 80 87 / 6%)', holding: null, r: 2.6 }
};

/** The selected property's outline. */
export const SELECTED = { color: '#0b6a87', width: 3.2 } as const;

/** Swatch SVG for a line style (legend), as a static string. */
export function lineSwatch(s: LineStyle, width = 22): string {
	const y = 5;
	const x2 = width - 1;
	const dash = s.dash ? ` stroke-dasharray="${s.dash}"` : '';
	const cap = s.cap ? ` stroke-linecap="${s.cap}"` : '';
	const op = s.opacity !== undefined ? ` stroke-opacity="${s.opacity}"` : '';
	const parts: string[] = [];
	if (s.halo) parts.push(`<line x1="1" y1="${y}" x2="${x2}" y2="${y}" stroke="${s.halo.color}" stroke-width="${Math.min(s.halo.width, 7)}" stroke-linecap="round"/>`);
	parts.push(`<line x1="1" y1="${y}" x2="${x2}" y2="${y}" stroke="${s.color}" stroke-width="${s.width}"${dash}${cap}${op}/>`);
	if (s.ticks) parts.push(`<line x1="1" y1="${y}" x2="${x2}" y2="${y}" stroke="${s.color}" stroke-width="${TICKS.width}" stroke-dasharray="${TICKS.dash}"/>`);
	return `<svg width="${width}" height="10">${parts.join('')}</svg>`;
}

/** Swatch SVG for an area style. Pattern fills become a flat tint, since a swatch can't see the map's <defs>. */
export function areaSwatch(s: LineStyle, rx = 0): string {
	const fill = s.fill?.startsWith('url(') ? (s.fill === HOLDING.planned.fill ? 'rgb(27 33 39 / 10%)' : 'rgb(183 121 31 / 18%)') : (s.fill ?? 'none');
	const dash = s.dash ? ` stroke-dasharray="${s.dash.split(' ').map((n) => Math.max(1.5, Number(n) * 0.6)).join(' ')}"` : '';
	return `<svg width="22" height="14"><rect x="1.5" y="1.5" width="19" height="11" rx="${rx}" fill="${fill}" stroke="${s.color}" stroke-width="${Math.min(s.width, 1.8)}"${dash}/></svg>`;
}

/** Swatch SVG for a point layer. */
export function dotSwatch(color: string, r: number, hollow = false): string {
	return `<svg width="14" height="14"><circle cx="7" cy="7" r="${r}" fill="${hollow ? 'none' : color}"${hollow ? ` stroke="${color}"` : ''}/></svg>`;
}
