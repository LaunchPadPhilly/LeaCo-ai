<script lang="ts">
	import { geoMercator } from 'd3';
	import { BASEMAPS, tileBounds, tilesFor, zoomFor } from '$lib/leaco/ops/basemap';
	import type { MapPreview, PreviewShape } from '$lib/leaco/ops/landDiff';
	import type { LonLat } from '$lib/leaco/ops/types';
	import { lineD, polygonsD, projector } from './geo';

	/**
	 * Admin → Map preview: the land a change to the map's files adds, replaces or removes, over
	 * the same USGS topo background as the map, zoomed to the change. Land that stays is drawn
	 * faintly for context. Static: no pan or zoom, it only has to show what changes.
	 */
	let { preview }: { preview: MapPreview } = $props();

	const W = 640;
	const H = 420;
	const PAD = 28;

	const proj = $derived.by(() => {
		const b = preview.bounds;
		const p = geoMercator();
		if (!b) return p;
		// A degenerate box (one pin) still needs some extent to fit.
		const [[w, s], [e, n]] = b;
		const dx = Math.max(e - w, 0.004);
		const dy = Math.max(n - s, 0.004);
		const cx = (w + e) / 2;
		const cy = (s + n) / 2;
		return p.fitExtent(
			[
				[PAD, PAD],
				[W - PAD, H - PAD]
			],
			{
				type: 'LineString',
				coordinates: [
					[cx - dx / 2, cy - dy / 2],
					[cx + dx / 2, cy + dy / 2]
				]
			}
		);
	});
	const P = $derived(projector(proj));

	const topo = BASEMAPS.topo;
	const tiles = $derived.by(() => {
		if (!topo.url || !preview.bounds) return [];
		const nw = proj.invert!([0, 0]) as LonLat;
		const se = proj.invert!([W, H]) as LonLat;
		const box: [LonLat, LonLat] = [
			[nw[0], se[1]],
			[se[0], nw[1]]
		];
		let z = Math.min(topo.maxZoom, Math.max(3, zoomFor(proj.scale())));
		let list = tilesFor(box, z, 40);
		while (!list && z > 3) list = tilesFor(box, --z, 40);
		return (list ?? []).map((t) => {
			const { nw: a, se: b } = tileBounds(t.z, t.x, t.y);
			const [x, y] = P(a);
			const [x2, y2] = P(b);
			return { key: `${t.z}/${t.x}/${t.y}`, href: topo.url!(t.z, t.x, t.y), x, y, w: x2 - x + 0.5, h: y2 - y + 0.5 };
		});
	});

	const shapeD = (s: PreviewShape) => polygonsD(P, s.polygons) + s.lines.map((l) => lineD(P, l)).join('');
	const pins = (s: PreviewShape) => s.points.map((p) => P(p));
	const title = (s: PreviewShape) => `${s.name} · ${s.category}, ${s.groupTitle} · ${s.file.split('/').pop()}`;
</script>

{#snippet draw(list: PreviewShape[], cls: string)}
	{#each list as s, i (`${cls}-${i}`)}
		<g class={cls}>
			<title>{title(s)}</title>
			{#if s.polygons.length || s.lines.length}<path d={shapeD(s)} fill-rule="evenodd" vector-effect="non-scaling-stroke" />{/if}
			{#each pins(s) as [x, y], j (j)}<circle cx={x} cy={y} r="4.5" />{/each}
		</g>
	{/each}
{/snippet}

<figure class="lpm">
	{#if preview.bounds}
		<svg viewBox="0 0 {W} {H}" role="img" aria-label="Map of what this change does: {preview.summary.join('; ') || 'no change'}">
			<rect width={W} height={H} class="bg" />
			<g opacity={topo.opacity} aria-hidden="true">
				{#each tiles as t (t.key)}<image href={t.href} x={t.x} y={t.y} width={t.w} height={t.h} preserveAspectRatio="none" />{/each}
			</g>
			{@render draw(preview.context, 'context')}
			{@render draw(preview.own, 'own')}
			{@render draw(preview.removed, 'removed')}
			{@render draw(
				preview.replaced.map((r) => r.before),
				'old'
			)}
			{@render draw(
				preview.replaced.map((r) => r.after),
				'new'
			)}
			{@render draw(preview.added, 'added')}
		</svg>
		<figcaption>
			{#if preview.added.length}<span><i class="sw added"></i>Added</span>{/if}
			{#if preview.replaced.length}<span><i class="sw old"></i>Outline now</span><span><i class="sw new"></i>Outline after</span>{/if}
			{#if preview.removed.length}<span><i class="sw removed"></i>Removed</span>{/if}
			{#if preview.own.length}<span><i class="sw own"></i>In this file (already drawn from another)</span>{/if}
			{#if preview.context.length}<span><i class="sw context"></i>Land that stays</span>{/if}
			<span class="credit">{topo.credit}</span>
		</figcaption>
	{:else}
		<p class="none">This file has no shapes the map can place.</p>
	{/if}
</figure>

<style>
	.lpm {
		margin: 0;
		display: grid;
		gap: 6px;
	}

	svg {
		display: block;
		width: 100%;
		height: auto;
		border: 1px solid var(--ops-line);
		border-radius: 10px;
		background: var(--ops-sunken);
	}

	.bg {
		fill: var(--ops-sunken);
	}

	g path {
		stroke-linejoin: round;
	}

	.context path {
		fill: rgb(73 80 87 / 8%);
		stroke: #6b7280;
		stroke-width: 1;
		stroke-opacity: 0.7;
	}

	.context circle {
		fill: #6b7280;
		opacity: 0.6;
	}

	.own path {
		fill: rgb(11 106 135 / 10%);
		stroke: var(--ops-accent);
		stroke-width: 1.6;
		stroke-dasharray: 2 3;
	}

	.own circle {
		fill: var(--ops-accent);
	}

	.added path,
	.new path {
		fill: rgb(31 122 69 / 22%);
		stroke: var(--ops-good);
		stroke-width: 2.4;
	}

	.added circle,
	.new circle {
		fill: var(--ops-good);
		stroke: #fff;
		stroke-width: 1.5;
	}

	.new path {
		fill: rgb(11 106 135 / 16%);
		stroke: var(--ops-accent);
	}

	.new circle {
		fill: var(--ops-accent);
	}

	.old path,
	.removed path {
		fill: none;
		stroke-width: 2.2;
		stroke-dasharray: 6 4;
	}

	.old path {
		stroke: #4b5563;
	}

	.removed path {
		fill: rgb(180 35 24 / 10%);
		stroke: var(--ops-danger);
	}

	.old circle {
		fill: #4b5563;
	}

	.removed circle {
		fill: var(--ops-danger);
	}

	figcaption {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 14px;
		font-size: 12.5px;
		color: var(--ops-ink-2);
	}

	figcaption span {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.credit {
		margin-left: auto;
		color: var(--ops-muted);
	}

	.sw {
		width: 18px;
		height: 10px;
		border-radius: 2px;
		border: 2px solid;
	}

	.sw.added {
		border-color: var(--ops-good);
		background: rgb(31 122 69 / 22%);
	}

	.sw.new {
		border-color: var(--ops-accent);
		background: rgb(11 106 135 / 16%);
	}

	.sw.old {
		border: 2px dashed #4b5563;
	}

	.sw.removed {
		border: 2px dashed var(--ops-danger);
		background: rgb(180 35 24 / 10%);
	}

	.sw.own {
		border: 2px dotted var(--ops-accent);
	}

	.sw.context {
		border: 1px solid #6b7280;
		background: rgb(73 80 87 / 8%);
	}

	.none {
		padding: 16px;
		border: 1px dashed var(--ops-line);
		border-radius: 10px;
		color: var(--ops-muted);
		font-size: 14px;
	}
</style>
