import { describe, expect, it } from 'vitest';
import { issueAction, issueHref } from '../../src/lib/leaco/issues/link';

/** Links to one issue on the Issues page (well page, and later the Overview and reply badge). */
describe('issue links', () => {
	it('names the issue, and the panel to open when asked', () => {
		expect(issueHref('cmx1')).toBe('/issues?issue=cmx1');
		expect(issueHref('cmx1', 'assign')).toBe('/issues?issue=cmx1&assign=1');
		expect(issueHref('cmx1', 'archive')).toBe('/issues?issue=cmx1&archive=1');
	});

	it('encodes the id', () => {
		expect(issueHref('a b&c')).toBe('/issues?issue=a+b%26c');
	});

	it('reads the action back, assign first', () => {
		expect(issueAction(new URLSearchParams('issue=x'))).toBeNull();
		expect(issueAction(new URLSearchParams('issue=x&archive=1'))).toBe('archive');
		expect(issueAction(new URLSearchParams('issue=x&archive=1&assign=1'))).toBe('assign');
	});
});
