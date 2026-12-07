import { describe, expect, it } from 'vitest';
import { isBatchList, notificationResources } from '../../src/lib/greenbutton/notify.ts';

describe('Green Button notify', () => {
	it('reads the resource links of a BatchList', () => {
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<BatchList xmlns="http://naesb.org/espi">
  <resources>https://api.utility.example/espi/1_1/resource/Batch/Subscription/5</resources>
  <resources> https://api.utility.example/espi/1_1/resource/Batch/Bulk/9?published-min=2026-12-01T00:00:00Z&amp;x=1 </resources>
</BatchList>`;
		expect(isBatchList(xml)).toBe(true);
		expect(notificationResources(xml)).toEqual([
			'https://api.utility.example/espi/1_1/resource/Batch/Subscription/5',
			'https://api.utility.example/espi/1_1/resource/Batch/Bulk/9?published-min=2026-12-01T00:00:00Z&x=1'
		]);
	});

	it('accepts a namespace prefix and CDATA, and drops duplicates', () => {
		const xml = `<espi:BatchList xmlns:espi="http://naesb.org/espi">
  <espi:resources><![CDATA[https://a.example/r/1]]></espi:resources>
  <espi:resources>https://a.example/r/1</espi:resources>
</espi:BatchList>`;
		expect(isBatchList(xml)).toBe(true);
		expect(notificationResources(xml)).toEqual(['https://a.example/r/1']);
	});

	it('drops anything that is not an https URL', () => {
		const xml = `<BatchList><resources>http://a.example/r/1</resources><resources>javascript:alert(1)</resources><resources>not a url</resources></BatchList>`;
		expect(notificationResources(xml)).toEqual([]);
	});

	it('does not take other XML for a BatchList', () => {
		expect(isBatchList('<feed xmlns="http://www.w3.org/2005/Atom"></feed>')).toBe(false);
		expect(isBatchList('')).toBe(false);
	});
});
