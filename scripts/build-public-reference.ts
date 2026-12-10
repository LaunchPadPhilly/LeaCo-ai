/**
 * Builds the committed, public-only reference data the dashboard uses wherever LeaCo's private
 * files aren't present (UAT, production):
 *
 *   pnpm run reference:build
 *
 * Reads data/private/ (gitignored) and writes src/lib/leaco/reference/{wells,layers,public-records}.json.
 * Only PUBLIC fields are copied: state-record identity and location (NM OCD), and public map
 * layers (U.S. Census TIGER state line and routes, BLM Crawford Ranch outline). Plus each well's
 * Amplified link from the reviewed ID worksheet. Never copied: daily-report volumes, pumper
 * notes, prices, the LeaCo KMZ (Winkler Ranch and its planned features, Oncor, ONEOK), or
 * asset-list notes. (The XRI supply area's outline is the public BLM township T26S R37E, committed
 * separately in reference/xri-supply.json, not copied from the private files.)
 *
 * public-records.json holds the map's "Public records (~5 mi)" layers, taken from the reference
 * LeaCo Map (data/private/prototype/leaco_map.html, which embeds them): NM OCD wells, Texas RRC
 * wells, pipelines and survey sections, and U.S. EIA New Mexico pipelines. Every field in it
 * comes from those public datasets. The map loads it only when one of those layers is on.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const PRIVATE = 'data/private';
const OUT = 'src/lib/leaco/reference';

type KitAsset = { n: string; key: string; k: 'Well' | 'Injector'; ar: string; x: number; y: number; api?: string; sn?: string; op?: string; lt?: string };
const kit = JSON.parse(readFileSync(`${PRIVATE}/combined_data.json`, 'utf8')) as {
	assets: KitAsset[];
	hulls: Record<string, [number, number][]>;
	routes: { a: string; b: string; mi: number; via: [string, number][]; g: [number, number][][] }[];
	rgaps: { a: string; mi: number; g: [number, number][] }[];
};
const state = JSON.parse(readFileSync(`${PRIVATE}/stateline.json`, 'utf8')) as { line: [number, number][][]; tx: { type: string; coordinates: unknown } };
const crawford = JSON.parse(readFileSync(`${PRIVATE}/crawford.json`, 'utf8')) as { crawford: { type: string; coordinates: unknown } };

// ---- Amplified links from the reviewed worksheet
const sheet = readFileSync(`${PRIVATE}/amplified/customer-id-worksheet.csv`, 'utf8').replace(/\r/g, '').trim().split('\n');
const header = sheet[0].split(',');
const col = (n: string) => header.indexOf(n);
const rows = sheet.slice(1).map((line) => {
	const cells: string[] = [];
	let cur = '';
	let q = false;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i];
		if (q) {
			if (ch === '"' && line[i + 1] === '"') (cur += '"'), i++;
			else if (ch === '"') q = false;
			else cur += ch;
		} else if (ch === '"') q = true;
		else if (ch === ',') cells.push(cur), (cur = '');
		else cur += ch;
	}
	cells.push(cur);
	return cells;
});

type Link = { customerAssetId: string; amplifiedId: number | null; status: 'confirmed' | 'probable' | 'conflict'; note: string | null };
const linkByKey = new Map<string, Link>();
for (const r of rows) {
	if (r[col('type')] !== 'well' || !r[col('leaco_well')]) continue;
	const check = r[col('check')].replace(/^CONFIRM:\s*/, '');
	linkByKey.set(r[col('leaco_well')], {
		customerAssetId: r[col('current_customer_asset_id')],
		amplifiedId: Number(r[col('amplified_id')]) || null,
		// "probable": same lease and well number, Amplified just labels the kind differently.
		status: !check ? 'confirmed' : /kind|injector/i.test(check) ? 'probable' : 'conflict',
		note: check || null
	});
}

const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
const wells = kit.assets.map((a) => ({
	key: a.key,
	name: a.n,
	kind: a.k === 'Injector' ? 'injector' : 'well',
	area: a.ar,
	lat: r5(a.y),
	lon: r5(a.x),
	api: a.api ?? null,
	stateName: a.sn ?? null,
	operator: a.op ?? null,
	landType: a.lt ?? null,
	amplified: linkByKey.get(a.key) ?? null
}));

const layers = {
	note: 'Public layers only. State line: U.S. Census TIGER. Routes: computed on U.S. Census TIGER roads, not confirmed with LeaCo. Crawford Ranch: BLM NM surface ownership (ownership unconfirmed). Operating-area hulls: drawn around NM OCD well locations (approximate). Winkler Ranch boundary is LeaCo data and is not included.',
	hulls: kit.hulls,
	stateLine: state.line,
	texas: state.tx,
	routes: kit.routes,
	roadGaps: kit.rgaps,
	crawford: crawford.crawford
};

// ---- Public records from the reference map. Its data object is a JSON literal (`const D={...};`);
// find its end by matching braces outside strings, then copy only the public fields, by name.
function embeddedObject(html: string, marker: string): unknown {
	const start = html.indexOf(marker);
	if (start < 0) throw new Error(`leaco_map.html: ${marker} not found`);
	const from = start + marker.length;
	let depth = 0;
	let inString = false;
	for (let i = from; i < html.length; i++) {
		const ch = html[i];
		if (inString) {
			if (ch === '\\') i++;
			else if (ch === '"') inString = false;
		} else if (ch === '"') inString = true;
		else if (ch === '{') depth++;
		else if (ch === '}' && --depth === 0) return JSON.parse(html.slice(from, i + 1));
	}
	throw new Error(`leaco_map.html: ${marker} is not closed`);
}
type Line = [number, number][];
const proto = embeddedObject(readFileSync(`${PRIVATE}/prototype/leaco_map.html`, 'utf8'), 'const D=') as {
	nmw: { n: string; t: string; op: string; api: string; x: number; y: number }[];
	txw: { n: string; t: string; x: number; y: number }[];
	pipes: { op: string; sys: string; c: string; t: string; s: string; dia: number | null; mi: number; g: Line[] }[];
	eia: { op: string; nm: string; c: string; s: string; mi: number; g: Line[] }[];
	surveys: { n: string; a: string; o: string; g: Line }[];
};
const line = (l: Line): Line => l.map(([x, y]) => [r5(x), r5(y)]);
const records = {
	note: 'Public records within ~5 mi of LeaCo areas, as on the reference LeaCo Map. NM wells: NM Oil Conservation Division. TX wells, pipelines (permit data) and survey sections: Railroad Commission of Texas. NM major pipelines: U.S. EIA (Jan 2020, approximate routes).',
	nmw: proto.nmw.map((w) => ({ n: w.n, t: w.t, op: w.op, api: w.api, x: r5(w.x), y: r5(w.y) })),
	txw: proto.txw.map((w) => ({ n: w.n, t: w.t, x: r5(w.x), y: r5(w.y) })),
	pipes: proto.pipes.map((p) => ({ op: p.op, sys: p.sys, c: p.c, t: p.t, s: p.s, dia: p.dia ?? null, mi: p.mi, g: p.g.map(line) })),
	eia: proto.eia.map((p) => ({ op: p.op, nm: p.nm, c: p.c, s: p.s, mi: p.mi, g: p.g.map(line) })),
	surveys: proto.surveys.map((s) => ({ n: s.n, a: s.a, o: s.o, g: line(s.g) }))
};

mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/wells.json`, JSON.stringify({ source: 'NM OCD state well records (locations approximate); Amplified links from the reviewed ID worksheet', wells }, null, 1) + '\n');
writeFileSync(`${OUT}/layers.json`, JSON.stringify(layers) + '\n');
writeFileSync(`${OUT}/public-records.json`, JSON.stringify(records) + '\n');

const counts = { confirmed: 0, probable: 0, conflict: 0, none: 0 };
for (const w of wells) counts[w.amplified?.status ?? 'none']++;
console.log(`wells.json: ${wells.length} wells; Amplified links ${JSON.stringify(counts)}`);
console.log(`layers.json: ${Object.keys(layers.hulls).length} hulls, ${layers.routes.length} routes, ${layers.roadGaps.length} gap, state line, Crawford`);
console.log(
	`public-records.json: ${records.nmw.length} NM wells, ${records.txw.length} TX wells, ${records.pipes.length} TX pipelines, ${records.eia.length} EIA pipelines, ${records.surveys.length} survey sections`
);
