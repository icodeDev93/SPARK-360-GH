// Opens a short Google Maps link (maps.app.goo.gl/…) to find the place it points to. The browser
// can't do this itself (Google doesn't allow it across sites). Only Google's short-link hosts are
// ever contacted, and only the address they redirect to is read: no page is downloaded.
import { HttpError, readJson, rateLimit, send } from './http.js';
import { requireUser } from './tokens.js';

const SHORT_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl']);
const MAX_HOPS = 4;

const NUM = '(-?\\d{1,3}(?:\\.\\d+)?)';
const SEP = '\\s*(?:,|%2C)\\s*';
const PATTERNS = [
  new RegExp(`!3d${NUM}!4d${NUM}`),
  new RegExp(`[?&](?:q|query|ll|destination|daddr|center|sll)=(?:loc:)?${NUM}${SEP}${NUM}`),
  new RegExp(`@${NUM},${NUM}`),
];

function findPoint(text) {
  for (const re of PATTERNS) {
    const match = re.exec(text);
    if (!match) continue;
    const latitude = Number(match[1]);
    const longitude = Number(match[2]);
    if (Number.isFinite(latitude) && Number.isFinite(longitude)
      && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && !(latitude === 0 && longitude === 0)) {
      return { latitude: Math.round(latitude * 1e6) / 1e6, longitude: Math.round(longitude * 1e6) / 1e6 };
    }
  }
  return null;
}

/** A place name in the link (…/maps/place/Name/… or ?q=Name), used when there is no position. */
function findPlaceName(url) {
  const place = /\/maps\/place\/([^/@?]+)/.exec(url.pathname);
  const raw = place ? place[1] : (url.searchParams.get('q') || url.searchParams.get('query') || '');
  return decodeURIComponent(raw.replace(/\+/g, ' ')).trim().slice(0, 200);
}

function isShortLink(url) {
  return url.protocol === 'https:' && SHORT_HOSTS.has(url.hostname)
    && (url.hostname === 'maps.app.goo.gl' || url.pathname.startsWith('/maps'));
}

async function resolveMapLink(req, res) {
  const user = await requireUser(req);
  rateLimit(`maps-resolve:${user.id}`, 40, 600);
  const body = await readJson(req, 4 * 1024);

  let url;
  try { url = new URL(String(body?.url ?? '').trim()); } catch { url = null; }
  if (url && url.protocol === 'http:') url.protocol = 'https:';
  if (!url || !isShortLink(url)) throw new HttpError(400, 'That is not a Google Maps link.');

  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    let response;
    try {
      response = await fetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(6000) });
    } catch {
      throw new HttpError(502, 'Google Maps did not answer. Check the link or drop the pin on the map instead.', 'maps_unreachable');
    }
    response.body?.cancel().catch(() => {});
    const location = response.headers.get('location');
    if (response.status < 300 || response.status >= 400 || !location) break;

    let next;
    try { next = new URL(location, url); } catch { break; }
    const point = findPoint(next.href) ?? findPoint(decodeURIComponent(next.href));
    if (point) return send(req, res, 200, { ...point, placeName: findPlaceName(next) });
    if (isShortLink(next)) { url = next; continue; }
    // A full Google Maps address without a position: pass back the place name so it can be searched.
    const placeName = findPlaceName(next);
    if (placeName) return send(req, res, 200, { latitude: null, longitude: null, placeName });
    break;
  }
  throw new HttpError(422, 'No location could be read from that link. Drop the pin on the map instead.', 'no_location');
}

export const mapsRoutes = {
  'POST /api/functions/resolve-map-link': resolveMapLink,
};
