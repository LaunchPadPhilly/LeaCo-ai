import { describe, expect, it } from 'vitest';
import { pumperNotes } from '../../src/lib/leaco/wells/notes';

describe('pumperNotes', () => {
	const history = [
		{ at: '2026-10-22T21:50:02.000Z', author: 'A Pumper', text: '10/22/26 confirmed HIT' },
		{ at: '2026-11-14T00:13:34.000Z', author: 'B Pumper', text: 'Shut well off, polish rod hot and not pumping. ' },
		{ at: '2026-08-20T23:28:21.000Z', author: ' ', text: 'Restarted 8/20/2026.' },
		// Amplified sometimes returns the same note twice, and empty notes.
		{ at: '2026-10-22T21:50:02.000Z', author: 'A Pumper', text: '10/22/26 confirmed HIT' },
		{ at: '2026-09-01T00:00:00.000Z', author: null, text: '  ' }
	];

	it('lists every note newest first, once each, trimmed', () => {
		const r = pumperNotes(history, null);
		expect(r.complete).toBe(true);
		expect(r.notes.map((n) => n.text)).toEqual(['Shut well off, polish rod hot and not pumping.', '10/22/26 confirmed HIT', 'Restarted 8/20/2026.']);
		expect(r.notes[2].author).toBeNull();
	});

	it('marks notes that say to keep the well off, not ones that say it is back on', () => {
		const r = pumperNotes(history, null);
		expect(r.notes.map((n) => n.shutIn)).toEqual([true, false, false]);
		expect(pumperNotes([{ at: null, author: null, text: 'Shut in earlier, restarted today' }], null).notes[0].shutIn).toBe(false);
	});

	it('falls back to the latest note when the history could not be read', () => {
		const r = pumperNotes(null, { text: 'Well has parted rods.', at: '2026-12-04T20:54:35.000Z', author: 'C Pumper' });
		expect(r).toEqual({ complete: false, notes: [{ text: 'Well has parted rods.', at: '2026-12-04T20:54:35.000Z', author: 'C Pumper', shutIn: false }] });
		expect(pumperNotes(null, null)).toEqual({ complete: false, notes: [] });
	});

	it('shows an empty history as complete (Amplified has no notes for the well)', () => {
		expect(pumperNotes([], { text: 'ignored', at: null, author: null })).toEqual({ complete: true, notes: [] });
	});
});
