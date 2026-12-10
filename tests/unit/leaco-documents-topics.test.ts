import { describe, expect, it } from 'vitest';
import { NO_PROPERTY, TOPIC_PROMPT, TopicOutput, topicFingerprint, topicInput, topicSubjects } from '../../src/lib/leaco/documents/topics';

const area: Record<string, string> = { 'MLM-38': 'mlmu', 'MLM-204': 'mlmu', 'RYU-6': 'rw' };
const areaOf = (k: string) => area[k];

describe('topicSubjects', () => {
	it('describes a file under each well it names', () => {
		expect(topicSubjects({ wells: ['MLM-38', 'MLM-204'], properties: ['mlmu'] }, areaOf)).toEqual(['MLM-38', 'MLM-204']);
	});

	it('describes a file naming a property but none of its wells under the property', () => {
		expect(topicSubjects({ wells: ['RYU-6'], properties: ['mlmu', 'rw'] }, areaOf)).toEqual(['property:mlmu', 'RYU-6']);
	});

	it('describes a file tied to no property under "none"', () => {
		expect(topicSubjects({ wells: [], properties: [] }, areaOf)).toEqual([NO_PROPERTY]);
	});
});

describe('topicInput', () => {
	const file = (name: string, text: string, readable = true) => ({ name, folder: 'Ops', modifiedAt: '2026-03-07T00:00:00Z', readable, text });

	it('heads each file with its name, folder and date, and lists the unreadable ones', () => {
		const out = topicInput('the well MLMU 174', 'Workovers and repairs', [file('a.pdf', 'Rods replaced'), file('scan.tif', '', false)]);
		expect(out.filesRead).toBe(1);
		expect(out.text).toContain('Subject: the well MLMU 174');
		expect(out.text).toContain('=== File: a.pdf (folder: Ops; last changed 2026-03-07) ===\nRods replaced');
		expect(out.text).toContain('1 more file(s) not included');
		expect(out.text).toContain('scan.tif');
	});

	it('cuts a long file and stops at the budget', () => {
		const out = topicInput('s', 'g', [file('a', 'x'.repeat(5_000)), file('b', 'y'.repeat(5_000))], 6_000, 4_000);
		expect(out.filesRead).toBe(2);
		expect(out.text).toContain('[…rest of the file not included]');
		expect(out.text.match(/x+/g)?.map((m) => m.length)).toEqual([4_000]);
		expect(out.text.match(/y{2,}/g)?.map((m) => m.length)).toEqual([2_000]);
	});
});

describe('topicFingerprint', () => {
	it('does not depend on file order and changes with a file version or the prompt', () => {
		const a = topicFingerprint([
			{ id: '1', version: 'h1' },
			{ id: '2', version: 'h2' }
		]);
		expect(a).toBe(topicFingerprint([{ id: '2', version: 'h2' }, { id: '1', version: 'h1' }]));
		expect(a).not.toBe(topicFingerprint([{ id: '1', version: 'h1' }, { id: '2', version: 'h3' }]));
		expect(a.startsWith(TOPIC_PROMPT)).toBe(true);
	});
});

describe('TopicOutput', () => {
	it('keeps at most six non-empty points', () => {
		const out = TopicOutput.parse({ summary: 'Rods were replaced.', points: ['', 'a', 'b', 'c', 'd', 'e', 'f', 'g'] });
		expect(out.points).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
	});
});
