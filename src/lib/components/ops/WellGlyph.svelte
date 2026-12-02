<script lang="ts">
	import { STATE, type WellState } from '$lib/leaco/wells/list';
	import AssetGlyph from './map/AssetGlyph.svelte';

	/**
	 * One asset's status symbol, drawn inside an SVG and centred on (0,0) at about 20 units
	 * across: the map's shapes (● well, ▲ injector) and marks (DESIGN.md → Status), plus a grey
	 * circle with "?" for a device that has gone offline.
	 */
	let { kind, state }: { kind: 'well' | 'injector'; state: WellState } = $props();
</script>

{#if state === 'off'}
	<circle r="10" fill={STATE.off.style.color} />
	<text y="4.5" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">?</text>
{:else}
	<g transform="scale({kind === 'well' ? 2 : 1.55})"><AssetGlyph {kind} style={STATE[state].style} /></g>
{/if}
