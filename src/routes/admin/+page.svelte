<script lang="ts">
	import '$lib/components/ops/ops.css';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { enhance } from '$app/forms';
	import { appConfig, storageKeyPrefix } from '$lib/appConfig';
	import MapPreviewPanel from './MapPreviewPanel.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// Admin is one route with four client-side screens (?screen=). Only /admin/users/[id] is a
	// separate route. Direction A phase 5: Users first; access shown as switches. Every action
	// and form field is unchanged; the server is the same.
	const SCREENS = [
		{ key: 'users', label: 'Users' },
		{ key: 'agents', label: 'Agents' },
		{ key: 'clients', label: 'Connected apps' },
		{ key: 'activity', label: 'Activity log' },
		{ key: 'texting', label: 'Texting' },
		{ key: 'map', label: 'Map' }
	] as const;
	type Screen = (typeof SCREENS)[number]['key'];
	const DEFAULT: Screen = 'users';
	const isScreen = (s: string | null | undefined): s is Screen => SCREENS.some((x) => x.key === s);

	let activeScreen = $state<Screen>(isScreen(page.url.searchParams.get('screen')) ? (page.url.searchParams.get('screen') as Screen) : DEFAULT);

	// After an action, show the screen it came from.
	$effect(() => {
		const s = form && 'screen' in form ? (form.screen as string) : null;
		if (isScreen(s)) activeScreen = s;
	});

	function setScreen(next: Screen) {
		activeScreen = next;
		const url = new URL(page.url);
		if (next === DEFAULT) url.searchParams.delete('screen');
		else url.searchParams.set('screen', next);
		replaceState(url, page.state);
	}

	const counts = $derived<Record<Screen, number | null>>({
		users: data.users.length,
		agents: data.agents.filter((a) => !a.revokedAt).length,
		clients: data.clients.filter((c) => !c.disabledAt).length,
		activity: null,
		texting: null,
		map: null
	});

	// ---------- Map screen: which Dropbox KMZ files the map's land comes from
	let mapText = $state('');
	$effect(() => {
		mapText = data.map.sources.join('\n');
	});
	let mapFilter = $state('');
	let showPinOnly = $state(false);
	const mapUsed = $derived(data.map.files.filter((f) => f.used));
	const offMap = $derived(data.map.files.filter((f) => !f.used));
	const matches = (f: { path: string }) => !mapFilter.trim() || f.path.toLowerCase().includes(mapFilter.trim().toLowerCase());
	const unlisted = $derived(offMap.filter(matches));
	const pinOnly = $derived(unlisted.filter((f) => f.shapes === 0).length);
	// Newest first (the loader's order); files of only pins hold no land outlines, so they wait behind a switch.
	const offPick = $derived(unlisted.filter((f) => showPinOnly || f.shapes > 0).slice(0, 60));
	const mapUnsaved = $derived(mapText.trim() !== data.map.sources.join('\n').trim());
	let howOpen = $state(false);
	const pathsOpen = $derived(mapUnsaved || (form?.screen === 'map' && 'message' in form && !!form.message));

	/* "New" = first synced since this browser last opened the Map screen. */
	const SEEN_KEY = `${storageKeyPrefix}map-files-seen`;
	let lastSeen = $state<number | null>(null);
	let seenMarked = false;
	$effect(() => {
		if (activeScreen !== 'map' || seenMarked) return;
		seenMarked = true;
		const v = localStorage.getItem(SEEN_KEY);
		lastSeen = v ? Date.parse(v) : null;
		localStorage.setItem(SEEN_KEY, new Date().toISOString());
	});
	const isNew = (f: { firstSeenAt: string }) => lastSeen !== null && Date.parse(f.firstSeenAt) > lastSeen;
	const newCount = $derived(data.map.files.filter((f) => !f.used && isNew(f)).length);

	/* Claude's suggestions: files not on the map, judged at their current version. */
	type MapFile = (typeof data.map.files)[number];
	const VERDICT_LABEL = { LAND: 'LeaCo land', UNSURE: 'Not sure', NOT_LAND: 'Not LeaCo land', OLDER_COPY: 'Older copy' } as const;
	const current = (f: MapFile) => !f.used && !!f.suggestion && !f.suggestion.stale;
	const withSuggestion = (decision: string, verdicts: string[]) =>
		data.map.files.filter((f) => current(f) && f.suggestion!.decision === decision && verdicts.includes(f.suggestion!.verdict));
	const suggested = $derived(withSuggestion('PENDING', ['LAND', 'UNSURE']));
	const setAside = $derived(withSuggestion('PENDING', ['NOT_LAND', 'OLDER_COPY']));
	const ignored = $derived(withSuggestion('IGNORED', ['LAND', 'UNSURE', 'NOT_LAND', 'OLDER_COPY']));
	/* The Map screen shows one list at a time, picked by these tabs, so nothing is a long scroll away. */
	const MAP_TABS = [
		{ key: 'suggested', label: 'Suggested' },
		{ key: 'used', label: 'On the map' },
		{ key: 'off', label: 'Not on the map' },
		{ key: 'aside', label: 'Set aside' },
		{ key: 'ignored', label: 'Ignored' }
	] as const;
	type MapTab = (typeof MAP_TABS)[number]['key'];
	const COL2: Record<MapTab, string> = { suggested: 'Claude says', used: 'On the map', off: 'What it holds', aside: 'Why', ignored: 'Claude said' };
	let pickedTab = $state<MapTab | null>(null);
	// Until someone picks a tab: Claude's suggestions when there are any, else what the map reads.
	const mapTab = $derived<MapTab>(pickedTab ?? (suggested.length ? 'suggested' : 'used'));
	const tabCount = $derived<Record<MapTab, number>>({
		suggested: suggested.length,
		used: mapUsed.length,
		off: offMap.length,
		aside: setAside.length,
		ignored: ignored.length
	});
	const rows = $derived(
		{ suggested, used: mapUsed, off: offPick, aside: setAside, ignored }[mapTab].filter(matches)
	);
	const fileName = (path: string) => path.split('/').pop() ?? path;
	const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
	let checking = $state(false);

	/* The preview panel: one file or listed entry, added or taken off. */
	let previewing = $state<{ path: string; op: 'add' | 'remove' } | null>(null);
	const fileAt = (path: string) => {
		const f = data.map.files.find((x) => x.path === path);
		return f ? { modifiedAt: f.modifiedAt, firstSeenAt: f.firstSeenAt, shapes: f.shapes, places: f.places } : null;
	};
	const suggestionAt = (path: string) => {
		const s = data.map.files.find((x) => x.path === path)?.suggestion;
		return s && !s.stale ? { label: VERDICT_LABEL[s.verdict], property: s.property, reason: s.reason } : null;
	};
	const shortDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'date not known');

	/** What each scope lets a person (or agent) read in AI clients. */
	const SCOPE_HELP: Record<string, string> = {
		DATA_READ: 'Amplified well and lease data in Claude. Given on first sign-in.',
		REPORTS_READ: 'Reserved; no tool uses it yet.',
		DOCUMENTS_READ: 'The Dropbox folder, including contracts and correspondence. Never on by default.'
	};

	const formatDate = (value: Date | string | null) => (value ? new Date(value).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
	const formatDay = (value: Date | string | null) => (value ? new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'never');

	function agentStatus(agent: (typeof data.agents)[number]) {
		if (agent.revokedAt) return { label: 'Revoked', tone: 'off' };
		if (agent.expiresAt && new Date(agent.expiresAt) < new Date()) return { label: 'Expired', tone: 'off' };
		return { label: 'Active', tone: 'on' };
	}

	// Mirrors deriveAccountStatus in src/lib/server/userStatus.ts: Active/Inactive reflect whether
	// the user has a live session right now.
	function userStatus(status: (typeof data.users)[number]['status']) {
		switch (status) {
			case 'active':
				return { label: 'Active', tone: 'on' };
			case 'inactive':
				return { label: 'Inactive', tone: 'neutral' };
			case 'disabled':
				return { label: 'Removed', tone: 'warn' };
			default:
				return { label: 'Invited', tone: 'info' };
		}
	}

	/** Audit action names as the server writes them (grep `action: '` in src). Unknown ones fall back to their name. */
	const ACTION_LABEL: Record<string, string> = {
		login: 'Signed in',
		login_rejected_domain: 'Sign-in refused (domain not approved)',
		logout: 'Signed out',
		bootstrap_initial_admin: 'First admin set up',
		agent_token_created: 'Agent token created',
		agent_token_revoked: 'Agent token revoked',
		mcp_agent_token_rejected: 'Agent token refused',
		mcp_client_disabled: 'App disabled',
		mcp_client_enabled: 'App re-enabled',
		mcp_authorization_granted: 'App connected',
		mcp_token_rejected: 'App token refused',
		mcp_token_revoked: 'App token revoked',
		mcp_all_tokens_revoked: 'All app tokens revoked',
		grant_scope: 'Access granted',
		revoke_scope: 'Access removed',
		default_scope_granted: 'Default access given',
		grant_admin_role: 'Admin granted',
		revoke_admin_role: 'Admin removed',
		user_invited: 'Person invited',
		admin_access_denied: 'Admin page refused',
		issue_contractor_sent: 'Issue: contractor sent',
		issue_archived: 'Issue archived',
		issue_brought_back: 'Issue brought back',
		issue_returned: 'Issue returned on its date',
		issue_resolved: 'Issue resolved',
		issue_rule_changed: 'Issue rule changed',
		texting_trial_on: 'Twilio trial mode turned on',
		texting_trial_off: 'Twilio trial mode turned off'
	};
	const actionLabel = (a: string) => ACTION_LABEL[a] ?? a.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

	const RANGES = [
		{ key: '24h', label: 'Last 24 hours' },
		{ key: '7d', label: 'Last 7 days' },
		{ key: '30d', label: 'Last 30 days' },
		{ key: 'all', label: 'All time' }
	];
	const maxCount = $derived(Math.max(1, ...data.activity.byAction.map((row) => row.count)));
	let query = $state('');
	const users = $derived(
		query.trim() ? data.users.filter((u) => `${u.displayName ?? ''} ${u.email}`.toLowerCase().includes(query.trim().toLowerCase())) : data.users
	);
</script>

<svelte:head>
	<title>Admin · {appConfig.displayName}</title>
</svelte:head>

<div class="ops admin">
	<main class="body">
		<div class="title">
			<h1>Admin</h1>
			<p>Who can sign in, and what each person and AI agent can read. Every change here goes in the activity log.</p>
		</div>

		<nav class="tabs" aria-label="Admin screens">
			{#each SCREENS as s (s.key)}
				<button type="button" aria-current={activeScreen === s.key ? 'page' : undefined} onclick={() => setScreen(s.key)}>
					{s.label}{#if counts[s.key] !== null}<span class="ops-num">{counts[s.key]}</span>{/if}
				</button>
			{/each}
		</nav>

		{#if activeScreen === 'users'}
			{#if form?.screen === 'users' && 'invitedEmail' in form && form.invitedEmail}
				<div class="banner ok" role="status">
					<b>Invited {form.invitedEmail}.</b>
					{#if form.emailSent}
						Invitation email sent.
					{:else}
						Email sending isn’t set up yet; share this sign-in link with them:
						<pre class="token">{form.signInUrl}</pre>
					{/if}
				</div>
			{/if}
			{#if form?.screen === 'users' && 'message' in form && form.message}<div class="banner bad" role="alert">{form.message}</div>{/if}

			<div class="cols">
				<section class="card list" aria-labelledby="users-title">
					<div class="lhead">
						<h2 id="users-title">Users</h2>
						<label class="search">
							<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
							<input type="search" placeholder="Find a person" aria-label="Find a person" bind:value={query} />
						</label>
					</div>
					{#snippet adminSwitch(user: (typeof data.users)[number])}
						<form method="POST" action={user.isAdmin ? '?/revokeAdmin' : '?/grantAdmin'} use:enhance>
							<input type="hidden" name="userId" value={user.id} />
							<button type="submit" class="switch" role="switch" aria-checked={user.isAdmin} aria-label="Admin for {user.displayName ?? user.email}">
								<span class="track" aria-hidden="true"><span class="knob"></span></span>{user.isAdmin ? 'On' : 'Off'}
							</button>
						</form>
					{/snippet}
					{#snippet scopeSwitch(user: (typeof data.users)[number], scope: (typeof data.scopeOptions)[number])}
						{@const on = user.scopes.includes(scope.value)}
						<form method="POST" action={on ? '?/revokeScope' : '?/grantScope'} use:enhance>
							<input type="hidden" name="userId" value={user.id} />
							<input type="hidden" name="scope" value={scope.value} />
							<button type="submit" class="switch" role="switch" aria-checked={on} aria-label="{scope.label} for {user.displayName ?? user.email}">
								<span class="track" aria-hidden="true"><span class="knob"></span></span>{on ? 'On' : 'Off'}
							</button>
						</form>
					{/snippet}

					<ul class="ucards">
						{#each users as user (user.id)}
							{@const st = userStatus(user.status)}
							<li>
								<div class="uhead">
									<span><a href={`/admin/users/${user.id}`}>{user.displayName ?? user.email}</a>{#if user.displayName}<span class="sub">{user.email}</span>{/if}</span>
									<span class="pill {st.tone}">{st.label}</span>
								</div>
								<span class="sub">Last sign-in {formatDay(user.lastLoginAt)}</span>
								<dl class="urows">
									<div><dt>Admin</dt><dd>{@render adminSwitch(user)}</dd></div>
									{#each data.scopeOptions as scope (scope.value)}
										<div><dt class="mono">{scope.label}</dt><dd>{@render scopeSwitch(user, scope)}</dd></div>
									{/each}
								</dl>
							</li>
						{/each}
					</ul>

					<div class="scroll utable">
						<table>
							<thead>
								<tr>
									<th scope="col">Person</th>
									<th scope="col">Status</th>
									<th scope="col">Last sign-in</th>
									<th scope="col">Admin</th>
									{#each data.scopeOptions as scope (scope.value)}<th scope="col" class="mono">{scope.label}</th>{/each}
								</tr>
							</thead>
							<tbody>
								{#each users as user (user.id)}
									{@const st = userStatus(user.status)}
									<tr>
										<th scope="row">
											<a href={`/admin/users/${user.id}`}>{user.displayName ?? user.email}</a>
											{#if user.displayName}<span class="sub">{user.email}</span>{/if}
										</th>
										<td><span class="pill {st.tone}">{st.label}</span></td>
										<td class="muted">{formatDay(user.lastLoginAt)}</td>
										<td>{@render adminSwitch(user)}</td>
										{#each data.scopeOptions as scope (scope.value)}
											<td>{@render scopeSwitch(user, scope)}</td>
										{/each}
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
					<p class="foot">Changes apply on the person’s next request. Removing access also stops their connected AI apps reading it. To remove someone entirely, open their name.</p>
				</section>

				<aside class="side">
					<section class="card" aria-labelledby="invite-title">
						<h2 id="invite-title">Invite someone</h2>
						<form method="POST" action="?/inviteUser" use:enhance class="invite">
							<label for="invite-email">Work email</label>
							<input id="invite-email" type="email" name="email" required placeholder="name@example.org" />
							<button type="submit" class="btn primary">Send invite</button>
						</form>
						<p class="muted small">They sign in with Google. Anyone from an allowed domain can already sign in; an invite just gives them a nudge.</p>
					</section>
					<section class="card" aria-labelledby="scopes-title">
						<h2 id="scopes-title">What each access means</h2>
						<dl class="scopes">
							<div><dt>Admin</dt><dd>Can open this page and change issues and issue rules.</dd></div>
							{#each data.scopeOptions as scope (scope.value)}
								<div><dt class="mono">{scope.label}</dt><dd>{SCOPE_HELP[scope.value] ?? 'Data access through AI apps.'}</dd></div>
							{/each}
						</dl>
						<p class="muted small">New people get {data.scopeOptions[0]?.label} on their first sign-in, nothing else.</p>
					</section>
				</aside>
			</div>
		{:else if activeScreen === 'agents'}
			<p class="lede">An agent token lets a script or service read LeaCo data through the MCP server with no person signed in. Give each one only the access it needs, and an end date. Prefer these over the shared <code>MCP_SERVER_TOKEN</code>.</p>

			{#if form?.screen === 'agents' && 'createdToken' in form && form.createdToken}
				<div class="banner ok" role="status">
					<b>Token for “{form.createdName}” created. Copy it now: it won’t be shown again.</b>
					<pre class="token">{form.createdToken}</pre>
					<span class="small">It’s stored only as a hash. If it’s lost, revoke this agent and create a new one.</span>
				</div>
			{:else if form?.screen === 'agents' && 'message' in form && form.message}
				<div class="banner bad" role="alert">{form.message}</div>
			{/if}

			<div class="cols agents">
				<section class="card" aria-labelledby="new-agent">
					<h2 id="new-agent">New agent token</h2>
					<form method="POST" action="?/create" use:enhance class="stack">
						<label>Name<input name="name" required placeholder="What will use it?" /></label>
						<label>Description <span class="muted">(optional)</span><input name="description" placeholder="What this agent does" /></label>
						<fieldset>
							<legend>Can read</legend>
							{#each data.scopeOptions as scope (scope.value)}
								<label class="check"><input type="checkbox" name={scope.value} /> <span class="mono">{scope.label}</span></label>
							{/each}
						</fieldset>
						<label>Expires in days <span class="muted">(blank = never; 90 recommended)</span><input name="expiresInDays" type="number" min="1" placeholder="90" /></label>
						<button type="submit" class="btn primary">Create token</button>
					</form>
				</section>

				<section class="card list" aria-labelledby="agents-title">
					<h2 id="agents-title" class="pad">Agent tokens</h2>
					{#if data.agents.length === 0}
						<p class="muted pad">No agent tokens yet.</p>
					{:else}
						<div class="scroll">
							<table>
								<thead><tr><th scope="col">Agent</th><th scope="col">Token</th><th scope="col">Can read</th><th scope="col">Status</th><th scope="col">Last used</th><th scope="col">Expires</th><th scope="col"><span class="ops-sr">Actions</span></th></tr></thead>
								<tbody>
									{#each data.agents as agent (agent.id)}
										{@const st = agentStatus(agent)}
										<tr class:dim={st.tone === 'off'}>
											<th scope="row">{agent.name}{#if agent.description}<span class="sub">{agent.description}</span>{/if}</th>
											<td class="mono">{agent.tokenPrefix}…</td>
											<td>{#each agent.scope as scope (scope)}<span class="chip">{scope}</span>{/each}</td>
											<td><span class="pill {st.tone}">{st.label}</span></td>
											<td class="muted">{formatDate(agent.lastUsedAt)}</td>
											<td class="muted">{formatDate(agent.expiresAt)}</td>
											<td>
												{#if !agent.revokedAt}
													<form method="POST" action="?/revoke" use:enhance>
														<input type="hidden" name="agentId" value={agent.id} />
														<button class="btn danger" type="submit">Revoke</button>
													</form>
												{/if}
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
						<p class="foot">Revoking takes effect on the agent’s next request.</p>
					{/if}
				</section>
			</div>
		{:else if activeScreen === 'clients'}
			<p class="lede">AI apps people have connected to LeaCo, such as Claude. Each reads only what the signed-in person may read. Disabling an app immediately revokes every token it holds.</p>
			<section class="card list" aria-label="Connected apps">
				{#if data.clients.length === 0}
					<p class="muted pad">No apps have connected yet. Someone connects one by adding LeaCo as a custom connector in Claude and signing in.</p>
				{:else}
					<div class="scroll">
						<table>
							<thead><tr><th scope="col">App</th><th scope="col">Status</th><th scope="col">Active tokens</th><th scope="col">Connected</th><th scope="col"><span class="ops-sr">Actions</span></th></tr></thead>
							<tbody>
								{#each data.clients as client (client.id)}
									<tr class:dim={!!client.disabledAt}>
										<th scope="row">
											<span class="app"><span class="appmark" aria-hidden="true">{(client.clientName ?? '?').slice(0, 1).toUpperCase()}</span>{client.clientName ?? 'Unnamed app'}</span>
											<span class="sub">{client.redirectUris.join(', ')}</span>
										</th>
										<td><span class="pill {client.disabledAt ? 'off' : 'on'}">{client.disabledAt ? 'Disabled' : 'Active'}</span></td>
										<td class="ops-num">{client.activeTokens}</td>
										<td class="muted">{formatDay(client.createdAt)}</td>
										<td>
											<form method="POST" action={client.disabledAt ? '?/enable' : '?/disable'} use:enhance>
												<input type="hidden" name="clientId" value={client.clientId} />
												<button type="submit" class="btn {client.disabledAt ? '' : 'danger'}">{client.disabledAt ? 'Enable' : 'Disable for everyone'}</button>
											</form>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</section>
			<section class="card how" aria-labelledby="how-title">
				<h2 id="how-title">How someone connects an app</h2>
				<ol>
					<li>In Claude, add LeaCo as a custom connector.</li>
					<li>Claude sends them here to sign in with Google and approve what it can read.</li>
					<li>It can only read what’s switched on for them on the Users screen.</li>
				</ol>
			</section>
		{:else if activeScreen === 'activity'}
			<p class="lede">Every sign-in, access change, token, issue change and refused attempt.</p>
			<nav class="ranges" aria-label="Period">
				{#each RANGES as r (r.key)}
					<a href={`/admin?screen=activity&range=${r.key}`} aria-current={data.activity.range === r.key ? 'page' : undefined}>{r.label}</a>
				{/each}
			</nav>
			<div class="tiles">
				<div class="tile"><span class="lbl">Events</span><span class="ops-num val">{data.activity.totals.events}</span></div>
				<div class="tile"><span class="lbl">Refused attempts</span><span class="ops-num val" class:bad={data.activity.totals.securityEvents > 0}>{data.activity.totals.securityEvents}</span></div>
				<div class="tile"><span class="lbl">Active agent tokens</span><span class="ops-num val">{data.activity.totals.activeAgents}</span></div>
				<div class="tile"><span class="lbl">Active user tokens</span><span class="ops-num val">{data.activity.totals.activeUserTokens}</span></div>
				<div class="tile"><span class="lbl">Enabled apps</span><span class="ops-num val">{data.activity.totals.activeClients}</span></div>
				<div class="tile"><span class="lbl">People with data access</span><span class="ops-num val">{data.activity.totals.usersWithScopes}</span></div>
			</div>

			<div class="cols">
				<section class="card list" aria-labelledby="recent-title">
					<h2 id="recent-title" class="pad">Activity</h2>
					{#if data.activity.recentEvents.length === 0}
						<p class="muted pad">Nothing recorded in this period.</p>
					{:else}
						<div class="scroll">
							<table>
								<thead><tr><th scope="col">When</th><th scope="col">What happened</th><th scope="col">On</th><th scope="col">Who</th></tr></thead>
								<tbody>
									{#each data.activity.recentEvents as event (event.id)}
										<tr>
											<td class="muted mono nowrap">{formatDate(event.createdAt)}</td>
											<th scope="row">{actionLabel(event.action)}</th>
											<td class="muted">{event.resource}</td>
											<td>{event.actorEmail ?? (event.action.startsWith('issue_') ? 'Automatic' : '—')}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{/if}
					<p class="foot">The log never shows tokens, passwords or raw data, only what happened and who did it.</p>
				</section>

				<aside class="side">
					<section class="card" aria-labelledby="bytype-title">
						<h2 id="bytype-title">By type</h2>
						{#if data.activity.byAction.length === 0}
							<p class="muted">Nothing in this period.</p>
						{:else}
							<ul class="bars">
								{#each data.activity.byAction as row (row.action)}
									<li>
										<span class="bl">{actionLabel(row.action)}</span>
										<span class="bt" aria-hidden="true"><span class="bf" style:width="{(row.count / maxCount) * 100}%"></span></span>
										<span class="ops-num bc">{row.count}</span>
									</li>
								{/each}
							</ul>
						{/if}
					</section>
					<section class="card" aria-labelledby="sec-title">
						<h2 id="sec-title">Refused attempts</h2>
						{#if data.activity.securityEvents.length === 0}
							<p class="muted">None in this period.</p>
						{:else}
							<ul class="sec">
								{#each data.activity.securityEvents as event (event.id)}
									<li>
										<b>{actionLabel(event.action)}</b>
										<span class="sub">{event.actorEmail ?? 'Unknown'} · {formatDate(event.createdAt)}</span>
										{#if event.metadata}<span class="sub mono">{event.metadata}</span>{/if}
									</li>
								{/each}
							</ul>
						{/if}
					</section>
				</aside>
			</div>
		{:else if activeScreen === 'texting'}
			<section class="card texting" aria-labelledby="texting-title">
				<h2 id="texting-title">Texting contractors</h2>
				<p class="muted">
					{data.texting.configured
						? 'Twilio is set up on this server, so admins can text issues to contractors from the Issues page.'
						: 'Twilio isn’t set up on this server (keys missing), so Send is off on the Issues page.'}
				</p>
				<div class="setting">
					<div>
						<b>Twilio trial mode</b>
						<p class="muted">
							For a Twilio free trial, which only sends Twilio’s sample messages, to numbers verified in Twilio. When it’s on, the Send panel has a “Use trial template” button
							that sends Twilio’s sample appointment reminder instead of LeaCo’s message. Turn it off once the Twilio account is upgraded.
						</p>
					</div>
					<form method="POST" action="?/setTextingTrial" use:enhance>
						<input type="hidden" name="on" value={data.texting.trial ? 'false' : 'true'} />
						<button type="submit" class="switch" role="switch" aria-checked={data.texting.trial} aria-label="Twilio trial mode">
							<span class="track" aria-hidden="true"><span class="knob"></span></span>{data.texting.trial ? 'On' : 'Off'}
						</button>
					</form>
				</div>
			</section>
		{:else if activeScreen === 'map'}
			<section class="card mhead" aria-labelledby="map-title">
				<div class="mintro">
					<h2 id="map-title">Map land files</h2>
					<p class="muted">Which Dropbox map files (KMZ) draw LeaCo’s land on the map. <a href="#map-how" onclick={() => (howOpen = true)}>How the map sorts land</a></p>
				</div>
				<dl class="mstats">
					<div><dt>On the map</dt><dd class="ops-num">{mapUsed.length}</dd></div>
					<div><dt>Suggested</dt><dd class="ops-num accent">{suggested.length}</dd></div>
					<div><dt>Not on the map</dt><dd class="ops-num">{offMap.length}{#if newCount}<span class="newtag">{newCount} new</span>{/if}</dd></div>
					{#if data.map.suggest.configured}
						<div><dt>Claude checked</dt><dd class="ops-num">{data.map.suggest.judged}<span class="of">/{data.map.suggest.candidates}</span></dd></div>
					{/if}
				</dl>
			</section>

			{#if form?.screen === 'map' && 'message' in form && form.message}<div class="banner bad" role="alert">{form.message}</div>{/if}
			{#if form?.screen === 'map' && 'success' in form && form.success}<div class="banner ok" role="status">Saved. The map reads these files from now on.</div>{/if}
			{#if form?.screen === 'map' && 'checked' in form}
				<div class="banner ok" role="status">
					{form.checked ? `Claude looked at ${form.checked} more ${form.checked === 1 ? 'file' : 'files'}.` : 'Nothing new for Claude to look at.'}
				</div>
			{/if}

			<div class="mcols">
				<section class="card list mlist" aria-label="Map files">
					<div class="mbar">
						<div class="mtabs" role="group" aria-label="Show">
							{#each MAP_TABS as t (t.key)}
								<button type="button" class="mtab" aria-pressed={mapTab === t.key} onclick={() => (pickedTab = t.key)}>
									{t.label}<span class="ops-num cnt">{tabCount[t.key]}</span>
								</button>
							{/each}
						</div>
						<div class="mtools">
							<input type="search" bind:value={mapFilter} placeholder="Filter by name or folder" aria-label="Filter map files" />
							{#if mapTab === 'suggested' && data.map.suggest.configured}
								<form
									method="POST"
									action="?/checkMapSuggestions"
									use:enhance={() => {
										checking = true;
										return async ({ update }) => {
											await update({ reset: false });
											checking = false;
										};
									}}
								>
									<button type="submit" class="btn" disabled={checking}>{checking ? 'Checking…' : 'Check now'}</button>
								</form>
							{/if}
						</div>
					</div>

					<p class="mnote">
						{#if mapTab === 'suggested'}
							{#if data.map.suggest.configured}
								Claude reads the names, folders and descriptions in each map file that isn’t on the map (never its coordinates) and says whether it looks like LeaCo land. You decide: preview a file, then add it or ignore it.
								{#if data.map.suggest.judged < data.map.suggest.candidates}It reads up to 10 more every 15 minutes.{/if}
							{:else}
								Suggestions aren’t switched on: the web service has no Claude key (ANTHROPIC_API_KEY). Pick files from “Not on the map” instead.
							{/if}
						{:else if mapTab === 'used'}
							Files the map reads now. Preview a removal to see what it takes off before you save it.
						{:else if mapTab === 'off'}
							Newest first. Preview a file to see what it would add or replace before it goes on the map.
						{:else if mapTab === 'aside'}
							Claude set these aside: not LeaCo land, or an older copy of a file already on the map. You can still preview and add any of them.
						{:else}
							Not suggested again unless the file changes in Dropbox.
						{/if}
					</p>

					{#if rows.length}
						<div class="mscroll">
							<table class="mtable">
								<thead>
									<tr>
										<th scope="col">File</th>
										<th scope="col">{COL2[mapTab]}</th>
										<th scope="col">Changed</th>
										<th scope="col"><span class="ops-sr">Actions</span></th>
									</tr>
								</thead>
								<tbody>
									{#each rows as f (f.path)}
										{@const s = f.suggestion && !f.suggestion.stale ? f.suggestion : null}
										<tr class:picked={previewing?.path === f.path}>
											<th scope="row">
												<span class="fname">{fileName(f.path)}{#if !f.used && isNew(f)}<span class="newtag">New</span>{/if}</span>
												<span class="sub">{folderOf(f.path) || 'Top folder'}</span>
											</th>
											<td>
												{#if mapTab === 'used'}
													{f.drawn} {f.drawn === 1 ? 'shape' : 'shapes'} on the map
													{#if !f.listed}<span class="sub">In a listed folder</span>{/if}
												{:else if mapTab === 'off'}
													{f.shapes ? `${f.shapes} outlines and lines` : 'Pins only'}
													{#if s}<span class="sub">Claude: {VERDICT_LABEL[s.verdict].toLowerCase()}{s.decision === 'IGNORED' ? ' (ignored)' : ''}</span>{/if}
												{:else if s}
													<span class="verdict" class:unsure={s.verdict === 'UNSURE'} class:quiet={mapTab !== 'suggested'}>{VERDICT_LABEL[s.verdict]}{s.property ? ` · ${s.property}` : ''}</span>
													{#if mapTab !== 'ignored'}
														<span class="reason">{s.reason}{s.olderCopyOf ? ` Newer copy: ${fileName(s.olderCopyOf)}.` : ''}</span>
													{/if}
												{/if}
											</td>
											<td class="muted nowrap">{shortDate(f.modifiedAt)}</td>
											<td>
												<span class="racts">
													{#if mapTab === 'used'}
														{#if f.listed}
															<button type="button" class="btn" onclick={() => (previewing = { path: f.path, op: 'remove' })} aria-label="Preview taking {f.path} off the map">Preview removal</button>
														{/if}
													{:else if mapTab === 'ignored'}
														<form method="POST" action="?/undoMapSuggestion" use:enhance={() => async ({ update }) => update({ reset: false })}>
															<input type="hidden" name="documentId" value={f.id} />
															<button type="submit" class="btn" aria-label="Undo ignoring {f.path}">Undo</button>
														</form>
													{:else}
														<button type="button" class="btn" class:primary={mapTab === 'suggested'} onclick={() => (previewing = { path: f.path, op: 'add' })} aria-label="Preview adding {f.path}">Preview</button>
														{#if mapTab === 'suggested'}
															<form method="POST" action="?/ignoreMapSuggestion" use:enhance={() => async ({ update }) => update({ reset: false })}>
																<input type="hidden" name="documentId" value={f.id} />
																<button type="submit" class="btn" aria-label="Ignore {f.path}">Ignore</button>
															</form>
														{/if}
													{/if}
												</span>
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{:else}
						<p class="mempty muted">
							{#if mapFilter.trim()}
								No files match “{mapFilter.trim()}”.
							{:else if mapTab === 'suggested'}
								{data.map.suggest.judged ? 'Nothing to add right now. New map files in Dropbox show up here after the next document sync.' : 'Claude hasn’t looked at any files yet.'}
							{:else if mapTab === 'used'}
								None yet, so the map shows no land from the map files.
							{:else}
								Nothing here.
							{/if}
						</p>
					{/if}

					{#if mapTab === 'off' && (offPick.length === 60 || pinOnly)}
						<div class="mfoot">
							{#if offPick.length === 60}<span class="muted">Showing the first 60; filter to find others.</span>{/if}
							{#if pinOnly}
								<label class="pinonly"><input type="checkbox" bind:checked={showPinOnly} /> Show {pinOnly} {pinOnly === 1 ? 'file' : 'files'} with only pins (no land outlines)</label>
							{/if}
						</div>
					{/if}
				</section>

				<aside class="mside">
					{#if previewing}
						<MapPreviewPanel
							path={previewing.path}
							op={previewing.op}
							sources={data.map.sources}
							file={fileAt(previewing.path)}
							suggestion={previewing.op === 'add' ? suggestionAt(previewing.path) : null}
							unsaved={mapUnsaved}
							onclose={() => (previewing = null)}
						/>
					{:else}
						<section class="card mwait" aria-label="Preview">
							<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z" /><path d="M9 4v14M15 6v14" /></svg>
							<p>Choose <b>Preview</b> on a file to see what it would add, replace or take off the map. Nothing changes until you save.</p>
						</section>
					{/if}

					<details class="card mfold" open={pathsOpen}>
						<summary>Edit the path list by hand</summary>
						<form method="POST" action="?/setMapSources" use:enhance={() => async ({ update }) => update({ reset: false })} class="mapform">
							<label for="map-sources" class="muted small">One Dropbox path per line. A folder includes every map file inside it.</label>
							<textarea id="map-sources" name="sources" rows="5" bind:value={mapText} spellcheck="false"></textarea>
							<div><button type="submit" class="btn primary">Save</button></div>
						</form>
					</details>

					<details class="card mfold" id="map-how" bind:open={howOpen}>
						<summary>How the map sorts land</summary>
						<p class="small">
							The map’s land (owned land, surface use agreements, oil &amp; gas leases, rights granted, access roads and rights-of-way, planned projects and possible
							acquisitions) comes from the files listed here. Each shape is sorted by the folder it sits in inside the file, so a folder named “LeaCo Surface Use
							Agreements” or “EEU Fee Surface” says what the land is, and the name under it says which property. A folder the map doesn’t recognise becomes a layer of
							its own, off until someone switches it on. Changes in Dropbox reach the map after the next document sync; open pages pick them up within a few minutes.
						</p>
					</details>
				</aside>
			</div>
		{/if}
	</main>
</div>

<style>
	/* ---------- Map screen */
	.card.mhead,
	.mcols .card {
		margin: 0; /* app.css gives every .card a bottom margin; the grid gaps space these */
	}

	.card.mlist {
		gap: 0;
	}

	.card.mhead {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 16px 32px;
	}

	.mintro {
		flex: 1 1 360px;
		min-width: 0;
	}

	.mintro p {
		margin-top: 4px;
		font-size: 14px;
	}

	.mstats {
		display: flex;
		flex-wrap: wrap;
		gap: 12px 28px;
		margin: 0;
	}

	.mstats dt {
		font-size: 13px;
		color: var(--ops-muted);
	}

	.mstats dd {
		margin: 0;
		font-family: var(--ops-mono);
		font-size: 24px;
		font-weight: 600;
		line-height: 1.2;
	}

	.mstats dd.accent {
		color: var(--ops-accent);
	}

	.mstats .of {
		font-size: 15px;
		color: var(--ops-muted);
	}

	.mstats .newtag {
		font-family: var(--ops-font, inherit);
		vertical-align: 4px;
	}

	.mcols {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(360px, 440px);
		gap: 18px;
		align-items: start;
	}

	.mbar {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: 8px 12px;
		padding: 4px 12px 0;
		border-bottom: 1px solid var(--ops-divider);
	}

	.mtabs {
		display: flex;
		flex-wrap: wrap;
	}

	.mtab {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		padding: 0 12px;
		border: 0;
		border-bottom: 2px solid transparent;
		background: none;
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		color: var(--ops-muted);
		cursor: pointer;
	}

	.mtab:hover {
		color: var(--ops-ink);
	}

	.mtab[aria-pressed='true'] {
		color: var(--ops-accent);
		border-bottom-color: var(--ops-accent);
	}

	.mtab .cnt {
		padding: 1px 7px;
		border-radius: 999px;
		background: var(--ops-bg);
		color: var(--ops-ink-2);
		font-family: var(--ops-mono);
		font-size: 12px;
	}

	.mtools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding-bottom: 8px;
	}

	.mtools input[type='search'] {
		min-height: 40px;
		width: 240px;
		max-width: 100%;
		padding: 0 10px;
		border: 1px solid var(--ops-line);
		border-radius: 8px;
		background: var(--ops-sunken);
		font: inherit;
		font-size: 14px;
	}

	.mnote {
		margin: 0;
		padding: 10px 16px;
		font-size: 13px;
		color: var(--ops-muted);
		background: var(--ops-sunken);
		border-bottom: 1px solid var(--ops-divider);
	}

	.mscroll {
		max-height: min(640px, 70vh);
		overflow: auto;
	}

	.mtable {
		min-width: 600px;
	}

	.mtable thead th {
		position: sticky;
		top: 0;
		z-index: 1;
		background: var(--ops-panel);
	}

	.mtable th,
	.mtable td {
		vertical-align: top;
		font-size: 14px;
	}

	.mtable th[scope='row'] {
		width: 40%;
		overflow-wrap: anywhere;
	}

	.mtable tr.picked > * {
		background: var(--ops-accent-soft);
	}

	.fname {
		font-weight: 600;
	}

	.racts {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 6px;
	}

	.mtable .btn,
	.mtable .btn.primary {
		min-height: 36px;
		padding: 0 12px !important;
		font-size: 13px;
	}

	.reason {
		display: block;
		margin-top: 4px;
		color: var(--ops-ink-2);
		font-size: 13px;
		line-height: 1.45;
	}

	.mempty {
		padding: 20px 16px;
	}

	.mfoot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 16px;
		padding: 10px 16px;
		border-top: 1px solid var(--ops-divider);
		font-size: 13px;
	}

	.mside {
		position: sticky;
		top: 16px;
		display: grid;
		gap: 16px;
		min-width: 0;
	}

	.card.mwait {
		justify-items: center;
		text-align: center;
		padding: 28px 22px;
		color: var(--ops-muted);
		font-size: 14px;
	}

	.card.mfold {
		padding: 12px 16px;
	}

	.mfold summary {
		font-size: 14px;
		font-weight: 600;
		cursor: pointer;
	}

	.mfold > :not(summary) {
		margin-top: 10px;
	}

	.mapform {
		display: grid;
		gap: 8px;
	}

	.mapform textarea {
		width: 100%;
		box-sizing: border-box;
		font: 13px/1.5 var(--ops-mono, ui-monospace, monospace);
		padding: 8px 10px;
		border: 1px solid var(--ops-line);
		border-radius: 8px;
		background: var(--ops-panel);
		color: inherit;
	}

	.newtag {
		display: inline-block;
		margin-left: 8px;
		padding: 0 7px;
		border-radius: 999px;
		background: var(--ops-accent-soft);
		color: var(--ops-accent-hover);
		font-size: 12px;
		font-weight: 700;
		line-height: 20px;
		vertical-align: 1px;
	}

	.verdict {
		display: inline-block;
		padding: 0 7px;
		border-radius: 999px;
		background: var(--ops-accent-soft);
		color: var(--ops-accent-hover);
		font-size: 12px;
		font-weight: 700;
		line-height: 20px;
	}

	.verdict.unsure {
		background: var(--ops-warn-soft);
		color: var(--ops-warn);
	}

	.verdict.quiet {
		border: 1px solid var(--ops-line);
		background: transparent;
		color: var(--ops-ink-2);
		font-weight: 600;
	}

	.pinonly {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--ops-ink-2);
	}

	@media (max-width: 1000px) {
		.mcols {
			grid-template-columns: minmax(0, 1fr);
		}

		.mside {
			position: static;
		}

		.card.mwait {
			display: none;
		}
	}

	.texting {
		display: grid;
		gap: 14px;
		max-width: 760px;
	}

	.texting .setting {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 24px;
		padding-top: 14px;
		border-top: 1px solid var(--ops-line);
	}

	.texting .setting p {
		margin-top: 4px;
	}

	.admin {
		min-height: auto;
	}

	.body {
		max-width: 1360px;
		margin: 0 auto;
		padding: 24px clamp(16px, 2.5vw, 28px) 40px;
		display: grid;
		gap: 18px;
	}

	.title h1 {
		font-size: 28px;
		font-weight: 700;
		letter-spacing: -0.02em;
	}

	.title p,
	.lede {
		color: var(--ops-muted);
		max-width: 860px;
	}

	a {
		color: var(--ops-accent);
		font-weight: 600;
	}

	code,
	.mono {
		font-family: var(--ops-mono);
		font-size: 0.92em;
	}

	.tabs {
		display: flex;
		gap: 4px;
		flex-wrap: wrap; /* wraps on narrow screens; scrolling showed a scrollbar for the tabs' 1px underline overlap */
		border-bottom: 1px solid var(--ops-line);
	}

	.tabs button {
		padding: 10px 14px !important;
		margin-bottom: -1px;
		border-bottom: 2px solid transparent !important;
		color: var(--ops-ink-2);
		font-weight: 500;
		white-space: nowrap;
		display: inline-flex;
		gap: 6px;
		min-height: 44px;
		align-items: center;
	}

	.tabs button[aria-current='page'] {
		color: var(--ops-ink);
		font-weight: 600;
		border-bottom-color: var(--ops-accent) !important;
	}

	.tabs .ops-num {
		color: var(--ops-muted);
		font-size: 13px;
	}

	.banner {
		display: grid;
		gap: 6px;
		padding: 12px 16px;
		border-radius: 10px;
		font-size: 14px;
	}

	.banner.ok {
		background: var(--ops-good-soft);
		color: #1a5c2d;
	}

	.banner.bad {
		background: var(--ops-danger-soft);
		color: var(--ops-danger-ink);
	}

	.token {
		margin: 0;
		padding: 10px 12px;
		border-radius: 8px;
		background: #fff;
		border: 1px solid #bfdcc7;
		font-family: var(--ops-mono);
		font-size: 13px;
		white-space: pre-wrap;
		word-break: break-all;
		color: var(--ops-ink);
	}

	.cols {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 340px;
		gap: 18px;
		align-items: start;
	}

	.cols.agents {
		grid-template-columns: 340px minmax(0, 1fr);
	}

	.side {
		display: grid;
		gap: 16px;
	}

	.card {
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		padding: 18px;
		display: grid;
		gap: 10px;
		align-content: start;
		min-width: 0;
	}

	.card.list {
		padding: 0;
		overflow: hidden;
	}

	.card h2 {
		font-size: 17px;
		font-weight: 650;
	}

	.pad {
		padding: 16px 16px 0;
	}

	.lhead {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
		padding: 16px 16px 4px;
	}

	.search {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 40px;
		min-width: 220px;
		padding: 0 10px;
		border: 1px solid var(--ops-line);
		border-radius: 8px;
		color: var(--ops-muted);
	}

	.search input {
		border: 0;
		outline: 0;
		flex: 1;
		background: transparent;
		min-width: 0;
		color: var(--ops-ink);
	}

	.scroll {
		overflow-x: auto;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 14px;
		min-width: 720px;
	}

	th,
	td {
		text-align: left;
		padding: 11px 14px;
		border-top: 1px solid var(--ops-divider);
		vertical-align: middle;
		font-weight: 400;
	}

	tbody th {
		font-weight: 600;
	}

	thead th {
		border-top: 0;
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--ops-muted);
	}

	thead th.mono {
		text-transform: none;
		letter-spacing: 0;
	}

	tr.dim {
		color: var(--ops-muted);
	}

	.sub {
		display: block;
		font-size: 13px;
		font-weight: 400;
		color: var(--ops-muted);
		overflow-wrap: anywhere;
	}

	.muted {
		color: var(--ops-muted);
	}

	.small {
		font-size: 13px;
	}

	.nowrap {
		white-space: nowrap;
	}

	.foot {
		padding: 12px 16px;
		border-top: 1px solid var(--ops-divider);
		font-size: 13px;
		color: var(--ops-muted);
	}

	.pill {
		font-size: 12.5px;
		font-weight: 600;
		padding: 3px 9px;
		border-radius: 999px;
		white-space: nowrap;
	}

	.pill.on {
		background: var(--ops-good-soft);
		color: #1a5c2d;
	}

	.pill.off,
	.pill.neutral {
		background: #ecebe4;
		color: var(--ops-ink-2);
	}

	.pill.warn {
		background: var(--ops-warn-soft);
		color: #6b4600;
	}

	.pill.info {
		background: var(--ops-accent-soft);
		color: var(--ops-accent-hover);
	}

	.chip {
		display: inline-block;
		margin: 2px 4px 2px 0;
		font-family: var(--ops-mono);
		font-size: 12px;
		padding: 3px 8px;
		border-radius: 999px;
		background: var(--ops-accent-soft);
		color: var(--ops-accent-hover);
	}

	.switch {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 40px;
		font-size: 13px;
		color: var(--ops-ink-2);
	}

	.track {
		position: relative;
		display: inline-block;
		width: 36px;
		height: 20px;
		border-radius: 999px;
		background: #c9c4b8;
		transition: background 0.15s;
	}

	.knob {
		position: absolute;
		top: 2px;
		left: 2px;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: #fff;
		box-shadow: 0 1px 2px rgb(0 0 0 / 25%);
		transition: left 0.15s;
	}

	.switch[aria-checked='true'] .track {
		background: var(--ops-accent);
	}

	.switch[aria-checked='true'] .knob {
		left: 18px;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 40px;
		padding: 0 14px !important;
		border: 1px solid var(--ops-line) !important;
		border-radius: 8px;
		background: var(--ops-panel) !important;
		font-size: 14px;
		font-weight: 600;
		white-space: nowrap;
	}

	.btn.primary {
		min-height: 46px;
		background: var(--ops-accent) !important;
		border-color: var(--ops-accent) !important;
		color: #fff;
	}

	.btn.danger {
		border-color: #e8b4ad !important;
		color: var(--ops-danger);
	}

	.invite,
	.stack {
		display: grid;
		gap: 10px;
	}

	.invite label,
	.stack > label {
		display: grid;
		gap: 6px;
		font-size: 14px;
		font-weight: 600;
	}

	.invite input,
	.stack input:not([type='checkbox']) {
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid #c9c4b8;
		border-radius: 8px;
		font-weight: 400;
		background: #fff;
	}

	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 4px;
	}

	legend {
		font-size: 14px;
		font-weight: 600;
		margin-bottom: 6px;
	}

	.check {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 36px;
		font-size: 14px;
	}

	.check input {
		width: 18px;
		height: 18px;
		accent-color: var(--ops-accent);
	}

	.scopes div {
		display: grid;
		gap: 2px;
		padding: 8px 0;
		border-top: 1px solid var(--ops-divider);
		font-size: 14px;
	}

	.scopes dt {
		font-weight: 600;
	}

	.scopes dd {
		margin: 0;
		color: var(--ops-ink-2);
	}

	.app {
		display: inline-flex;
		align-items: center;
		gap: 10px;
	}

	.appmark {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		border-radius: 8px;
		background: #ecebe4;
		font-weight: 700;
	}

	.how ol {
		margin: 0;
		padding-left: 20px;
		list-style: decimal;
		display: grid;
		gap: 4px;
		color: var(--ops-ink-2);
		font-size: 14px;
	}

	.ranges {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}

	.ranges a {
		display: inline-flex;
		align-items: center;
		min-height: 40px;
		padding: 0 14px;
		border: 1px solid var(--ops-line);
		border-radius: 999px;
		background: var(--ops-panel);
		color: var(--ops-ink-2);
		font-weight: 500;
		text-decoration: none;
	}

	.ranges a[aria-current='page'] {
		background: var(--ops-accent);
		border-color: var(--ops-accent);
		color: #fff;
		font-weight: 600;
	}

	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
		gap: 12px;
	}

	.tile {
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		padding: 14px;
		display: grid;
		gap: 2px;
	}

	.lbl {
		font-size: 13px;
		color: var(--ops-muted);
	}

	.val {
		font-size: 24px;
		font-weight: 600;
	}

	.val.bad {
		color: var(--ops-danger);
	}

	.bars,
	.sec {
		display: grid;
		gap: 8px;
	}

	.bars li {
		display: grid;
		grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) auto;
		gap: 8px;
		align-items: center;
		font-size: 13px;
	}

	.bt {
		height: 8px;
		border-radius: 4px;
		background: #ecebe4;
		overflow: hidden;
	}

	.bf {
		display: block;
		height: 100%;
		background: var(--ops-accent);
		border-radius: 4px;
	}

	.sec li {
		display: grid;
		gap: 1px;
		font-size: 14px;
		padding-top: 8px;
		border-top: 1px solid var(--ops-divider);
	}

	@media (max-width: 1000px) {
		.cols,
		.cols.agents {
			grid-template-columns: minmax(0, 1fr);
		}
	}

	.ucards {
		display: none;
	}

	@media (max-width: 640px) {
		.utable {
			display: none;
		}

		.ucards {
			display: grid;
		}

		.ucards li {
			display: grid;
			gap: 6px;
			padding: 14px 16px;
			border-top: 1px solid var(--ops-divider);
		}

		.uhead {
			display: flex;
			justify-content: space-between;
			align-items: flex-start;
			gap: 10px;
		}

		.urows div {
			display: flex;
			justify-content: space-between;
			align-items: center;
			gap: 12px;
			border-top: 1px solid var(--ops-divider);
			font-size: 14px;
		}

		.urows dd {
			margin: 0;
		}

		.search {
			min-width: 0;
			width: 100%;
		}

		.switch,
		.btn {
			min-height: 44px;
		}
	}
</style>
