<script lang="ts">
	/**
	 * What a group of files says, in place of the files: Claude's description from
	 * `src/lib/server/leaco/topicSummaries.ts`, or why there isn't one yet.
	 */
	type Description =
		| { state: 'ok'; summary: string; points: string[] }
		| { state: 'pending' }
		| { state: 'unreadable' }
		| { state: 'off' }
		| { state: 'failed' };

	let { d }: { d: Description } = $props();
</script>

{#if d.state === 'ok'}
	<p class="sum">{d.summary}</p>
	{#if d.points.length}
		<ul class="points">
			{#each d.points as p, i (i)}<li>{p}</li>{/each}
		</ul>
	{/if}
{:else}
	<p class="note">
		{d.state === 'pending'
			? 'Being summarized; the description shows up within the hour.'
			: d.state === 'unreadable'
				? 'These files are scans or images that can’t be read here.'
				: d.state === 'off'
					? 'File descriptions aren’t switched on for this site.'
					: 'These files couldn’t be summarized.'}
	</p>
{/if}

<style>
	.sum {
		margin: 0;
		font-size: 14px;
		line-height: 1.45;
		color: var(--ops-ink);
	}

	.points {
		margin: 4px 0 0;
		padding-left: 18px;
		display: grid;
		gap: 3px;
		font-size: 13px;
		line-height: 1.4;
		color: var(--ops-ink-2);
	}

	.note {
		margin: 0;
		font-size: 13px;
		color: var(--ops-muted);
	}
</style>
