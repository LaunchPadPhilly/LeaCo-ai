<script lang="ts">
	import { AVAILABILITY_LABEL, availabilityDetail, type Availability, type AvailabilityStatus } from '$lib/leaco/dispatch/availability';

	/**
	 * A contractor's status (available, on a job, hasn't replied, replied STOP) as a chip, and
	 * optionally the line saying which job and since when. Shape and word as well as color
	 * (DESIGN.md: status is never color alone). Used on Admin → Contractors and the Assign panel.
	 */
	let { availability, detail = true }: { availability: Availability; detail?: boolean } = $props();

	const MARK: Record<AvailabilityStatus, string> = { available: '✓', working: '■', waiting: '?', stopped: '✕' };
</script>

<span class="cstatus">
	<span class="chip {availability.status}"><span class="mark" aria-hidden="true">{MARK[availability.status]}</span>{AVAILABILITY_LABEL[availability.status]}</span>
	{#if detail}<span class="line">{availabilityDetail(availability)}</span>{/if}
</span>

<style>
	.cstatus {
		display: grid;
		justify-items: start;
		gap: 2px;
		min-width: 0;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 0 8px 0 6px;
		border: 1px solid;
		border-radius: 999px;
		font-size: 12.5px;
		font-weight: 650;
		line-height: 20px;
		white-space: nowrap;
	}

	.mark {
		font-size: 11px;
	}

	.available {
		color: var(--ops-good);
		background: var(--ops-good-tint);
		border-color: var(--ops-good-line);
	}

	.working {
		color: var(--ops-warn-ink);
		background: var(--ops-warn-tint);
		border-color: var(--ops-warn-line);
	}

	.waiting {
		color: var(--ops-danger-ink);
		background: var(--ops-danger-soft);
		border-color: var(--ops-danger-line);
	}

	.stopped {
		color: var(--ops-ink-2);
		background: var(--ops-bg);
		border-color: var(--ops-line);
	}

	.line {
		font-size: 13px;
		color: var(--ops-muted);
		overflow-wrap: anywhere;
	}
</style>
