<script lang="ts">
	import type { WellState } from '$lib/leaco/wells/list';
	import WellGlyph from './WellGlyph.svelte';

	/** A status symbol at list size (its own small SVG). Decorative: the word sits beside it. */
	let { kind, state, size = 22 }: { kind: 'well' | 'injector'; state: WellState; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="-12 -12 24 24" aria-hidden="true" class="sym"><WellGlyph {kind} {state} /></svg>

<style>
	.sym {
		flex-shrink: 0;
		overflow: visible;
	}
</style>
