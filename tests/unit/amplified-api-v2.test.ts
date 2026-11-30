import { describe, expect, it } from 'vitest';
import {
	currentInterval,
	intervalOf,
	matches,
	pointsOf,
	problemOf,
	runTicketOf
} from '../../src/lib/server/amplified/analytics.ts';
import { fieldOfLease, kindOf, toCatalogAsset } from '../../src/lib/server/amplified/catalog.ts';

// Amplified's Nov 2026 release: LeaCo's ID scheme, coordinates in metadata, and object-valued tags.

describe('kindOf', () => {
	it('reads the kind from the ID suffix', () => {
		expect(kindOf('MLM-204-INJ', 'well')).toBe('injector');
		expect(kindOf('EU-021-PRD', 'well')).toBe('producer');
		expect(kindOf('MRWF-001-OT', 'tank')).toBe('oil_tank');
		expect(kindOf('RYU-002-WT', 'tank')).toBe('water_tank');
		expect(kindOf('EU-001-FM', 'meter')).toBe('flow_meter');
		expect(kindOf('MLM-071-CHP', 'meter')).toBe('pressure_sensor');
	});
	it('falls back to the type and name for leases and the old-style battery ID', () => {
		expect(kindOf('RHODES', 'lease')).toBe('lease');
		expect(kindOf('Myers_Langlie_Mattix_Unit_Battery', 'well')).toBe('battery');
		expect(kindOf('Old_Name_Injector', 'well')).toBe('injector');
	});
});

describe('fieldOfLease', () => {
	it('groups leases into the daily report fields, Wills names before plain Wills Federal', () => {
		expect(fieldOfLease('Myers Langlie Mattix Unit')).toBe('Myers Langlie Mattix');
		expect(fieldOfLease('East Eumont Unit')).toBe('East Eumont');
		expect(fieldOfLease('Mr Wills Federal')).toBe('Mr Wills Federal');
		expect(fieldOfLease('Mary E Wills A Federal')).toBe('Mary E Wills A Federal');
		expect(fieldOfLease('Wills Federal')).toBe('Wills Federal');
		expect(fieldOfLease('WH Rhodes B Federal NCT-1')).toBe('Rhodes');
		expect(fieldOfLease('Rhodes Yates Coop Fed Com 4')).toBe('Rhodes');
		expect(fieldOfLease(null)).toBe('Other');
	});
});

describe('toCatalogAsset', () => {
	it('takes name, lease and position from the response metadata', () => {
		const a = toCatalogAsset('well', 'WF-008-PRD', {
			metadata: { customer_asset_id: 'WF-008-PRD', amplified_id: 46550, asset_name: 'Wills Federal 8', lease_name: 'Mr Wills Federal', latitude: 32.1, longitude: -103.2 },
			data: {},
			errors: []
		});
		// WF-008 sits under Mr Wills Federal: the lease name decides the field, not the ID prefix.
		expect(a).toMatchObject({ kind: 'producer', name: 'Wills Federal 8', lease: 'Mr Wills Federal', field: 'Mr Wills Federal', latitude: 32.1, longitude: -103.2 });
	});
	it('uses the lease name for a lease, which has no position', () => {
		const a = toCatalogAsset('lease', 'MLM', {
			metadata: { customer_asset_id: 'MLM', asset_name: 'Myers Langlie Mattix Unit', lease_name: 'Myers Langlie Mattix Unit', latitude: null, longitude: null },
			data: {},
			errors: []
		});
		expect(a).toMatchObject({ kind: 'lease', lease: 'Myers Langlie Mattix Unit', field: 'Myers Langlie Mattix', latitude: null });
	});
});

describe('matches', () => {
	it('matches numbers regardless of leading zeros, and exactly', () => {
		expect(matches('WHRB-024-PRD WH Rhodes B Federal NCT-1 24', ['whrb', '24'])).toBe(true);
		expect(matches('MLM-204-INJ', ['204'])).toBe(true);
		expect(matches('EU-013-PRD East Eumont Unit 13', ['130'])).toBe(false);
	});
});

describe('object-valued tags', () => {
	it('shapes a status_history interval and the current state', () => {
		const value = {
			start: '2026-11-20 06:14:00',
			end: '2026-11-20 06:40:00',
			duration_seconds: 1560,
			state: 'off',
			control: 'timer',
			reason: 'timer_off',
			downtime_seconds: 0,
			start_is_exact: true
		};
		expect(intervalOf(value)).toMatchObject({ state: 'off', start: '2026-11-20T06:14:00.000Z', stopReason: 'timer_off', durationSeconds: 1560 });
		expect(currentInterval({ value, quality: 'Good', timestamp: '2026-11-20 06:14:00' })).toMatchObject({
			state: 'off',
			since: '2026-11-20T06:14:00.000Z',
			sinceIsExact: true
		});
		expect(currentInterval({ value: null, quality: 'Bad' })).toBeNull();
	});
	it('shapes problem status', () => {
		expect(problemOf({ level: 'critical', issues: ['Inactive', 'Runaway'], since: '2026-11-24 06:14:00' })).toEqual({
			level: 'critical',
			issues: ['Inactive', 'Runaway'],
			since: '2026-11-24T06:14:00.000Z'
		});
	});
	it('shapes a whole run ticket, keeping ticket numbers as text', () => {
		const t = runTicketOf({ ticket_number: '2641136', pickup_time: '2026-11-20 14:15:57', fluid_type: 'oil', hauler: 'dorado', corrected_volume: 179.2, on_ledger: false });
		expect(t).toMatchObject({ ticketNumber: '2641136', pickupTime: '2026-11-20T14:15:57.000Z', fluid: 'oil', hauler: 'dorado', correctedVolume: 179.2, onLedger: false });
		expect(runTicketOf(null)).toBeNull();
	});
	it('yields the Bad placeholder of an empty event tag as a point with a null value', () => {
		// Callers must skip it (notes, problem_wells, run_tickets): it is "nothing", not an empty record.
		const points = pointsOf({ value: null, timestamp: '2026-11-30 17:06:25', quality: 'Bad', unit: 'note' });
		expect(points).toHaveLength(1);
		expect(points[0]).toMatchObject({ value: null, quality: 'Bad' });
	});
});
