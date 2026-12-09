import type { LandLayers } from '$lib/leaco/ops/landPlaces';

/**
 * Asks the server whether LeaCo's land changed since `version` (/dashboard/land). Returns the new
 * land and version, `null` land when unchanged, or `null` when the server can't be reached (the
 * page keeps what it has and asks again next time).
 */
export async function fetchLand(version: string | null): Promise<{ version: string; land: LandLayers | null } | null> {
	try {
		const res = await fetch(`/dashboard/land${version ? `?v=${encodeURIComponent(version)}` : ''}`);
		if (!res.ok) return null;
		return (await res.json()) as { version: string; land: LandLayers | null };
	} catch {
		return null;
	}
}
