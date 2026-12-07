/**
 * Green Button Connect My Data (Xcel Energy, NAESB ESPI). Pure helpers: no network, no database.
 *
 * When new usage data is ready, the utility POSTs an ESPI BatchList to the Notify URI. It holds
 * only links, one <resources> element per data set to fetch later with the customer's access
 * token, e.g.
 *
 *   <BatchList xmlns="http://naesb.org/espi">
 *     <resources>https://utility.example/espi/1_1/resource/Batch/Subscription/5</resources>
 *   </BatchList>
 */

/** The largest notification body read. A BatchList is a few links; anything bigger is refused. */
export const MAX_NOTIFY_BYTES = 256 * 1024;

const RESOURCE = /<(?:[A-Za-z_][\w.-]*:)?resources\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?resources>/g;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** The https links in a BatchList, in order, without duplicates. Anything that is not an https URL is dropped. */
export function notificationResources(xml: string): string[] {
	const found = new Set<string>();
	for (const match of xml.matchAll(RESOURCE)) {
		const text = match[1]
			.replace(/^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/, '$1')
			.replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => ENTITIES[name])
			.trim();
		try {
			const url = new URL(text);
			if (url.protocol === 'https:') found.add(url.href);
		} catch {
			// not a URL: ignore
		}
	}
	return [...found];
}

/** Whether a body looks like an ESPI BatchList at all (any namespace prefix). */
export function isBatchList(xml: string): boolean {
	return /<(?:[A-Za-z_][\w.-]*:)?BatchList\b/.test(xml);
}
