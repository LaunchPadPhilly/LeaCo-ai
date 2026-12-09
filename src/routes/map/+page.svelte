<script lang="ts">
	import '$lib/components/ops/ops.css';
	import { appConfig } from '$lib/appConfig';
	import MapScreen from '$lib/components/ops/MapScreen.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>Map · {appConfig.displayName}</title>
</svelte:head>

{#if data.dashboard.state === 'ok' && data.dashboard.ops}
	<MapScreen ops={data.dashboard.ops} live={data.dashboard.live} landVersion={data.dashboard.landVersion} setAside={data.setAside} />
{:else}
	<div class="ops empty">
		<div class="card">
			<p class="ops-eyebrow">LeaCo Operations</p>
			<h1>No map data yet</h1>
			<p>{data.dashboard.reason ?? 'No LeaCo data is available in this environment yet.'} Nothing is shown rather than something wrong.</p>
		</div>
	</div>
{/if}

<style>
	.empty {
		display: grid;
		place-items: start center;
		padding: 48px 16px;
		min-height: auto;
	}

	.card {
		max-width: 480px;
		display: grid;
		gap: 10px;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: 12px;
		padding: 20px;
	}

	h1 {
		font-size: 20px;
		font-weight: 700;
	}
</style>
