// Delivery locations: reading a position out of a pasted Google Maps / WhatsApp link, GhanaPost GPS
// codes, links that open Google Maps, and the WhatsApp message sent to the rider.
// Everything here is free: Google Maps and WhatsApp are opened through their public links.

export interface LatLng {
  latitude: number;
  longitude: number;
}

/** Accra, used to centre the map when nothing has been picked yet. */
export const DEFAULT_MAP_CENTRE: LatLng = { latitude: 5.6037, longitude: -0.187 };

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

function toLatLng(lat: string | number, lng: string | number): LatLng | null {
  const latitude = Number(lat);
  const longitude = Number(lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  if (latitude === 0 && longitude === 0) return null;
  return { latitude: round6(latitude), longitude: round6(longitude) };
}

const NUM = '(-?\\d{1,3}(?:\\.\\d+)?)';
const SEP = '\\s*(?:,|%2C)\\s*';

/**
 * Finds a map position in pasted text:
 *   - Google Maps links (…/place/…/@5.6,-0.18,17z, ?q=5.6,-0.18, !3d5.6!4d-0.18, ?query=, ?destination=)
 *   - the link WhatsApp gives for a shared location (maps.google.com/maps?q=5.6,-0.18)
 *   - geo:5.6,-0.18 and plain "5.6, -0.18"
 * Short links (maps.app.goo.gl/…) carry no position: see isShortMapsLink.
 */
export function parseLocation(text: string): LatLng | null {
  const value = (text ?? '').trim();
  if (!value) return null;
  let decoded = value;
  try { decoded = decodeURIComponent(value.replace(/\+/g, ' ')); } catch { /* keep as typed */ }

  const patterns = [
    // The exact place of a pin (more precise than the map centre after @).
    new RegExp(`!3d${NUM}!4d${NUM}`),
    new RegExp(`[?&](?:q|query|ll|destination|daddr|center|sll)=(?:loc:)?${NUM}${SEP}${NUM}`),
    new RegExp(`@${NUM},${NUM}`),
    new RegExp(`^geo:${NUM},${NUM}`),
    new RegExp(`^${NUM}${SEP}${NUM}$`),
  ];
  for (const source of [value, decoded]) {
    for (const re of patterns) {
      const match = re.exec(source);
      if (match) {
        const found = toLatLng(match[1], match[2]);
        if (found) return found;
      }
    }
  }
  return null;
}

/** maps.app.goo.gl/… and goo.gl/maps/… links, which only the server can open to find the position. */
export function isShortMapsLink(text: string): boolean {
  try {
    const url = new URL(text.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    return url.hostname === 'maps.app.goo.gl' || (url.hostname === 'goo.gl' && url.pathname.startsWith('/maps'));
  } catch {
    return false;
  }
}

/**
 * GhanaPost GPS digital address, e.g. "GA-123-4567" or "AK-0039-5028". Returned tidied up, or ''
 * when the text isn't one.
 */
export function parseGhanaPostCode(text: string): string {
  const match = /^\s*([A-Za-z]{2})\s*-?\s*(\d{3,4})\s*-?\s*(\d{4})\s*$/.exec(text ?? '');
  return match ? `${match[1].toUpperCase()}-${match[2]}-${match[3]}` : '';
}

export const formatLatLng = (p: LatLng) => `${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)}`;

interface Place {
  latitude: number | null;
  longitude: number | null;
  address: string;
  locationCode?: string;
}

/** Where the link should point: the pin when there is one, otherwise the written address (and GhanaPost code). */
function target(place: Place): string {
  if (place.latitude != null && place.longitude != null) return `${place.latitude},${place.longitude}`;
  return [place.address, place.locationCode].filter(Boolean).join(', ');
}

/** Opens the place in Google Maps (app on phones, website on computers). */
export function mapsLink(place: Place): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(target(place))}`;
}

/** Google Maps directions from where the phone is to the delivery. */
export function directionsLink(place: Place): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(target(place))}&travelmode=driving`;
}

/**
 * The number WhatsApp needs: country code and digits only. Ghana numbers written the local way
 * (024 123 4567) get 233 in front. Returns '' when it doesn't look like a phone number.
 */
export function whatsappNumber(phone: string): string {
  let digits = (phone ?? '').replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.length === 10 && digits.startsWith('0')) digits = `233${digits.slice(1)}`;
  else if (digits.length === 9 && /^[235]/.test(digits)) digits = `233${digits}`;
  digits = digits.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15 ? digits : '';
}

export interface DeliveryMessageInput extends Place {
  businessName?: string;
  receiptNo?: string;
  invoiceNo?: string;
  customerName: string;
  customerPhone: string;
  itemsSummary: string;
  notes: string;
}

/** The message the rider receives. *text* is bold in WhatsApp. */
export function deliveryMessage(d: DeliveryMessageInput): string {
  const ref = d.receiptNo || d.invoiceNo;
  const header = `*Delivery${d.businessName ? ` from ${d.businessName}` : ''}*${ref ? ` (${ref})` : ''}`;
  const lines = [
    `*Customer:* ${d.customerName}${d.customerPhone ? `, ${d.customerPhone}` : ''}`,
    d.itemsSummary && `*Items:* ${d.itemsSummary}`,
    `*Address:* ${d.address}`,
    d.locationCode && `*GhanaPost GPS:* ${d.locationCode}`,
    `*Map:* ${mapsLink(d)}`,
    d.notes && `*Notes:* ${d.notes}`,
  ].filter(Boolean);
  return `${header}\n\n${lines.join('\n')}`;
}

/** Opens WhatsApp with the message ready. Without a valid number, WhatsApp asks who to send it to. */
export function whatsappLink(phone: string, message: string): string {
  const number = whatsappNumber(phone);
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}
