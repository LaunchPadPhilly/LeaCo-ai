import type { Condition } from './conditions';
import { dayText } from './labels';
import { MIT_YEARS, type MitDue } from '../wells/tests';
import { overLimit, type FileLimit } from '../wells/permits';

/**
 * Issues from what the state requires of an injector: the five-year MIT (MIT_DUE) and the
 * permitted maximum injection pressure (OVER_PERMIT). The server reads the tests and limits
 * from the stored files (`src/lib/server/leaco/wellTests.ts`, `wellPermits.ts`). Pure.
 */

export type InjectorRef = { key: string; name: string; property: string | null };

const year = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** One MIT_DUE condition per injector whose MIT is due within `soonDays`, overdue, or failed. */
export function mitConditions(injectors: InjectorRef[], due: Map<string, MitDue>, soonDays: number): Condition[] {
	const out: Condition[] = [];
	for (const w of injectors) {
		const d = due.get(w.key);
		if (!d || d.state === 'none' || d.state === 'ok') continue;
		if (d.state !== 'failed' && d.state !== 'overdue' && d.days > soonDays) continue;
		const source = d.file ? `Test file: ${d.file.name}` : 'Test files';
		let detail: string;
		if (d.state === 'failed') detail = `Last MIT failed on ${year(d.last)}. It needs repair and a passing retest, approved by the state, before it injects again`;
		else if (d.state === 'overdue') detail = `${MIT_YEARS}-year MIT was due ${year(d.due)}, overdue by ${-d.days} day${d.days === -1 ? '' : 's'}; last tested ${year(d.last)}`;
		else detail = `${MIT_YEARS}-year MIT due ${year(d.due)}, in ${d.days} day${d.days === 1 ? '' : 's'}; last tested ${year(d.last)}`;
		out.push({ assetKey: w.key, kind: 'MIT_DUE', assetName: w.name, property: w.property, detail, source });
	}
	return out;
}

/** One OVER_PERMIT condition per injector at or above `percent` of its permitted maximum. */
export function permitConditions(
	injectors: (InjectorRef & { injectionPressure?: number | null; pressureDaily?: { day: string; value: number | null }[] })[],
	limits: Map<string, FileLimit>,
	percent: number
): Condition[] {
	const out: Condition[] = [];
	for (const w of injectors) {
		const limit = limits.get(w.key);
		if (!limit) continue;
		const over = overLimit(w, limit, percent);
		if (!over) continue;
		const order = limit.date ? `order of ${dayText(limit.date)}` : 'permit';
		out.push({
			assetKey: w.key,
			kind: 'OVER_PERMIT',
			assetName: w.name,
			property: w.property,
			detail: `Injection pressure ${over.detail}`,
			source: limit.file ? `Amplified; limit from ${limit.file.name}` : `Amplified; limit from the ${order}`
		});
	}
	return out;
}
