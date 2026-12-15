<script lang="ts">
	import favicon from '$lib/assets/favicon.svg';
	import NavLink from '$lib/components/NavLink.svelte';
	import { createSlidingIndicator } from '$lib/actions/slidingIndicator.svelte';
	import { screenEnter, screenExit } from '$lib/motion';
	import { fly, fade } from 'svelte/transition';
	import { page } from '$app/state';
	import '../app.css';
	import { appConfig } from '$lib/appConfig';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// Visibility rules live in one place and mirror exactly what the server-side guards
	// allow — a link that would 403 is never rendered. A scope-gated domain page is added
	// as `{ href: '/things', label: 'Things', show: user.scopes.includes('THINGS_READ') }`.
	const navLinks = $derived.by(() => {
		const user = data.user;
		if (!user) return [];

		return [
			// The Overview (the operations dashboard) is the signed-in home page.
			{ href: '/', label: 'Overview', show: true },
			{ href: '/wells', label: 'Wells', show: true },
			// Everyone signed in sees issues; only admins change them (server-checked).
			{ href: '/issues', label: 'Issues', show: true },
			// Who LeaCo texts about issues and who is free: the list shows phone numbers.
			{ href: '/contractors', label: 'Contractors', show: user.permissions.some((p) => p === 'CONTRACTORS_READ' || p === 'CONTRACTORS_MANAGE') },
			{ href: '/map', label: 'Map', show: true },
			// Dropbox files: contracts and correspondence, so only with the documents:read grant.
			{ href: '/documents', label: 'Documents', show: user.scopes.includes('DOCUMENTS_READ') },
			{ href: '/admin', label: 'Admin', show: user.canAdmin },
			{ href: '/settings', label: 'Settings', show: true }
		].filter((link) => link.show);
	});

	const nav = createSlidingIndicator();

	const activeHref = $derived.by(() => {
		const path = page.url.pathname;
		const match = navLinks.find((l) => path === l.href || path.startsWith(l.href + '/'));
		return match?.href ?? '';
	});

	$effect(() => {
		nav.setActive(activeHref);
	});

	$effect(() => {
		if (typeof window === 'undefined') return;
		window.addEventListener('resize', nav.measure);
		return () => window.removeEventListener('resize', nav.measure);
	});

	// Keying the page transition on just the top-level segment (not the full path)
	// means moving between sections animates, but navigating within one (e.g. into
	// /admin/users/[id] and back) doesn't replay it.
	const topLevelSegment = $derived(page.url.pathname.split('/')[1] ?? '');

	// Phones (DESIGN.md → Layout): the menu folds behind a button and closes on navigation.
	let menuOpen = $state(false);
	$effect(() => {
		void page.url.pathname;
		menuOpen = false;
	});

</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<header class="site-header">
	<div class="site-header__inner">
		<a class="site-header__brand" href="/">{appConfig.displayName}</a>
		{#if data.user}
			<button
				type="button"
				class="site-header__menu button--secondary"
				aria-expanded={menuOpen}
				aria-controls="site-nav"
				aria-label={menuOpen ? 'Close menu' : 'Open menu'}
				onclick={() => (menuOpen = !menuOpen)}
			>
				<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
					{#if menuOpen}<path d="M6 6l12 12M18 6L6 18" />{:else}<path d="M4 7h16M4 12h16M4 17h16" />{/if}
				</svg>
			</button>
		{/if}
		<nav class="site-header__nav" class:site-header__nav--open={menuOpen} id="site-nav" aria-label="Main">
			{#if data.user}
				<div class="site-header__links" use:nav.setContainer>
					<span
						class="site-header__indicator"
						style:transform="translateX({nav.indicator.current.x}px)"
						style:width="{nav.indicator.current.width}px"
					></span>
					{#each navLinks as link (link.href)}
						<NavLink href={link.href} label={link.label} exact={link.href === '/'} badge={link.href === '/issues' ? data.openIssues : null} replies={link.href === '/issues' ? data.newReplies : null} register={nav.register} />
					{/each}
				</div>
				<form class="site-header__signout" method="POST" action="/api/auth/logout" title="Signed in as {data.user.displayName ?? data.user.email}">
					<button class="button--secondary" type="submit">Sign out</button>
				</form>
			{:else}
				<a class="button" href="/api/auth/google/login">Sign in</a>
			{/if}
		</nav>
	</div>
</header>

{#key topLevelSegment}
	<div in:fly={screenEnter} out:fade={screenExit}>
		{@render children()}
	</div>
{/key}

<style>
	.site-header__links {
		position: relative;
		display: flex;
		gap: var(--space-1);
	}

	.site-header__indicator {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 0;
		background: var(--warm-100);
		border-radius: var(--radius-md);
		pointer-events: none;
		z-index: 0;
	}

	.site-header__menu {
		display: none;
	}

	@media (max-width: 640px) {
		.site-header__menu {
			margin-left: auto;
			display: inline-grid;
			place-items: center;
			width: 44px;
			height: 44px;
			padding: 0;
		}

		.site-header__nav {
			display: none;
			flex-basis: 100%;
			flex-direction: column;
			align-items: stretch;
			gap: var(--space-2);
			padding-top: var(--space-2);
		}

		.site-header__nav--open {
			display: flex;
		}

		.site-header__links {
			flex-direction: column;
		}

		.site-header__signout {
			margin-left: 0;
			padding-bottom: var(--space-2);
		}

		.site-header__indicator {
			display: none;
		}

		.site-header__links :global(.nav-link) {
			min-height: 44px;
			display: flex;
			align-items: center;
		}

		.site-header__links :global(.nav-link--current) {
			background: var(--warm-100);
			border-radius: var(--radius-md);
		}
	}
</style>
