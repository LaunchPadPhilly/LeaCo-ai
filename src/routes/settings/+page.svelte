<script lang="ts">
	import { page } from '$app/state';
	import { fly, fade } from 'svelte/transition';
	import TabBar from '$lib/components/ui/TabBar.svelte';
	import { pressable } from '$lib/actions/pressable.svelte';
	import { reducedMotion, screenEnter, screenExit } from '$lib/motion';
	import { appConfig, storageKeyPrefix } from '$lib/appConfig';
	import { BASEMAP_STORAGE_SUFFIX, DEFAULT_BASEMAP, parseBasemap, type BasemapId } from '$lib/leaco/ops/basemap';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Theme = 'system' | 'light' | 'dark' | 'slate';
	const THEME_KEY = `${storageKeyPrefix}theme`;
	const THEME_OPTIONS = [
		{ key: 'system', label: 'System' },
		{ key: 'light', label: 'Light' },
		{ key: 'dark', label: 'Dark' },
		{ key: 'slate', label: 'Slate' }
	] as const;

	type Density = 'comfortable' | 'compact';
	const DENSITY_KEY = `${storageKeyPrefix}density`;
	const DENSITY_OPTIONS = [
		{ key: 'comfortable', label: 'Comfortable' },
		{ key: 'compact', label: 'Compact' }
	] as const;

	type MotionPref = 'system' | 'reduced' | 'full';
	const MOTION_OPTIONS = [
		{ key: 'system', label: 'System' },
		{ key: 'reduced', label: 'Reduced' },
		{ key: 'full', label: 'Full' }
	] as const;

	// Background map for the LeaCo map: Topo unless changed here (DESIGN.md; owner decision
	// 2026-11-25). The map reads the same key.
	const BASEMAP_KEY = `${storageKeyPrefix}${BASEMAP_STORAGE_SUFFIX}`;
	const BASEMAP_OPTIONS = [
		{ key: 'topo', label: 'Topo' },
		{ key: 'aerial', label: 'Aerial photo' },
		{ key: 'none', label: 'None' }
	] as const;
	let basemap = $state<BasemapId>(DEFAULT_BASEMAP);

	$effect(() => {
		try {
			basemap = parseBasemap(localStorage.getItem(BASEMAP_KEY)) ?? DEFAULT_BASEMAP;
		} catch {
			// stay on Topo
		}
	});

	function setBasemap(next: string) {
		basemap = parseBasemap(next) ?? DEFAULT_BASEMAP;
		try {
			if (basemap === DEFAULT_BASEMAP) localStorage.removeItem(BASEMAP_KEY);
			else localStorage.setItem(BASEMAP_KEY, basemap);
		} catch {
			// localStorage unavailable — the choice just won't persist across reloads.
		}
	}

	// Read saved preferences (if any) so the pickers reflect what app.html already
	// applied before first paint — fall back to the neutral default when nothing's saved.
	let theme = $state<Theme>('system');
	let density = $state<Density>('comfortable');
	let motionPref = $state<MotionPref>('system');

	$effect(() => {
		try {
			const savedTheme = localStorage.getItem(THEME_KEY);
			if (savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'slate') theme = savedTheme;
		} catch {
			// localStorage unavailable (private browsing, etc.) — stay on "system".
		}

		try {
			if (localStorage.getItem(DENSITY_KEY) === 'compact') density = 'compact';
		} catch {
			// stay comfortable
		}

		const override = reducedMotion.override;
		motionPref = override === 'on' ? 'reduced' : override === 'off' ? 'full' : 'system';
	});

	function setTheme(next: string) {
		theme = next as Theme;
		try {
			if (next === 'system') {
				localStorage.removeItem(THEME_KEY);
				delete document.documentElement.dataset.theme;
			} else {
				localStorage.setItem(THEME_KEY, next);
				document.documentElement.dataset.theme = next;
			}
		} catch {
			// localStorage unavailable — the choice just won't persist across reloads.
		}
	}

	function setDensity(next: string) {
		density = next as Density;
		try {
			if (next === 'comfortable') {
				localStorage.removeItem(DENSITY_KEY);
				delete document.documentElement.dataset.density;
			} else {
				localStorage.setItem(DENSITY_KEY, next);
				document.documentElement.dataset.density = next;
			}
		} catch {
			// localStorage unavailable — the choice just won't persist across reloads.
		}
	}

	function setMotion(next: string) {
		motionPref = next as MotionPref;
		reducedMotion.set(next === 'reduced' ? 'on' : next === 'full' ? 'off' : null);
	}

	const user = $derived(page.data.user);
	const initials = $derived(
		(user?.displayName ?? user?.email ?? '?')
			.split(/[^\p{L}]+/u)
			.filter(Boolean)
			.slice(0, 2)
			.map((w: string) => w[0]!.toUpperCase())
			.join('')
	);

	// Direction A: a section menu beside the cards (Settings artboard).
	const SECTIONS = [
		{ id: 'profile', label: 'Profile and access' },
		{ id: 'map', label: 'Map' },
		{ id: 'appearance', label: 'Appearance' },
		{ id: 'notifications', label: 'Notifications' },
		{ id: 'session', label: 'Session' }
	] as const;
	let current = $state<string>('profile');
</script>

<svelte:head>
	<title>Settings — {appConfig.displayName}</title>
</svelte:head>

<div class="settings" in:fly={screenEnter} out:fade={screenExit}>
	<nav class="side" aria-label="Settings sections">
		<h1>Settings</h1>
		{#each SECTIONS as s (s.id)}
			<a href="#{s.id}" aria-current={current === s.id ? 'true' : undefined} onclick={() => (current = s.id)}>{s.label}</a>
		{/each}
	</nav>

	<div class="main">
		<section class="card" id="profile" aria-labelledby="profile-name">
			<div class="profile">
				<span class="avatar" aria-hidden="true">{initials}</span>
				<div class="who">
					<h2 id="profile-name">{user?.displayName ?? user?.email}</h2>
					<p class="muted">{user?.email}</p>
				</div>
				{#each user?.groups ?? [] as g (g)}<span class="chip">{g}</span>{/each}
			</div>
			<p class="muted">Your name and email come from your Google Workspace account and can’t be changed here.</p>
		</section>

		<div class="pair">
			<section class="card" aria-labelledby="access-title">
				<h2 id="access-title">What you can see in AI clients</h2>
				{#if data.scopes.length > 0}
					<ul class="chips">
						{#each data.scopes as scope (scope)}<li class="scope">{scope}</li>{/each}
					</ul>
					<p class="muted">These decide which LeaCo data Claude can read for you. An admin grants them.</p>
				{:else}
					<p class="muted">
						You don’t have any data scopes yet. An admin needs to grant you one before you can read LeaCo data through a
						connected AI client.
					</p>
				{/if}
			</section>
			<section class="card" aria-labelledby="clients-title">
				<h2 id="clients-title">Connected AI clients</h2>
				{#if data.connectedClients.length > 0}
					{#each data.connectedClients as client (client.clientId)}
						<p class="client"><b>{client.clientName}</b></p>
					{/each}
					<p class="muted">{data.activeTokenCount} active {data.activeTokenCount === 1 ? 'token' : 'tokens'}.</p>
				{:else}
					<p class="muted">No AI clients are connected yet. To connect, add this server as a custom connector in Claude.</p>
				{/if}
			</section>
		</div>

		<section class="card" id="map" aria-labelledby="map-title">
			<h2 id="map-title">Map</h2>
			<p class="muted">The background under LeaCo’s wells and land on this device. Topo is the default.</p>
			<div class="pref">
				<span class="pref-label">Map background</span>
				<TabBar screens={BASEMAP_OPTIONS} active={basemap} onchange={setBasemap} />
			</div>
			<p class="muted">
				{basemap === 'none'
					? 'Plain background: only LeaCo and public-record layers.'
					: 'USGS The National Map · free U.S. government data · doesn’t show most lease roads accurately.'}
			</p>
		</section>

		<section class="card" id="appearance" aria-labelledby="appearance-title">
			<h2 id="appearance-title">Appearance</h2>
			<div class="pref">
				<span class="pref-label">Theme</span>
				<TabBar screens={THEME_OPTIONS} active={theme} onchange={setTheme} />
			</div>
			<div class="pref">
				<span class="pref-label">Density</span>
				<TabBar screens={DENSITY_OPTIONS} active={density} onchange={setDensity} />
			</div>
			<div class="pref">
				<span>
					<span class="pref-label">Motion</span>
					<span class="muted pref-note">Follows your device’s reduced-motion setting unless you change it here.</span>
				</span>
				<TabBar screens={MOTION_OPTIONS} active={motionPref} onchange={setMotion} />
			</div>
		</section>

		<section class="card" id="notifications" aria-labelledby="notifications-title">
			<div class="title-row">
				<h2 id="notifications-title">Notifications</h2>
				<span class="chip">Coming soon</span>
			</div>
			<p class="muted">Nothing is sent yet. These show what’s planned.</p>
			<label class="notif">
				<input type="checkbox" disabled />
				<span><b>Email me when my access changes</b><br />A scope or admin role is granted or removed.</span>
			</label>
			<label class="notif">
				<input type="checkbox" disabled />
				<span><b>Email me about new connected AI clients</b><br />A new client starts using your account.</span>
			</label>
		</section>

		<section class="card session" id="session" aria-labelledby="session-title">
			<div>
				<h2 id="session-title">Session</h2>
				<p class="muted">Signed in on this device.</p>
			</div>
			<form method="POST" action="/api/auth/logout">
				<button class="button button--secondary" use:pressable type="submit">Sign out</button>
			</form>
		</section>
	</div>
</div>

<style>
	.settings {
		max-width: 1100px;
		margin: 0 auto;
		padding: 32px 24px;
		display: flex;
		flex-wrap: wrap;
		gap: 32px;
		align-items: flex-start;
		font-size: 15px;
		line-height: 1.45;
	}

	.side {
		flex: 1 1 200px;
		display: flex;
		flex-direction: column;
		gap: 2px;
		position: sticky;
		top: 16px;
	}

	.side h1 {
		margin: 0 0 12px;
		font-size: 28px;
		letter-spacing: -0.02em;
	}

	.side a {
		padding: 10px 12px;
		border-radius: 6px;
		color: var(--ink-700);
		text-decoration: none;
	}

	.side a:hover {
		background: var(--surface);
	}

	.side a[aria-current='true'] {
		background: var(--surface);
		color: var(--ink-900);
		font-weight: 600;
	}

	.main {
		flex: 999 1 560px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}

	.card {
		margin: 0;
		padding: 22px;
		border-radius: 12px;
		box-shadow: none;
		display: flex;
		flex-direction: column;
		gap: 14px;
		scroll-margin-top: 16px;
	}

	.card h2 {
		margin: 0;
		font-size: 18px;
		letter-spacing: -0.01em;
	}

	.card p {
		margin: 0;
	}

	.muted {
		font-size: 14px;
	}

	.profile {
		display: flex;
		align-items: center;
		gap: 16px;
	}

	.avatar {
		flex-shrink: 0;
		width: 52px;
		height: 52px;
		border-radius: 50%;
		background: var(--warm-500);
		color: #fff;
		display: grid;
		place-items: center;
		font-weight: 700;
		font-size: 18px;
	}

	.who {
		flex: 1;
		min-width: 0;
	}

	.who h2,
	.who p {
		overflow-wrap: anywhere;
	}

	.chip {
		flex-shrink: 0;
		font-size: 13px;
		font-weight: 600;
		padding: 4px 10px;
		border-radius: 999px;
		background: var(--warm-200);
		color: var(--ink-700);
	}

	.pair {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
		gap: 20px;
	}

	.chips {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.scope {
		font-family: 'IBM Plex Mono', ui-monospace, monospace;
		font-size: 13px;
		padding: 4px 10px;
		border-radius: 999px;
		background: var(--warm-100);
		color: var(--warm-600);
	}

	.title-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
	}

	.pref {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 16px;
		flex-wrap: wrap;
		padding-top: 12px;
		border-top: 1px solid var(--border);
	}

	.pref-label {
		font-weight: 500;
	}

	.pref-note {
		display: block;
	}

	.notif {
		display: flex;
		gap: 12px;
		align-items: flex-start;
		padding-top: 12px;
		border-top: 1px solid var(--border);
		color: var(--ink-500);
		font-size: 14px;
		cursor: not-allowed;
	}

	.notif b {
		color: var(--ink-700);
	}

	.notif input {
		width: 20px;
		height: 20px;
		margin-top: 2px;
	}

	.session {
		flex-direction: row;
		justify-content: space-between;
		align-items: center;
		flex-wrap: wrap;
	}

	@media (max-width: 640px) {
		.settings {
			padding: 16px;
			gap: 16px;
		}

		.side {
			position: static;
			flex-direction: row;
			flex-wrap: wrap;
		}

		.side h1 {
			flex-basis: 100%;
			font-size: 24px;
		}

		.side a {
			min-height: 44px;
			display: flex;
			align-items: center;
		}

		.card {
			padding: 16px;
		}
	}
</style>
