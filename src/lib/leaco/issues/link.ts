/**
 * A link to one issue on the Issues page: it opens the issue's status tab, expands its row and
 * scrolls to it; `assign` or `archive` also opens that panel for it (when the viewer may).
 * Read by src/routes/issues/+page.svelte (`issue`, `assign`, `archive` query values).
 */
export type IssueAction = 'assign' | 'archive';

export const ISSUE_PARAM = 'issue';
export const ACTION_PARAMS: readonly IssueAction[] = ['assign', 'archive'];

export function issueHref(id: string, action?: IssueAction): string {
	const q = new URLSearchParams({ [ISSUE_PARAM]: id });
	if (action) q.set(action, '1');
	return `/issues?${q}`;
}

/** The action a link asks for, if any (assign wins if both are given). */
export function issueAction(params: URLSearchParams): IssueAction | null {
	return ACTION_PARAMS.find((a) => params.has(a)) ?? null;
}
