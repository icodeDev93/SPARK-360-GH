// Free place search for delivery locations, built on OpenStreetMap data (Photon, by Komoot).
// Photon allows search-as-you-type; requests are still kept few (typing pauses, stale ones cancelled).
import type { LatLng } from './deliveryLocation';

export interface PlaceSuggestion {
  label: string;
  point: LatLng;
}

/** Ghana: results are kept inside the country. */
const GHANA_BBOX = '-3.26,4.74,1.19,11.17';

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: Record<string, string | undefined>;
};

function labelFor(p: Record<string, string | undefined>): string {
  const parts = [p.name, p.street, p.district, p.locality, p.city, p.state]
    .filter((x): x is string => Boolean(x && x.trim()));
  return Array.from(new Set(parts)).join(', ');
}

export async function searchPlaces(query: string, signal?: AbortSignal): Promise<PlaceSuggestion[]> {
  const q = query.trim();
  if (q.length < 3) return [];
  const url = `https://photon.komoot.io/api/?limit=5&lang=en&bbox=${GHANA_BBOX}&q=${encodeURIComponent(q)}`;
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('place search failed');
  const body = await response.json() as { features?: PhotonFeature[] };
  const seen = new Set<string>();
  const out: PlaceSuggestion[] = [];
  for (const f of body.features ?? []) {
    const [lng, lat] = f.geometry?.coordinates ?? [];
    const label = labelFor(f.properties ?? {});
    if (!label || !Number.isFinite(lat) || !Number.isFinite(lng) || seen.has(label)) continue;
    seen.add(label);
    out.push({ label, point: { latitude: Math.round(lat * 1e6) / 1e6, longitude: Math.round(lng * 1e6) / 1e6 } });
  }
  return out;
}

// Words in a written address that describe the way there rather than a place name.
const FILLER = /\b(behind|near|nearby|opposite|close to|next to|after|before|beside|by|around|across|from|the|a|an|at|of|in|on|off|filling station|fuel station|house no\.?|house|gate|blue|white|green|red|yellow|black|storey|building|flat|apartment|room|floor|first|second|third|left|right|turn|junction side|side|road side|street side)\b/gi;

/**
 * Turns a written address into short search phrases, best first:
 * "East Legon, behind the Shell filling station" → ["East Legon Shell", "East Legon"].
 */
export function addressQueries(address: string): string[] {
  const text = (address ?? '').replace(/\s+/g, ' ').trim();
  if (text.length < 3) return [];
  const cleaned = text.replace(/[(),;:/\\-]+/g, ' ').replace(FILLER, ' ').replace(/\s+/g, ' ').trim();
  const first = text.split(/[,;\n]/)[0].trim();
  return Array.from(new Set([cleaned, first].filter((q) => q.length >= 3))).slice(0, 2);
}
