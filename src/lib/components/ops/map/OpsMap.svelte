<script lang="ts">
	import { easeCubicOut, interpolateNumber, select, timer, zoom, zoomIdentity, zoomTransform, type Timer, type ZoomBehavior } from 'd3';
	import { onMount } from 'svelte';
	import { fmt } from '$lib/leaco/ops/format';
	import { dayCountOf, shortDay, type Period } from '$lib/leaco/ops/period';
	import { AREA_KEYS, DELIVERY_POINT, PROPERTIES, PROPERTY_KEYS } from '$lib/leaco/ops/properties';
	import { assetStyle, injectorPeriod } from '$lib/leaco/ops/status';
	import { volumeText, pressureText } from '$lib/leaco/ops/assetText';
	import type { FeatureInfo } from '$lib/leaco/ops/feature';
	import {
		LAND_LAYER_IDS,
		PUBLIC_LAYER_IDS,
		areaLayer,
		landLayerIds,
		layerGroupsWith,
		parseHoldingFilter,
		effectiveFilter,
		hasProspects,
		allLayers,
		parseLayerState,
		viewState,
		visibleLayers,
		type AnyLayerId,
		type HoldingFilter,
		type LandLayerId,
		type LayerState
	} from '$lib/leaco/ops/layers';
	import type { LandArea } from '$lib/leaco/ops/landAreas';
	import { HOLDING, LAND_KIND, LINE, MAP_PATTERNS, POINT, SELECTED, TICKS, type LineStyle } from '$lib/leaco/ops/mapStyle';
	import {
		NM_WELL_COLORS,
		NM_WELL_OTHER,
		eiaInfo,
		eiaTip,
		isInService,
		isTxActive,
		landInfo,
		landTip,
		nmWellInfo,
		nmWellTip,
		pipeColor,
		surveyInfo,
		surveyTip,
		txPipeInfo,
		txPipeTip,
		txWellInfo,
		txWellTip,
		type LandFeature,
		type PublicRecords
	} from '$lib/leaco/ops/mapFeatures';
	import publicRecordsUrl from '$lib/leaco/reference/public-records.json?url';
	import { BASEMAPS, BASEMAP_STORAGE_SUFFIX, DEFAULT_BASEMAP, parseBasemap, tileBounds, tilesFor, zoomFor, type BasemapId, type Tile } from '$lib/leaco/ops/basemap';
	import type { AreaKey, LonLat, OpsAsset, OpsData, PropertyKey, Route } from '$lib/leaco/ops/types';
	import { storageKeyPrefix } from '$lib/appConfig';
	import AssetGlyph from './AssetGlyph.svelte';
	import LayersPanel from './LayersPanel.svelte';
	import { ALL_AREAS, boundsOf, lineD, makeProjection, polygonsD, projector, rotatePoint, scaleBar } from './geo';

	let {
		data,
		period,
		selectedAsset = null,
		selectedProperty = null,
		onasset,
		onproperty,
		onfeature,
		layersOpen = false,
		overview = false
	}: {
		data: OpsData;
		period: Period;
		selectedAsset?: string | null;
		selectedProperty?: PropertyKey | null;
		onasset: (key: string | null) => void;
		onproperty: (key: PropertyKey | null) => void;
		onfeature: (info: FeatureInfo) => void;
		/** Start with the Layers panel open. */
		layersOpen?: boolean;
		/**
		 * The Overview's map: a fixed picture of LeaCo's properties (outlines and names only).
		 * No zoom, pan, rotation, search or layers; picking a property (its outline here, or a
		 * card on the page) flies to it, and a click on empty map goes back to all of them.
		 */
		overview?: boolean;
	} = $props();

	/** The overview draws LeaCo's properties: outlines and names, each lease's wells and injectors, and LeaCo's land from its map files. */
	const OVERVIEW_ON: LayerState = (() => {
		const s = allLayers(false);
		for (const k of AREA_KEYS) for (const kind of ['area', 'wells', 'inj'] as const) s[areaLayer(k, kind)] = true;
		s.crawford = true;
		s.winkler = true;
		return s;
	})();

	// ---------- layers (per-viewer choice, remembered in this browser only)
	const LAYERS_KEY = `${storageKeyPrefix}ops-layers`;
	let layers = $state<LayerState>(viewState('ops'));
	let layersReady = false;
	let layersPanel: LayersPanel | undefined = $state();
	/** The panel's "Show" filter (owned / planned / operated land), remembered alongside the layers. */
	const HOLDING_KEY = `${storageKeyPrefix}ops-land-filter`;
	let holding = $state<HoldingFilter>('all');
	/** Land from LeaCo's map files (Admin → Map): its layers and the panel's groups follow the data. */
	const landIds = $derived(landLayerIds(data.landAreas));
	const groups = $derived(layerGroupsWith(data.landAreas));
	/** Prospects are only sent to admins; a "Prospects" filter saved in this browser means All without them. */
	const prospects = $derived(hasProspects(data.landAreas));
	/** What the map draws: the chosen layers (map-file land at its default until switched), less any land the Show filter hides. */
	const on = $derived(visibleLayers(overview ? OVERVIEW_ON : layers, overview ? 'all' : effectiveFilter(holding, prospects), (k) => PROPERTIES[k].holding, landIds));
	$effect(() => {
		const json = JSON.stringify(layers);
		const h = holding;
		// The overview never changes the layers, and must not overwrite the full map's saved choice.
		if (!layersReady || overview) return;
		try {
			localStorage.setItem(LAYERS_KEY, json);
			localStorage.setItem(HOLDING_KEY, h);
		} catch {
			/* storage unavailable: the choice just isn't remembered */
		}
	});

	// ---------- background map (USGS): Topo unless changed in Settings → Map (stored per browser)
	const BASEMAP_KEY = `${storageKeyPrefix}${BASEMAP_STORAGE_SUFFIX}`;
	let basemap = $state<BasemapId>(DEFAULT_BASEMAP);

	type View = { x: number; y: number; k: number };
	/**
	 * Tiles covering the screen at transform `v` (rotation included): `top` at the level whose
	 * tiles show at about 256 px, `under` the level below as a no-flash fallback.
	 */
	function viewTiles(v: View): { top: Tile[]; under: Tile[] } {
		const bm = BASEMAPS[basemap];
		if (!bm.url || !w || !h || !proj.invert) return { top: [], under: [] };
		const corners = (
			[
				[0, 0],
				[w, 0],
				[0, h],
				[w, h]
			] as const
		).map(([sx, sy]) => {
			const [vx, vy] = rotatePoint((sx - v.x) / v.k, (sy - v.y) / v.k, -rot.a, rot.px, rot.py);
			return proj.invert!([vx, vy]) as LonLat;
		});
		const lons = corners.map((c) => c[0]);
		const lats = corners.map((c) => c[1]);
		const box: [LonLat, LonLat] = [
			[Math.max(-180, Math.min(...lons)), Math.max(-85, Math.min(...lats))],
			[Math.min(180, Math.max(...lons)), Math.min(85, Math.max(...lats))]
		];
		let z = Math.min(bm.maxZoom, Math.max(3, zoomFor(proj.scale() * v.k)));
		let list = tilesFor(box, z);
		while (!list && z > 3) list = tilesFor(box, --z);
		return { top: list ?? [], under: z > 3 ? (tilesFor(box, z - 1, 60) ?? []) : [] };
	}
	const tileHref = (tl: Tile) => BASEMAPS[basemap].url!(tl.z, tl.x, tl.y);

	/**
	 * While fitBounds animates, the tile set is fixed: the tiles in view when the flight began
	 * (stretched as the map moves) plus the destination's. Working it out every frame instead
	 * asked the USGS server for a whole screen of tiles at each zoom level the flight passed
	 * through, and the destination's tiles queued behind them (it allows ~6 at a time).
	 */
	let flight = $state.raw<{ held: Tile[]; dest: Tile[] } | null>(null);
	let flightId = 0;

	/** Tiles to draw, coarse levels first so sharper tiles sit on top; keyed so a tile kept across a flight is not reloaded. */
	const basemapTiles = $derived.by(() => {
		if (!BASEMAPS[basemap].url) return [];
		let tiles: Tile[];
		if (flight) tiles = [...flight.held, ...flight.dest];
		else {
			const v = viewTiles(t);
			tiles = [...v.under, ...v.top];
		}
		const seen = new Set<string>();
		const seam = 1 / t.k; // ~1 screen pixel of overlap hides hairline seams
		return tiles
			.filter((tl) => {
				const key = `${tl.z}/${tl.x}/${tl.y}`;
				if (seen.has(key)) return false;
				seen.add(key);
				return true;
			})
			.sort((a, b) => a.z - b.z)
			.map((tl) => {
				const { nw, se } = tileBounds(tl.z, tl.x, tl.y);
				const a = P(nw);
				const b = P(se);
				return { key: `${tl.z}/${tl.x}/${tl.y}`, z: tl.z, tx: tl.x, ty: tl.y, href: tileHref(tl), x: a[0], y: a[1], w: b[0] - a[0] + seam, h: b[1] - a[1] + seam };
			});
	});

	// ---------- tile prefetch: fetch a property's tiles before it is picked, so the flight lands on cached tiles
	/** Hrefs already asked for (the browser keeps USGS tiles for a day). */
	const prefetched = new Set<string>();
	let prefetchQueue: string[] = [];
	let prefetchActive = 0;
	/** Below the browser's ~6 connections to the tile server, so tiles on screen still get through. */
	const PREFETCH_PARALLEL = 3;
	function pumpPrefetch() {
		while (prefetchActive < PREFETCH_PARALLEL && prefetchQueue.length) {
			const href = prefetchQueue.shift()!;
			if (prefetched.has(href)) continue;
			prefetched.add(href);
			prefetchActive++;
			const img = new Image();
			img.decoding = 'async';
			img.onload = img.onerror = () => {
				prefetchActive--;
				pumpPrefetch();
			};
			img.src = href;
		}
	}
	function queuePrefetch(tiles: Tile[], urgent: boolean) {
		const fresh = tiles.map(tileHref).filter((href) => !prefetched.has(href));
		if (!fresh.length) return;
		const rest = prefetchQueue.filter((href) => !fresh.includes(href));
		prefetchQueue = urgent ? [...fresh, ...rest] : [...rest, ...fresh];
		pumpPrefetch();
	}
	/** Start fetching the tiles a property's view needs (its card is hovered or focused). */
	export function prefetchProperty(key: PropertyKey, urgent = true) {
		if (!BASEMAPS[basemap].url) return;
		const target = viewFor(propertyBounds(key), 60);
		if (!target) return;
		const v = viewTiles(target);
		queuePrefetch([...v.top, ...v.under], urgent);
	}
	/** The overview, once settled, quietly fetches every property's tiles (and "all" again), so most picks land on cached tiles. */
	let idlePrefetch: ReturnType<typeof setTimeout> | null = null;
	function scheduleIdlePrefetch(delay = 2000) {
		if (!overview) return;
		if (idlePrefetch) clearTimeout(idlePrefetch);
		idlePrefetch = setTimeout(() => {
			idlePrefetch = null;
			const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
			if (conn?.saveData) return;
			for (const key of PROPERTY_KEYS) prefetchProperty(key, false);
			const all = viewFor(ALL_AREAS, 40);
			if (all) {
				const v = viewTiles(all);
				queuePrefetch([...v.top, ...v.under], false);
			}
		}, delay);
	}

	function openFeature(e: Event, info: FeatureInfo) {
		e.stopPropagation();
		tip = null;
		layersPanel?.close();
		onfeature(info);
	}
	function pickAsset(e: Event, key: string) {
		e.stopPropagation();
		layersPanel?.close();
		onasset(key);
	}
	function routeInfo(r: Route): FeatureInfo {
		return {
			title: `${r.from} → ${r.to}`,
			source: 'Route on public roads · U.S. Census TIGER',
			rows: [['Distance', `${r.miles} mi`], ...r.via.map(([road, mi], i): [string, string] => [`${i + 1}. ${road}`, `${mi} mi`])],
			note: {
				head: 'How sure is this?',
				text: 'Shortest drive on public roads, preferring highways, not confirmed with LeaCo. It ends where public roads meet the area; lease roads inside aren’t mapped. Ask the pumpers which way they actually drive.'
			}
		};
	}
	// ---------- static geometry (projected once)
	const proj = makeProjection();
	const P = projector(proj);

	/** A dot as a zero-length round-capped segment: with a non-scaling stroke it stays the same size on screen. */
	const dotD = (p: [number, number]) => `M${p[0].toFixed(3)},${p[1].toFixed(3)}h0`;

	// ---------- public records (~0.7 MB): fetched the first time one of their layers is on
	let records = $state.raw<PublicRecords | null>(null);
	let recordsState = $state<'idle' | 'loading' | 'ready' | 'failed'>('idle');
	const wantRecords = $derived(PUBLIC_LAYER_IDS.some((id) => on[id]));
	$effect(() => {
		if (!wantRecords || recordsState !== 'idle') return;
		recordsState = 'loading';
		fetch(publicRecordsUrl)
			.then((r) => {
				if (!r.ok) throw new Error(`HTTP ${r.status}`);
				return r.json() as Promise<PublicRecords>;
			})
			.then((json) => {
				records = json;
				recordsState = 'ready';
			})
			.catch(() => (recordsState = 'failed'));
	});

	type RecordPoint = { p: [number, number]; tip: [string, string]; info: () => FeatureInfo };
	const POINT_LAYERS = ['nmw', 'txw', 'txp'] as const;
	const recordGeom = $derived.by(() => {
		if (!records) return null;
		const nmw = records.nmw.map((w) => ({ p: P([w.x, w.y]), color: NM_WELL_COLORS[w.t] ?? NM_WELL_OTHER, tip: nmWellTip(w), info: () => nmWellInfo(w) }));
		const tx = (active: boolean) =>
			records!.txw.filter((w) => isTxActive(w) === active).map((w): RecordPoint => ({ p: P([w.x, w.y]), tip: txWellTip(w), info: () => txWellInfo(w) }));
		const txw = tx(true);
		const txp = tx(false);
		const nmByColor = new Map<string, string>();
		for (const w of nmw) nmByColor.set(w.color, (nmByColor.get(w.color) ?? '') + dotD(w.p));
		const pipe = (g: LonLat[][]) => g.map((l) => lineD(P, l)).join('');
		return {
			points: { nmw, txw, txp } satisfies Record<(typeof POINT_LAYERS)[number], RecordPoint[]>,
			nmwD: [...nmByColor].map(([color, d]) => ({ color, d })),
			txwD: txw.map((w) => dotD(w.p)).join(''),
			txpD: txp.map((w) => dotD(w.p)).join(''),
			// Transmission lines drawn last and wider, as on the reference map.
			pipes: records.pipes
				.filter(isInService)
				.sort((a, b) => Number(a.t.includes('Transmission')) - Number(b.t.includes('Transmission')))
				.map((p) => ({ p, d: pipe(p.g), color: pipeColor(p.c), s: p.t.includes('Transmission') ? LINE.pipeTransmission : LINE.pipe })),
			pipesab: records.pipes.filter((p) => !isInService(p)).map((p) => ({ p, d: pipe(p.g) })),
			eia: records.eia.map((p) => ({ p, d: pipe(p.g), color: pipeColor(p.c) })),
			surv: records.surveys.map((s) => ({ s, d: lineD(P, s.g, true) }))
		};
	});

	/** The public-record well nearest the pointer, within a few screen pixels, on a layer that's on. */
	function recordPointAt(e: MouseEvent): RecordPoint | null {
		if (!recordGeom || !svgEl) return null;
		const pointLayers = POINT_LAYERS.filter((id) => on[id]);
		if (!pointLayers.length) return null;
		const r = svgEl.getBoundingClientRect();
		const [x, y] = rotatePoint((e.clientX - r.left - t.x) / t.k, (e.clientY - r.top - t.y) / t.k, -rot.a, rot.px, rot.py);
		let best: RecordPoint | null = null;
		let bestD = (6 / t.k) ** 2;
		for (const id of pointLayers)
			for (const pt of recordGeom.points[id]) {
				const d = (pt.p[0] - x) ** 2 + (pt.p[1] - y) ** 2;
				if (d < bestD) (bestD = d), (best = pt);
			}
		return best;
	}
	/** Wells, injectors, the delivery point and route tags sit above the public-record dots and keep their own clicks. */
	const onTop = (e: Event) => (e.target as Element | null)?.closest?.('.top') != null;
	let overRecord = $state(false);
	function onCanvasMove(e: PointerEvent) {
		if (onTop(e)) return;
		const pt = recordPointAt(e);
		overRecord = pt !== null;
		if (pt) showTip(e, ...pt.tip);
		else if (!(e.target as Element).closest('.hit')) tip = null;
	}
	function onCanvasClickCapture(e: MouseEvent) {
		if (onTop(e)) return;
		const pt = recordPointAt(e);
		if (pt) openFeature(e, pt.info());
	}

	// ---------- LeaCo map-file layers (local only)
	/** Each land layer's line or area style (mapStyle.ts); point layers add a dot radius. */
	const LAND_STYLE: Record<LandLayerId, LineStyle & { r?: number }> = {
		supply: LINE.supply,
		oncor: LINE.oncor,
		road: LINE.road,
		power: LINE.power,
		flow: LINE.flow,
		oneok: LINE.oneok,
		pond: { color: POINT.pond.color, width: 1.4, fill: POINT.pond.fill, r: POINT.pond.r },
		fw: { color: POINT.fw.color, width: 1.4, r: POINT.fw.r },
		swd: { color: POINT.swd.color, width: 1.4, fill: POINT.swd.fill, r: POINT.swd.r }
	};
	const landGeom = $derived(
		Object.fromEntries(
			LAND_LAYER_IDS.map((id) => [
				id,
				(data.landFeatures[id] ?? []).map((f) => ({
					f,
					poly: polygonsD(P, f.polygons),
					lines: f.lines.map((l) => lineD(P, l)).join(''),
					dots: f.points.map((p) => dotD(P(p))).join('')
				}))
			])
		) as Record<LandLayerId, { f: LandFeature; poly: string; lines: string; dots: string }[]>
	);

	// ---------- land areas from LeaCo's map files (owned, surface use, leases, rights, access, planned, possible)
	const landAreaGeom = $derived(
		data.landAreas.map((a) => ({
			a,
			s: LAND_KIND[a.kind],
			poly: polygonsD(P, a.polygons),
			lines: a.lines.map((l) => lineD(P, l)).join(''),
			dots: a.points.map((p) => dotD(P(p))).join('')
		}))
	);
	/** Operated leases whose real outline is in the map files: the approximate hull around the wells steps aside. */
	const leaseDrawn = $derived(new Set(data.landAreas.flatMap((a) => (a.kind === 'lease' && a.property ? [a.property] : []))));
	const fileName = (path: string) => path.split('/').pop() ?? path;
	function areaInfo(a: LandArea): FeatureInfo {
		return {
			title: a.name,
			source: `${a.category} · LeaCo map files`,
			rows: [
				['What it is', LAND_KIND[a.kind].label],
				['Property', a.groupTitle],
				['Map file', fileName(a.file)],
				...(a.folder ? ([['Folder in the file', a.folder]] as [string, string][]) : [])
			],
			note: a.note ? { head: 'From the map file', text: a.note } : undefined
		};
	}

	// ---------- what the layers panel shows next to each layer
	const NOT_HERE = 'LeaCo map data, not loaded here';
	const unavailable = $derived.by(() => {
		const u: Partial<Record<AnyLayerId, string>> = {};
		for (const k of leaseDrawn) if (AREA_KEYS.includes(k as AreaKey)) u[areaLayer(k as AreaKey, 'area')] = 'Shown by the lease outline from LeaCo’s map files';
		if (!data.winklerBoundary.length) u.winkler = NOT_HERE;
		for (const id of LAND_LAYER_IDS) if (!data.landFeatures[id]?.length) u[id] = NOT_HERE;
		for (const id of PUBLIC_LAYER_IDS) {
			if (recordsState === 'loading' && layers[id]) u[id] = 'Loading…';
			else if (recordsState === 'failed') u[id] = 'Couldn’t load: reload the page to try again';
		}
		return u;
	});
	const layerCounts = $derived<Partial<Record<AnyLayerId, number>>>({
		...Object.fromEntries(landIds.map((id) => [id, data.landAreas.filter((a) => a.layer === id).length])),
		...Object.fromEntries(
			AREA_KEYS.flatMap((k) => [
				[areaLayer(k, 'wells'), data.assets.filter((a) => a.area === k && a.kind === 'well').length],
				[areaLayer(k, 'inj'), data.assets.filter((a) => a.area === k && a.kind === 'injector').length]
			])
		),
		routes: data.routes.length,
		swd: data.landFeatures.swd?.length,
		fw: data.landFeatures.fw?.length,
		nmw: records?.nmw.length,
		txw: recordGeom?.points.txw.length,
		txp: recordGeom?.points.txp.length,
		pipes: recordGeom?.pipes.length,
		pipesab: recordGeom?.pipesab.length,
		eia: records?.eia.length,
		surv: records?.surveys.length
	});

	const geom = $derived.by(() => {
		const hulls = AREA_KEYS.map((k) => {
			const ring = data.hulls[k];
			const top = ring.reduce((m, c) => (c[1] > m[1] ? c : m), ring[0]);
			const xs = ring.map((c) => c[0]);
			return { key: k, d: lineD(P, ring, true), label: P([(Math.min(...xs) + Math.max(...xs)) / 2, top[1]]) };
		});
		return {
			hulls,
			texas: polygonsD(P, data.texas),
			stateLine: data.stateLine.map((l) => lineD(P, l)),
			winkler: polygonsD(P, data.winklerBoundary),
			crawford: polygonsD(P, data.crawford),
			// Wells known only to Amplified have no location: they are listed on the page, not drawn here.
			assets: data.assets.flatMap((a) => (a.lon === null || a.lat === null ? [] : [{ a, p: P([a.lon, a.lat]) }])),
			dp: P(DELIVERY_POINT),
			routes: data.routes.map((r) => {
				const first = r.lines[0] ?? [];
				return { r, d: r.lines.map((l) => lineD(P, l)).join(''), tag: first.length ? P(first[Math.floor(first.length * 0.6)]) : null };
			}),
			gaps: data.roadGaps.map((g) => {
				const [a, b] = [g.line[0], g.line[g.line.length - 1]];
				return { g, d: lineD(P, g.line), tag: P([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]) };
			}),
			stateLabelsNS: [-103.31, -103.24, -103.17, -103.1].map((x, i) => ({ p: P([x, 32.0003]), dense: i >= 2 })),
			stateLabelsEW: [32.08, 32.18, 32.28, 32.4, 32.55, 32.69].map((y, i) => ({ p: P([-103.0645, y]), dense: [1, 3, 4].includes(i) }))
		};
	});

	// ---------- view state
	let host: HTMLDivElement | undefined = $state();
	let svgEl: SVGSVGElement | undefined = $state();
	let searchEl: HTMLInputElement | undefined = $state();
	let w = $state(0);
	let h = $state(0);
	let t = $state({ x: 0, y: 0, k: 1 });
	let rot = $state({ a: 0, px: 0, py: 0 });
	/** Scale at which "all areas" fits; symbol sizing and label density are relative to it. */
	let kFit = $state(1);
	let zoomer: ZoomBehavior<SVGSVGElement, unknown> | null = null;
	let rotTimer: Timer | null = null;

	const kRel = $derived(t.k / kFit);
	const symScale = $derived(Math.min(1.35, Math.max(0.6, 0.4 + Math.log2(kRel + 1) / 6)) / t.k);
	const dense = $derived(kRel >= 5);
	const symT = (p: [number, number]) => `translate(${p[0]},${p[1]}) rotate(${-rot.a}) scale(${symScale})`;

	const bar = $derived(
		w ? scaleBar(proj, [(w / 2 - t.x) / t.k, (h / 2 - t.y) / t.k], [(w / 2 + 100 - t.x) / t.k, (h / 2 - t.y) / t.k]) : { px: 0, label: '' }
	);

	/** The transform that fits a lon/lat box on screen with `pad` pixels to spare, at the current rotation. */
	function viewFor([[x0, y0], [x1, y1]]: [LonLat, LonLat], pad: number): View | null {
		if (!w || !h) return null;
		const a = P([x0, y1]);
		const b = P([x1, y0]);
		const r = (rot.a * Math.PI) / 180;
		const bw = b[0] - a[0];
		const bh = b[1] - a[1];
		const rw = Math.abs(bw * Math.cos(r)) + Math.abs(bh * Math.sin(r));
		const rh = Math.abs(bw * Math.sin(r)) + Math.abs(bh * Math.cos(r));
		const k = Math.min((w - 2 * pad) / Math.max(rw, 1e-6), (h - 2 * pad) / Math.max(rh, 1e-6));
		const c = rotatePoint((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, rot.a, rot.px, rot.py);
		return { x: w / 2 - k * c[0], y: h / 2 - k * c[1], k };
	}

	function fitBounds(bounds: [LonLat, LonLat], pad = 60, animate = true) {
		if (!svgEl || !zoomer) return;
		const v = viewFor(bounds, pad);
		if (!v) return;
		const target = zoomIdentity.translate(v.x, v.y).scale(v.k);
		const sel = select(svgEl);
		if (!animate) {
			sel.call(zoomer.transform, target);
			return;
		}
		if (BASEMAPS[basemap].url) {
			const dest = viewTiles(v);
			const held = basemapTiles.map((tl) => ({ z: tl.z, x: tl.tx, y: tl.ty }));
			flight = { held, dest: [...dest.under, ...dest.top] };
			// The destination's tiles go first; background prefetching waits until the flight is over.
			prefetchQueue = [];
			if (idlePrefetch) clearTimeout(idlePrefetch);
		}
		const id = ++flightId;
		sel.transition()
			.duration(650)
			.call(zoomer.transform, target)
			.on('end interrupt', () => {
				if (id !== flightId) return;
				flight = null;
				scheduleIdlePrefetch(1500);
			});
	}

	function propertyBounds(key: PropertyKey): [LonLat, LonLat] {
		const prop = PROPERTIES[key];
		return prop.bounds ?? boundsOf(data.hulls[key as AreaKey]);
	}

	export function showAll(animate = true) {
		fitBounds(ALL_AREAS, 40, animate);
	}
	export function focusProperty(key: PropertyKey) {
		fitBounds(propertyBounds(key));
	}
	export function focusAsset(key: string) {
		const a = data.assets.find((x) => x.key === key);
		if (a && a.lon !== null && a.lat !== null)
			fitBounds([
				[a.lon - 0.014, a.lat - 0.009],
				[a.lon + 0.014, a.lat + 0.009]
			]);
	}

	function zoomBy(f: number) {
		if (svgEl && zoomer) select(svgEl).transition().duration(250).call(zoomer.scaleBy, f);
	}
	function pan(dx: number, dy: number) {
		if (svgEl && zoomer) select(svgEl).transition().duration(300).call(zoomer.translateBy, (dx * w * 0.25) / t.k, (dy * h * 0.25) / t.k);
	}

	/** Rotate the map about the current screen centre (prototype behaviour). */
	function setRotation(deg: number, animate = true) {
		deg = ((deg % 360) + 360) % 360;
		const from = rot.a;
		let to = deg;
		if (to - from > 180) to -= 360;
		if (from - to > 180) to += 360;
		const step = (a: number) => {
			if (!svgEl || !zoomer) return;
			const cur = zoomTransform(svgEl);
			const c = cur.invert([w / 2, h / 2]);
			const x0 = rotatePoint(c[0], c[1], -rot.a, rot.px, rot.py);
			rot = { a, px: x0[0], py: x0[1] };
			select(svgEl).call(zoomer.transform, zoomIdentity.translate(w / 2 - cur.k * x0[0], h / 2 - cur.k * x0[1]).scale(cur.k));
		};
		rotTimer?.stop();
		rotTimer = null;
		if (!animate) return step(to);
		const i = interpolateNumber(from, to);
		rotTimer = timer((elapsed) => {
			const f = Math.min(1, elapsed / 250);
			step(i(easeCubicOut(f)));
			if (f >= 1) {
				rotTimer?.stop();
				rotTimer = null;
			}
		});
	}

	onMount(() => {
		try {
			if (!overview) {
				const saved = parseLayerState(localStorage.getItem(LAYERS_KEY));
				if (saved) layers = saved;
				holding = parseHoldingFilter(localStorage.getItem(HOLDING_KEY)) ?? 'all';
			}
			basemap = parseBasemap(localStorage.getItem(BASEMAP_KEY)) ?? DEFAULT_BASEMAP;
		} catch {
			/* storage unavailable: start from the Operations set */
		}
		layersReady = true;
		if (!svgEl) return;
		const svg = svgEl;
		// The wheel (and trackpad pinch) zooms the map wherever the pointer is over it. On
		// touch screens the map sits in a scrolling page, so it takes only two-finger
		// gestures there: a one-finger swipe scrolls the page and shows a hint.
		// Right-button drags are left alone: they rotate instead.
		zoomer = zoom<SVGSVGElement, unknown>()
			.scaleExtent([0.05, 5000])
			.filter((e: Event) => {
				// The overview only moves when a property is picked (programmatic transforms skip this filter).
				if (overview) return false;
				if (e.type === 'wheel') return true;
				if (e.type.startsWith('touch')) {
					const te = e as TouchEvent;
					if (te.touches.length >= 2) return true;
					if (e.type === 'touchstart') flashHint();
					return false;
				}
				const me = e as MouseEvent;
				return !me.ctrlKey && !me.button;
			})
			.on('zoom', (ev) => {
				t = { x: ev.transform.x, y: ev.transform.y, k: ev.transform.k };
			});
		select(svg).call(zoomer).on('dblclick.zoom', null);

		// Initial fit once the container has a size.
		const ro = new ResizeObserver(() => {
			const first = kFit === 1 && t.k === 1;
			w = host?.clientWidth ?? 0;
			h = host?.clientHeight ?? 0;
			if (first && w && h) {
				showAll(false);
				kFit = zoomTransform(svg).k;
				scheduleIdlePrefetch();
			} else if (overview && w && h) {
				// The overview can't be moved by hand, so it keeps its picture fitted to the frame.
				if (selectedProperty) fitBounds(propertyBounds(selectedProperty), 60, false);
				else showAll(false);
			}
		});
		if (host) ro.observe(host);
		if (overview)
			return () => {
				if (idlePrefetch) clearTimeout(idlePrefetch);
				prefetchQueue = [];
				ro.disconnect();
				select(svg).on('.zoom', null);
			};

		// Right-drag rotates about the screen centre.
		let drag: { a0: number; r0: number; id: number } | null = null;
		const ang = (e: PointerEvent) => {
			const r = svg.getBoundingClientRect();
			return (Math.atan2(e.clientY - r.top - h / 2, e.clientX - r.left - w / 2) * 180) / Math.PI;
		};
		const onContext = (e: Event) => e.preventDefault();
		const onDown = (e: PointerEvent) => {
			if (e.button !== 2) return;
			e.preventDefault();
			rotTimer?.stop();
			drag = { a0: ang(e), r0: rot.a, id: e.pointerId };
			svg.setPointerCapture(e.pointerId);
		};
		const onMove = (e: PointerEvent) => {
			if (drag && e.pointerId === drag.id) setRotation(drag.r0 + ang(e) - drag.a0, false);
		};
		const onUp = (e: PointerEvent) => {
			if (!drag || e.pointerId !== drag.id) return;
			drag = null;
			try {
				svg.releasePointerCapture(e.pointerId);
			} catch {
				/* already released */
			}
		};
		svg.addEventListener('contextmenu', onContext);
		svg.addEventListener('pointerdown', onDown);
		svg.addEventListener('pointermove', onMove);
		svg.addEventListener('pointerup', onUp);
		svg.addEventListener('pointercancel', onUp);
		return () => {
			ro.disconnect();
			rotTimer?.stop();
			select(svg).on('.zoom', null);
			svg.removeEventListener('contextmenu', onContext);
			svg.removeEventListener('pointerdown', onDown);
			svg.removeEventListener('pointermove', onMove);
			svg.removeEventListener('pointerup', onUp);
			svg.removeEventListener('pointercancel', onUp);
		};
	});

	// ---------- hover
	let tip = $state<{ x: number; y: number; title: string; sub: string } | null>(null);
	function showTip(e: PointerEvent, title: string, sub: string) {
		if (e.pointerType === 'touch' || !host) return;
		const r = host.getBoundingClientRect();
		tip = { x: e.clientX - r.left + 14, y: e.clientY - r.top + 14, title, sub };
	}

	const endDay = $derived(shortDay(data.dates[period.e]));
	function assetTip(a: OpsAsset): string {
		if (a.kind === 'well') return `${assetStyle(a, period).label} · ${endDay}`;
		if (period.s === period.e) return `${volumeText(a.days[period.e])} · ${pressureText(a.days[period.e])}`;
		const ip = injectorPeriod(a, period);
		return `${ip.volume === null ? 'No readings' : `${fmt(ip.volume)} bbl`} in period · took water ${ip.daysTaking} of ${dayCountOf(period)} days`;
	}

	// ---------- gesture hints
	let hint = $state(false);
	let hintTimer: ReturnType<typeof setTimeout> | undefined;
	function flashHint() {
		hint = true;
		clearTimeout(hintTimer);
		hintTimer = setTimeout(() => (hint = false), 1400);
	}

	// ---------- keyboard: map shortcuts work while the map has focus, so the arrow keys
	// still scroll the page everywhere else. "/" (search) and Esc work page-wide.
	function onWindowKey(e: KeyboardEvent) {
		if (overview) return;
		const target = e.target as HTMLElement;
		if (/INPUT|SELECT|TEXTAREA/.test(target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
		if (e.key === '/') {
			e.preventDefault();
			searchEl?.scrollIntoView({ block: 'nearest' });
			searchEl?.focus();
		} else if (e.key === 'Escape') onasset(null);
	}
	function onKey(e: KeyboardEvent) {
		const target = e.target as HTMLElement;
		if (/INPUT|SELECT|TEXTAREA/.test(target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
		const panKey: Record<string, [number, number]> = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [1, 0], ArrowRight: [-1, 0] };
		if (panKey[e.key]) {
			e.preventDefault();
			pan(...panKey[e.key]);
		} else if (e.key === '+' || e.key === '=') zoomBy(1.6);
		else if (e.key === '-' || e.key === '_') zoomBy(1 / 1.6);
		else if (e.key === '0') resetAll();
		else if (e.key === 'q' || e.key === 'Q') setRotation(rot.a - 15);
		else if (e.key === 'e' || e.key === 'E') setRotation(rot.a + 15);
		else if (e.key === 'n' || e.key === 'N') setRotation(0);
	}

	function resetAll() {
		onproperty(null);
		showAll();
	}

	// ---------- search and go-to
	let query = $state('');
	let searchMiss = $state(false);
	function runSearch() {
		const q = query
			.trim()
			.toLowerCase()
			.replace(/\bmlmu\b/, 'myers langlie mattix unit')
			.replace(/\beeu\b/, 'east eumont unit');
		if (!q) return;
		const byKey = data.assets.find((a) => a.key.toLowerCase() === query.trim().toLowerCase().replace(/\s+/g, '-'));
		const a = byKey ?? data.assets.find((x) => x.name.toLowerCase() === q) ?? data.assets.find((x) => x.name.toLowerCase().includes(q));
		searchMiss = !a;
		if (a) {
			focusAsset(a.key);
			onasset(a.key);
		}
	}
	function goTo(value: string) {
		if (value === 'all') resetAll();
		else onproperty(value as PropertyKey);
	}
</script>

<svelte:window onkeydown={onWindowKey} />

<!-- A line in a mapStyle.ts style: halo or road edge underneath, the line, then pylon ticks. -->
{#snippet styledLine(d: string, s: LineStyle, extra = '')}
	{#if s.halo}<path {d} fill="none" stroke={s.halo.color} stroke-width={s.halo.width} stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" pointer-events="none" />{/if}
	<path
		{d}
		class={extra}
		fill="none"
		stroke={s.color}
		stroke-width={s.width}
		stroke-dasharray={s.dash}
		stroke-opacity={s.opacity}
		stroke-linecap={s.cap ?? 'butt'}
		stroke-linejoin="round"
		vector-effect="non-scaling-stroke"
	/>
	{#if s.ticks}<path {d} fill="none" stroke={s.color} stroke-width={TICKS.width} stroke-dasharray={TICKS.dash} vector-effect="non-scaling-stroke" pointer-events="none" />{/if}
{/snippet}

<!-- One LeaCo map-file layer: each placemark's polygons, lines and points, with its own hover and details. -->
{#snippet landLayer(id: LandLayerId)}
	{@const s = LAND_STYLE[id]}
	{#each landGeom[id] as g, i (i)}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<g class="hit" onpointermove={(e) => showTip(e, ...landTip(id, g.f))} onpointerleave={() => (tip = null)} onclick={(e) => openFeature(e, landInfo(id, g.f))}>
			{#if g.poly}<path d={g.poly} fill={s.fill ?? 'none'} stroke={s.color} stroke-width={s.width} stroke-dasharray={s.dash} fill-rule="evenodd" vector-effect="non-scaling-stroke" />{/if}
			{#if g.lines}{@render styledLine(g.lines, s)}{/if}
			{#if g.dots}
				<path d={g.dots} fill="none" stroke="#fff" stroke-width={(s.r ?? 3) * 2 + 1.4} stroke-linecap="round" vector-effect="non-scaling-stroke" />
				<path d={g.dots} fill="none" stroke={s.color} stroke-width={(s.r ?? 3) * 2} stroke-linecap="round" vector-effect="non-scaling-stroke" />
			{/if}
		</g>
	{/each}
{/snippet}

<div class="map" bind:this={host}>
	<!-- role="application" + tabindex is the standard pattern for a keyboard-operable map: it takes focus and handles its own keys. -->
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
	<svg
		bind:this={svgEl}
		class="canvas"
		class:fixed={overview}
		role={overview ? 'img' : 'application'}
		tabindex={overview ? undefined : 0}
		onkeydown={overview ? undefined : onKey}
		aria-label={overview
			? 'Map of LeaCo’s properties. Pick a property above to zoom to it.'
			: 'Map of LeaCo wells, injectors and land. While the map has focus: arrow keys pan, plus and minus zoom, 0 shows all areas, Q and E rotate, N resets north. Scroll, or two fingers, zoom.'}
		class:pointing={overRecord}
		onclick={() => (overview ? onproperty(null) : onasset(null))}
		onclickcapture={onCanvasClickCapture}
		onpointermove={onCanvasMove}
	>
		<!-- Hatching for the Oncor corridor and planned land. Scaled by 1/zoom so the lines keep the same spacing on screen. -->
		<defs>
			<pattern id={MAP_PATTERNS.power} patternUnits="userSpaceOnUse" width="8" height="8" patternTransform="scale({1 / t.k}) rotate(45)">
				<rect width="8" height="8" fill="rgb(183 121 31 / 8%)" />
				<line x1="0" y1="0" x2="0" y2="8" stroke="#b7791f" stroke-width="2.2" stroke-opacity="0.5" />
			</pattern>
			<pattern id={MAP_PATTERNS.planned} patternUnits="userSpaceOnUse" width="9" height="9" patternTransform="scale({1 / t.k}) rotate(45)">
				<rect width="9" height="9" fill="rgb(255 255 255 / 45%)" />
				<line x1="0" y1="0" x2="0" y2="9" stroke="#1b2127" stroke-width="1.4" stroke-opacity="0.32" />
			</pattern>
		</defs>
		<g transform="translate({t.x},{t.y}) scale({t.k})">
			<g transform="rotate({rot.a},{rot.px},{rot.py})">
				<!-- Background map (USGS The National Map), washed back so LeaCo layers stay on top -->
				{#if basemapTiles.length}
					<g opacity={BASEMAPS[basemap].opacity} pointer-events="none" aria-hidden="true">
						{#each basemapTiles as tl (tl.key)}<image href={tl.href} x={tl.x} y={tl.y} width={tl.w} height={tl.h} preserveAspectRatio="none" />{/each}
					</g>
				{/if}

				<!-- Reference: Texas tint (U.S. Census TIGER). Only on the plain background: the data covers a
				     clipped box, which shows as an odd rectangle over a real background map. -->
				{#if on.state && basemap === 'none'}<path d={geom.texas} fill="rgb(150 120 60 / 7%)" fill-rule="evenodd" />{/if}

				<!-- Texas survey sections (Railroad Commission of Texas): the faintest line on the map -->
				{#if on.surv && recordGeom}
					{#each recordGeom.surv as { s, d }, i (i)}
						<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
						<path
							{d}
							class="hit"
							fill="transparent"
							stroke={LINE.survey.color}
							stroke-width={LINE.survey.width}
							stroke-dasharray={LINE.survey.dash}
							stroke-linecap={LINE.survey.cap}
							vector-effect="non-scaling-stroke"
							onpointermove={(e) => showTip(e, ...surveyTip(s))}
							onpointerleave={() => (tip = null)}
							onclick={(e) => openFeature(e, surveyInfo(s))}
						/>
					{/each}
				{/if}

				<!-- State line (U.S. Census TIGER) -->
				{#if on.state}
					{#each geom.stateLine as d, i (i)}{@render styledLine(d, LINE.state)}{/each}
				{/if}

				<!-- XRI supply area (XRI Water Services Agreement, Annex IV) -->
				{#if on.supply}{@render landLayer('supply')}{/if}

				<!-- LeaCo's land from its map files, by kind (landAreas.ts); under the property outlines -->
				{#each landAreaGeom as g, i (i)}
					{#if on[g.a.layer]}
						<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
						<g
							class="hit"
							onpointermove={(e) => showTip(e, g.a.name, `${g.a.category} · ${g.a.groupTitle} · LeaCo map files`)}
							onpointerleave={() => (tip = null)}
							onclick={(e) => openFeature(e, areaInfo(g.a))}
						>
							{#if g.poly}<path d={g.poly} fill={g.s.fill ?? 'none'} stroke={g.s.color} stroke-width={g.s.width} stroke-dasharray={g.s.dash} stroke-linecap={g.s.cap ?? 'butt'} stroke-linejoin="round" fill-rule="evenodd" vector-effect="non-scaling-stroke" />{/if}
							{#if g.lines}{@render styledLine(g.lines, { ...g.s, fill: undefined })}{/if}
							{#if g.dots}
								<path d={g.dots} fill="none" stroke="#fff" stroke-width={g.s.r * 2 + 1.4} stroke-linecap="round" vector-effect="non-scaling-stroke" />
								<path d={g.dots} fill="none" stroke={g.s.color} stroke-width={g.s.r * 2} stroke-linecap="round" vector-effect="non-scaling-stroke" />
							{/if}
						</g>
					{/if}
				{/each}

				<!-- Operated leases: convex hulls of well locations, approximate; skipped where the map files give the real lease outline -->
				{#each geom.hulls as hull (hull.key)}
					{#if on[areaLayer(hull.key, 'area')] && !leaseDrawn.has(hull.key)}
						{@const sel = selectedProperty === hull.key}
						<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
						<path
							d={hull.d}
							class="hit prop"
							fill={HOLDING.operated.fill}
							stroke={sel ? SELECTED.color : HOLDING.operated.color}
							stroke-width={sel ? SELECTED.width : HOLDING.operated.width}
							stroke-dasharray={HOLDING.operated.dash}
							stroke-linejoin="round"
							vector-effect="non-scaling-stroke"
							onpointermove={(e) => showTip(e, PROPERTIES[hull.key].name, 'Operating area (approximate outline around the wells, not a lease line)')}
							onpointerleave={() => (tip = null)}
							onclick={(e) => {
								e.stopPropagation();
								onproperty(hull.key);
							}}
						/>
					{/if}
				{/each}

				<!-- LeaCo land: Crawford under a surface use agreement (BLM outline), Winkler owned (LeaCo KMZ, deed) -->
				{#if on.crawford}
					<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
					<path
						d={geom.crawford}
						class="hit prop"
						fill={HOLDING.sua.fill}
						stroke={selectedProperty === 'crawford' ? SELECTED.color : HOLDING.sua.color}
						stroke-width={selectedProperty === 'crawford' ? SELECTED.width : HOLDING.sua.width}
						stroke-dasharray={HOLDING.sua.dash}
						fill-rule="evenodd"
						vector-effect="non-scaling-stroke"
						onpointermove={(e) => showTip(e, 'Crawford Ranch', '~2,400 ac · surface use agreement, others own the surface · BLM outline')}
						onpointerleave={() => (tip = null)}
						onclick={(e) => {
							e.stopPropagation();
							onproperty('crawford');
						}}
					/>
				{/if}
				{#if on.winkler}
					<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
					<path
						d={geom.winkler}
						class="hit prop"
						fill={HOLDING.owned.fill}
						stroke={selectedProperty === 'winkler' ? SELECTED.color : HOLDING.owned.color}
						stroke-width={selectedProperty === 'winkler' ? SELECTED.width : HOLDING.owned.width}
						fill-rule="evenodd"
						vector-effect="non-scaling-stroke"
						onpointermove={(e) => showTip(e, 'Winkler Ranch', `${data.winklerBoundaryLabel ?? 'LeaCo land'} · LeaCo KMZ`)}
						onpointerleave={() => (tip = null)}
						onclick={(e) => {
							e.stopPropagation();
							onproperty('winkler');
						}}
					/>
				{/if}

				<!-- Easements and Winkler planned lines (LeaCo map files) -->
				{#if on.oncor}{@render landLayer('oncor')}{/if}
				{#if on.road}{@render landLayer('road')}{/if}
				{#if on.power}{@render landLayer('power')}{/if}
				{#if on.flow}{@render landLayer('flow')}{/if}

				<!-- Pipelines: Texas RRC permit data; New Mexico majors from U.S. EIA (approximate).
				     Solid with a halo in service, dotted abandoned, a thin long dash where the route is approximate. -->
				{#if recordGeom}
					{#if on.pipesab}
						{#each recordGeom.pipesab as { p, d }, i (i)}
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
							<path
								{d}
								class="hit pipe"
								fill="none"
								stroke={LINE.pipeAbandoned.color}
								stroke-width={LINE.pipeAbandoned.width}
								stroke-dasharray={LINE.pipeAbandoned.dash}
								stroke-linecap={LINE.pipeAbandoned.cap}
								stroke-opacity={LINE.pipeAbandoned.opacity}
								vector-effect="non-scaling-stroke"
								onpointermove={(e) => showTip(e, ...txPipeTip(p))}
								onpointerleave={() => (tip = null)}
								onclick={(e) => openFeature(e, txPipeInfo(p))}
							/>
						{/each}
					{/if}
					{#if on.pipes}
						{#each recordGeom.pipes as { d, s }, i (i)}
							<path {d} fill="none" stroke={s.halo.color} stroke-width={s.halo.width} stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" pointer-events="none" />
						{/each}
						{#each recordGeom.pipes as { p, d, color, s }, i (i)}
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
							<path
								{d}
								class="hit pipe"
								fill="none"
								stroke={color}
								stroke-width={s.width}
								stroke-opacity={s.opacity}
								stroke-linecap="round"
								stroke-linejoin="round"
								vector-effect="non-scaling-stroke"
								onpointermove={(e) => showTip(e, ...txPipeTip(p))}
								onpointerleave={() => (tip = null)}
								onclick={(e) => openFeature(e, txPipeInfo(p))}
							/>
						{/each}
					{/if}
					{#if on.eia}
						{#each recordGeom.eia as { p, d, color }, i (i)}
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
							<path
								{d}
								class="hit pipe"
								fill="none"
								stroke={color}
								stroke-width={LINE.eia.width}
								stroke-dasharray={LINE.eia.dash}
								stroke-opacity={LINE.eia.opacity}
								stroke-linecap="round"
								stroke-linejoin="round"
								vector-effect="non-scaling-stroke"
								onpointermove={(e) => showTip(e, ...eiaTip(p))}
								onpointerleave={() => (tip = null)}
								onclick={(e) => openFeature(e, eiaInfo(p))}
							/>
						{/each}
					{/if}
				{/if}
				{#if on.oneok}{@render landLayer('oneok')}{/if}

				<!-- Routes between areas, and stretches with no mapped road -->
				{#if on.routes}
					{#each geom.routes as { r, d }, i (i)}
						<path {d} fill="none" stroke={LINE.route.halo.color} stroke-width={LINE.route.halo.width} stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
						<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
						<path
							{d}
							class="hit route"
							fill="none"
							stroke-linecap="round"
							stroke-linejoin="round"
							vector-effect="non-scaling-stroke"
							onpointermove={(e) =>
								showTip(e, `${r.from} → ${r.to}`, `${r.miles} mi · via ${r.via.filter((v) => v[1] >= 1).map((v) => v[0]).join(', ')} · not confirmed with LeaCo`)}
							onpointerleave={() => (tip = null)}
							onclick={(e) => openFeature(e, routeInfo(r))}
						/>
					{/each}
					{#each geom.gaps as { g, d }, i (i)}
						<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
						<path
							{d}
							class="hit"
							fill="none"
							stroke={LINE.gap.color}
							stroke-width={LINE.gap.width}
							stroke-dasharray={LINE.gap.dash}
							vector-effect="non-scaling-stroke"
							onpointermove={(e) => showTip(e, `${g.area}: no mapped road`, `${g.miles} mi from the nearest public road`)}
							onpointerleave={() => (tip = null)}
							onclick={(e) =>
								openFeature(e, {
									title: `${g.area}: unmapped access`,
									source: 'Gap between the property and public roads · U.S. Census TIGER',
									rows: [['Straight-line gap', `${g.miles} mi`]],
									note: {
										head: 'What this means',
										text: 'No public dataset shows a road across this stretch. Access is likely by a lease or ranch road, possibly the state-line road. Lease roads are not traced from imagery.'
									},
									question: 'How does LeaCo physically reach Winkler Ranch, and are there gates? (Open question Q1)'
								})}
						/>
					{/each}
				{/if}

				<!-- Winkler planned ponds, fresh water wells and SWD pads (LeaCo map files) -->
				{#if on.pond}{@render landLayer('pond')}{/if}
				{#if on.fw}{@render landLayer('fw')}{/if}
				{#if on.swd}{@render landLayer('swd')}{/if}

				<!-- Public-record wells: one path per layer (thousands of dots); hover and click find the nearest dot (recordPointAt). -->
				{#if recordGeom}
					<g pointer-events="none" stroke-linecap="round" fill="none">
						{#if on.txp}
							<path d={recordGeom.txpD} stroke="#a8a294" stroke-width="4.2" vector-effect="non-scaling-stroke" />
							<path d={recordGeom.txpD} stroke="#fff" stroke-width="2.4" vector-effect="non-scaling-stroke" />
						{/if}
						{#if on.txw}<path d={recordGeom.txwD} stroke="#5f5a52" stroke-width="4.4" vector-effect="non-scaling-stroke" />{/if}
						{#if on.nmw}
							{#each recordGeom.nmwD as { color, d } (color)}<path {d} stroke={color} stroke-width="4.4" vector-effect="non-scaling-stroke" />{/each}
						{/if}
					</g>
				{/if}

				<!-- State labels -->
				{#if on.state}
					{#each geom.stateLabelsNS as l, i (i)}
						{#if !l.dense || dense}
							<g transform={symT(l.p)} class="label">
								<text y="-11" text-anchor="middle" class="state">NEW MEXICO ▲</text>
								<text y="17" text-anchor="middle" class="state tx">TEXAS ▼</text>
							</g>
						{/if}
					{/each}
					{#each geom.stateLabelsEW as l, i (i)}
						{#if !l.dense || dense}
							<g transform={symT(l.p)} class="label">
								<text x="-10" text-anchor="end" dominant-baseline="middle" class="state">◀ NEW MEXICO</text>
								<text x="10" dominant-baseline="middle" class="state tx">TEXAS ▶</text>
							</g>
						{/if}
					{/each}
				{/if}

				<!-- XRI delivery point (XRI Water Services Agreement, Annex I) -->
				{#if on.dp}
					<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
					<g
						transform={symT(geom.dp)}
						class="hit top"
						onpointermove={(e) => showTip(e, 'XRI water delivery point', 'Third-party water enters here · XRI Water Services Agreement, Annex I')}
						onpointerleave={() => (tip = null)}
						onclick={(e) =>
							openFeature(e, {
								title: 'Rhodes Yates Delivery Point',
								source: 'XRI Water Services Agreement, Annex I',
								rows: [
									['Coordinates', '32.017132, -103.147715'],
									['Supply water fee', '$0.265/bbl, paid by XRI to LeaCo']
								],
								note: { head: 'What it is', text: 'Where XRI’s third-party water enters LeaCo’s system.' }
							})}
					>
						<circle r="7" fill="#fff" stroke="#dd6b20" stroke-width="2.5" />
						<circle r="2.6" fill="#dd6b20" />
						<text x="11" y="4" class="dp">XRI delivery point</text>
					</g>
				{/if}

				<!-- Wells, then injectors on top -->
				{#if geom.assets.some((x) => on[areaLayer(x.a.area, 'wells')])}
					{#each geom.assets.filter((x) => x.a.kind === 'well' && on[areaLayer(x.a.area, 'wells')]) as { a, p } (a.key)}
						{@const style = assetStyle(a, period)}
						<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
						<g transform={symT(p)} class="hit top" onpointermove={(e) => showTip(e, a.name, assetTip(a))} onpointerleave={() => (tip = null)} onclick={(e) => pickAsset(e, a.key)}>
							<circle r="12" fill="transparent" />
							<AssetGlyph kind="well" {style} selected={selectedAsset === a.key} />
						</g>
					{/each}
				{/if}
				{#if geom.assets.some((x) => on[areaLayer(x.a.area, 'inj')])}
					{#each geom.assets.filter((x) => x.a.kind === 'injector' && on[areaLayer(x.a.area, 'inj')]) as { a, p } (a.key)}
						{@const style = assetStyle(a, period)}
						<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
						<g transform={symT(p)} class="hit top" onpointermove={(e) => showTip(e, a.name, assetTip(a))} onpointerleave={() => (tip = null)} onclick={(e) => pickAsset(e, a.key)}>
							<circle r="12" fill="transparent" />
							<AssetGlyph kind="injector" {style} selected={selectedAsset === a.key} />
						</g>
					{/each}
				{/if}

				<!-- Route mileage tags (above symbols so they stay readable) -->
				{#if on.routes}
					{#each geom.routes as { r, tag }, i (i)}
						{#if tag}
							{@const text = `${r.miles} mi`}
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
							<g transform={symT(tag)} class="hit top" onclick={(e) => openFeature(e, routeInfo(r))}>
								<rect x={-(text.length * 7 + 12) / 2} y="-10" width={text.length * 7 + 12} height="20" rx="10" fill={LINE.route.color} stroke="#fff" stroke-width="1.5" />
								<text y="4.5" text-anchor="middle" class="tag">{text}</text>
							</g>
						{/if}
					{/each}
					{#if dense}
						{#each geom.gaps as { g, tag }, i (i)}
							{@const text = `${g.miles} mi unmapped`}
							<g transform={symT(tag)} class="label">
								<rect x={-(text.length * 6.4 + 12) / 2} y="-10" width={text.length * 6.4 + 12} height="20" rx="10" fill="#fff" stroke={LINE.gap.color} stroke-width="1.5" />
								<text y="4.5" text-anchor="middle" class="tag gap">{text}</text>
							</g>
						{/each}
					{/if}
				{/if}

				<!-- Area and ranch labels -->
				{#each geom.hulls as hull (hull.key)}
					{#if on[areaLayer(hull.key, 'area')] || on[areaLayer(hull.key, 'wells')] || on[areaLayer(hull.key, 'inj')]}
						<g transform={symT(hull.label)} class="label"><text y="-8" text-anchor="middle" class="area">{PROPERTIES[hull.key].name}</text></g>
					{/if}
				{/each}
				{#if on.winkler}<g transform={symT(P([-103.205, 31.9935]))} class="label"><text text-anchor="middle" class="area">Winkler Ranch</text></g>{/if}
				{#if on.crawford}<g transform={symT(P([-103.2785, 32.2615]))} class="label"><text y="4" text-anchor="middle" class="area">Crawford Ranch</text></g>{/if}
			</g>
		</g>
	</svg>

	{#if !overview}
	<!-- Search and go-to -->
	<div class="topbar">
		<!-- method="dialog": an Enter pressed before the page has loaded its scripts does nothing,
		     instead of a plain GET submit that reloads the page. -->
		<form
			class="search"
			role="search"
			method="dialog"
			onsubmit={(e) => {
				e.preventDefault();
				runSearch();
			}}
		>
			<label for="ops-search" class="ops-sr">Find a well or injector</label>
			<input
				id="ops-search"
				bind:this={searchEl}
				bind:value={query}
				list="ops-asset-names"
				placeholder="Find a well (e.g. MLMU 141)  /"
				autocomplete="off"
				onchange={runSearch}
				aria-invalid={searchMiss}
				aria-describedby={searchMiss ? 'ops-search-miss' : undefined}
			/>
			<datalist id="ops-asset-names">
				{#each data.assets as a (a.key)}<option value={a.name}></option>{/each}
			</datalist>
			{#if searchMiss}<span id="ops-search-miss" class="miss" role="status">No match</span>{/if}
		</form>
		<label class="goto">
			<span>Go to</span>
			<select value={selectedProperty ?? 'all'} onchange={(e) => goTo(e.currentTarget.value)}>
				<option value="all">All areas</option>
				{#each PROPERTY_KEYS as k (k)}<option value={k}>{PROPERTIES[k].name}</option>{/each}
			</select>
		</label>
	</div>

	<LayersPanel
		bind:this={layersPanel}
		bind:layers
		bind:holding
		{groups}
		{landIds}
		startOpen={layersOpen}
		{unavailable}
		counts={layerCounts}
		{selectedProperty}
		{prospects}
		ongoto={(k) => onproperty(k)}
		ongotobounds={(b) => fitBounds(b, 180)}
	/>

	<!-- View controls -->
	<div class="controls" aria-label="Map view controls" role="group">
		<button type="button" onclick={() => zoomBy(1.6)} aria-label="Zoom in" title="Zoom in (+)">+</button>
		<button type="button" onclick={() => zoomBy(1 / 1.6)} aria-label="Zoom out" title="Zoom out (−)">−</button>
		<button type="button" onclick={resetAll} aria-label="Show all areas" title="Show all areas (0)">
			<svg width="15" height="15" viewBox="0 0 14 14" aria-hidden="true"><path d="M1 5 V1 H5 M9 1 H13 V5 M13 9 V13 H9 M5 13 H1 V9" fill="none" stroke="currentColor" stroke-width="1.7" /></svg>
		</button>
		<button type="button" onclick={() => setRotation(0)} aria-label="Reset rotation to north-up" title="North up (N). Right-drag or Q/E to rotate.">
			<svg width="16" height="26" viewBox="0 0 18 30" aria-hidden="true" style:transform="rotate({rot.a}deg)">
				<path d="M9 2 L15 20 L9 16 L3 20 Z" fill="currentColor" />
				<text x="9" y="29" font-size="9" text-anchor="middle" font-weight="700" fill="currentColor">N</text>
			</svg>
		</button>
	</div>

	{/if}

	{#if BASEMAPS[basemap].credit}<p class="credit">{BASEMAPS[basemap].credit}</p>{/if}

	<div class="scale" aria-hidden="true">
		<span>{bar.label}</span>
		<i style:width="{bar.px}px"></i>
	</div>

	{#if hint}
		<div class="hint" role="status">Use two fingers to move the map</div>
	{/if}

	{#if tip}
		<div class="tip" style:left="{tip.x}px" style:top="{tip.y}px" role="tooltip">
			<b>{tip.title}</b>
			<span>{tip.sub}</span>
		</div>
	{/if}
</div>

<style>
	.map {
		position: relative;
		width: 100%;
		height: 100%;
		overflow: hidden;
		background: var(--ops-bg);
		/* One finger scrolls the page; two fingers move the map (see the zoom filter). */
		touch-action: pan-y;
	}

	.canvas {
		display: block;
		width: 100%;
		height: 100%;
		cursor: grab;
		user-select: none;
	}

	.canvas:active {
		cursor: grabbing;
	}

	.canvas.fixed,
	.canvas.fixed:active {
		cursor: default;
		touch-action: auto;
	}

	/* The overview: wells, injectors and land are shown but can't be picked; only a property's outline (zoom to it) responds. */
	.canvas.fixed .hit:not(.prop) {
		pointer-events: none;
	}

	.hit,
	.canvas.pointing {
		cursor: pointer;
	}

	.pipe:hover {
		stroke-opacity: 1;
		stroke-width: 4px;
	}

	.label {
		pointer-events: none;
	}

	text {
		font-family: var(--ops-font);
		paint-order: stroke;
		stroke: var(--ops-bg);
		stroke-width: 4px;
		stroke-linejoin: round;
	}

	.area {
		font-size: 13px;
		font-weight: 700;
		fill: var(--ops-ink);
	}

	.state {
		font-size: 10.5px;
		font-weight: 700;
		letter-spacing: 0.12em;
		fill: #3b3f45;
	}

	.state.tx {
		fill: #7a6232;
	}

	.dp {
		font-size: 11.5px;
		font-weight: 600;
		fill: #9c4211;
		stroke: #fff;
		stroke-width: 3px;
	}

	.topbar {
		position: absolute;
		top: 12px;
		left: 12px;
		right: 12px;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		pointer-events: none;
	}

	.topbar > * {
		pointer-events: auto;
	}

	.search {
		position: relative;
		flex: 0 1 300px;
	}

	.search input,
	.goto {
		width: 100%;
		min-height: 40px;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: 10px;
		box-shadow: var(--ops-shadow);
	}

	.search input {
		padding: 0 12px;
	}

	.search input[aria-invalid='true'] {
		border-color: var(--ops-danger);
	}

	.miss {
		position: absolute;
		right: 10px;
		top: 11px;
		font-size: 12px;
		color: var(--ops-danger);
	}

	.goto {
		width: auto;
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 0 4px 0 12px;
		font-size: 13px;
		font-weight: 600;
		color: var(--ops-muted);
	}

	.goto select {
		border: 0;
		background-color: transparent;
		padding-left: 0;
		font-weight: 600;
		color: var(--ops-ink);
		min-height: 36px;
	}

	.route {
		stroke: #5b3cc4;
		stroke-width: 3.6px;
	}

	.route:hover {
		stroke: #3b1f9e;
		stroke-width: 5.5px;
	}

	.tag {
		font-size: 12px;
		font-weight: 700;
		fill: #fff;
		stroke: none;
	}

	.tag.gap {
		font-size: 11.5px;
		fill: #c53030;
	}

	.controls {
		position: absolute;
		right: 12px;
		bottom: 28px;
		display: grid;
		gap: 6px;
	}

	.controls button {
		width: 44px;
		height: 44px;
		display: grid;
		place-items: center;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: 10px;
		box-shadow: var(--ops-shadow);
		font-size: 20px;
		font-weight: 600;
		color: var(--ops-ink);
	}

	.controls button:hover {
		color: var(--ops-accent);
	}

	.credit {
		position: absolute;
		left: 12px;
		bottom: 50px;
		font-size: 10.5px;
		color: var(--ops-muted);
		background: rgb(255 255 255 / 80%);
		padding: 2px 6px;
		border-radius: 5px;
		pointer-events: none;
	}

	.scale {
		position: absolute;
		left: 12px;
		bottom: 14px;
		display: grid;
		gap: 2px;
		font-size: 11px;
		font-weight: 600;
		color: var(--ops-ink);
		background: rgb(255 255 255 / 80%);
		padding: 3px 6px;
		border-radius: 6px;
	}

	.scale i {
		display: block;
		height: 5px;
		border: 2px solid var(--ops-ink);
		border-top: 0;
	}

	.hint {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		background: rgb(27 33 39 / 35%);
		color: #fff;
		font-size: 16px;
		font-weight: 600;
		pointer-events: none;
		z-index: 6;
		text-align: center;
		padding: 16px;
	}

	.canvas:focus-visible {
		outline: 3px solid var(--ops-accent);
		outline-offset: -3px;
	}

	.tip {
		position: absolute;
		pointer-events: none;
		background: var(--ops-ink);
		color: #fff;
		font-size: 12px;
		line-height: 1.35;
		padding: 6px 9px;
		border-radius: 7px;
		max-width: 300px;
		display: grid;
		z-index: 5;
	}

	.tip span {
		color: #c9ced3;
	}

	@media (max-width: 639px) {
		.topbar {
			right: 120px;
		}
	}
</style>
