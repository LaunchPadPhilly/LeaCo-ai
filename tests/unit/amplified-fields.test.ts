import { describe, expect, it } from 'vitest';
import { fieldOf } from '../../src/lib/server/amplified/analytics';

describe('Amplified field (lease group) of an asset id', () => {
	it("reads LeaCo's coded IDs, set in Amplified on 2026-11-30", () => {
		const cases: [string, string][] = [
			['MLM-098-PRD', 'Myers Langlie Mattix'],
			['MLM-204-INJ', 'Myers Langlie Mattix'],
			['MLM-001-WT', 'Myers Langlie Mattix'],
			['MLM', 'Myers Langlie Mattix'],
			['EU-203-PRD', 'East Eumont'],
			['EU-003-OT', 'East Eumont'],
			['EU', 'East Eumont'],
			['MRWF-002-PRD', 'Mr Wills Federal'],
			['MEWAF-001-PRD', 'Mary E Wills A Federal'],
			['WF-008-PRD', 'Wills Federal'],
			['WHRB-005-INJ', 'Rhodes'],
			['WHRA-007-PRD', 'Rhodes'],
			['RYCF4-002-PRD', 'Rhodes'],
			['RNCF1', 'Rhodes'],
			['RYU-001-WT', 'Rhodes'],
			['RHODES', 'Rhodes']
		];
		for (const [id, field] of cases) expect(fieldOf(id), id).toBe(field);
	});
	it('still reads the hand-typed IDs Amplified used before', () => {
		expect(fieldOf('Myers_Langlie_Mattix_Unit_Battery')).toBe('Myers Langlie Mattix');
		expect(fieldOf('East_Eumont_Unit_40')).toBe('East Eumont');
		expect(fieldOf('Mr_Wills_Federal')).toBe('Mr Wills Federal');
		expect(fieldOf('Mary_E_Wills_A_Federal')).toBe('Mary E Wills A Federal');
		expect(fieldOf('Wills_Federal')).toBe('Wills Federal');
		expect(fieldOf('WH_Rhodes_B_Federal_NCT-1_5_Injector')).toBe('Rhodes');
	});
	it('does not mistake a longer code for a shorter one', () => {
		expect(fieldOf('EUX-001-PRD')).toBe('Other');
		expect(fieldOf('WFX')).toBe('Other');
	});
});
