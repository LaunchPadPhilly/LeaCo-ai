<script lang="ts">
	import { page } from '$app/state';

	/**
	 * A single header navigation link.
	 *
	 * Centralises what every nav item needs — active-route detection, the `aria-current`
	 * hint screen readers use, and the styling — so adding a destination is one line in
	 * the layout rather than a copied anchor plus its own highlight logic.
	 */
	let {
		href,
		label,
		/** Match this route only, rather than it and everything beneath it. */
		exact = false,
		/** Registers this link's `<a>` with a parent-owned sliding indicator (see
		 * src/lib/actions/slidingIndicator.svelte.ts) — a no-op action when the
		 * caller doesn't wire one, so NavLink still works standalone. */
		register = () => ({}),
		/** A count shown after the label (direction A: open issues on "Issues"). Hidden when null or 0. */
		badge = null,
		/** Contractor replies no admin has read yet (Issues, admins only). Hidden when null or 0. */
		replies = null
	}: {
		href: string;
		label: string;
		badge?: number | null;
		replies?: number | null;
		exact?: boolean;
		register?: (node: HTMLElement, key: string) => { destroy?: () => void };
	} = $props();

	const current = $derived(
		exact
			? page.url.pathname === href
			: page.url.pathname === href || page.url.pathname.startsWith(href + '/')
	);
</script>

<a
	{href}
	class="nav-link"
	class:nav-link--current={current}
	aria-current={current ? 'page' : undefined}
	use:register={href}
>
	{label}{#if badge}<span class="nav-link__badge" aria-label="{badge} open">{badge > 99 ? '99+' : badge}</span>{/if}{#if replies}<span class="nav-link__replies" aria-label="{replies} new contractor {replies === 1 ? 'reply' : 'replies'}" title="New contractor replies">{replies > 99 ? '99+' : replies} new</span>{/if}
</a>

<style>
	.nav-link {
		position: relative;
		z-index: 1;
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-md);
		text-decoration: none;
		white-space: nowrap;
		color: var(--ink-700);
		font-weight: 500;
		transition: color var(--motion-fast) var(--ease-standard);
	}

	.nav-link:hover {
		color: var(--ink-900);
	}

	.nav-link--current {
		color: var(--warm-600);
		font-weight: 600;
	}

	.nav-link__badge {
		display: inline-block;
		min-width: 20px;
		margin-left: 6px;
		padding: 0 6px;
		border-radius: 999px;
		background: var(--danger-fg);
		color: var(--surface);
		font-size: 12px;
		font-weight: 700;
		line-height: 20px;
		text-align: center;
		vertical-align: 1px;
	}

	.nav-link__replies {
		display: inline-block;
		margin-left: 4px;
		padding: 0 6px;
		border-radius: 999px;
		border: 1px solid var(--warm-600);
		color: var(--warm-600);
		font-size: 12px;
		font-weight: 700;
		line-height: 18px;
		vertical-align: 1px;
	}
</style>
