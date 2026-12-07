<script lang="ts">
	import { appConfig } from '$lib/appConfig';

	let { data } = $props();
</script>

<svelte:head>
	<title>Xcel Energy connection — {appConfig.displayName}</title>
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<section class="card box" aria-labelledby="gb-title">
	<h1 id="gb-title">Xcel Energy connection</h1>
	{#if data.outcome === 'received'}
		<div class="alert alert--info" role="status">Xcel Energy approved the connection.</div>
		<p class="muted">LeaCo AI will start reading usage data once the connection is finished on our side. You can close this page.</p>
	{:else if data.outcome === 'refused'}
		<div class="alert alert--error" role="alert">Xcel Energy did not approve the connection ({data.error}).</div>
		<p class="muted">Nothing was shared. Start again from Xcel Energy if this was a mistake.</p>
	{:else}
		<p class="muted">This page is where Xcel Energy returns you after you approve sharing your usage data with LeaCo AI.</p>
	{/if}
</section>

<style>
	.box {
		max-width: 36rem;
		margin: 3rem auto;
	}
</style>
