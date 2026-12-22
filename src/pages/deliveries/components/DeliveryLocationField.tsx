import { lazy, Suspense, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useBusiness } from '@/contexts/BusinessContext';
import {
  formatLatLng,
  isShortMapsLink,
  mapsLink,
  parseGhanaPostCode,
  parseLocation,
  type LatLng,
} from '@/lib/deliveryLocation';
import { addressQueries, searchPlaces, type PlaceSuggestion } from '@/lib/placeSearch';

const PinMap = lazy(() => import('@/components/maps/PinMap'));

export interface DeliveryLocationValue {
  latitude: number | null;
  longitude: number | null;
  locationCode: string;
}

interface Props {
  value: DeliveryLocationValue;
  address: string;
  /** Used to offer the location of the last delivery to the same number. */
  customerPhone: string;
  /** address is only sent when a remembered location is used and no address was typed yet. */
  onChange: (next: Partial<DeliveryLocationValue & { address: string }>) => void;
}

interface Remembered {
  address: string;
  point: LatLng | null;
  locationCode: string;
  on: string;
}

const inputCls = 'w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-indigo-400 bg-white';

const looksLikeLinkOrCode = (text: string) =>
  /^https?:\/\//i.test(text.trim()) || parseLocation(text) !== null || parseGhanaPostCode(text) !== '';

const digits = (phone: string) => (phone ?? '').replace(/\D/g, '');

/**
 * Where on the map the delivery goes. Optional: the written address is still what is required.
 * The cashier can paste the location the customer sent on WhatsApp (or any Google Maps link), type a
 * GhanaPost GPS code, pick a suggested place, use the customer's last location, or tap the map.
 */
export default function DeliveryLocationField({ value, address, customerPhone, onChange }: Props) {
  const { activeBusinessId } = useBusiness();
  const point: LatLng | null = value.latitude != null && value.longitude != null
    ? { latitude: value.latitude, longitude: value.longitude }
    : null;
  const located = point !== null;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [suggestionSource, setSuggestionSource] = useState<'typed' | 'address'>('typed');
  const [focus, setFocus] = useState<LatLng | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [remembered, setRemembered] = useState<Remembered | null>(null);
  const [dismissed, setDismissed] = useState('');

  const setPoint = (p: LatLng | null) => {
    onChange({ latitude: p?.latitude ?? null, longitude: p?.longitude ?? null });
  };

  // Suggestions while typing in the search box (or, when it's empty and nothing is pinned yet,
  // from the written address). Waits for a pause in typing; older requests are cancelled.
  const typed = text.trim();
  const fromAddress = !typed && !located;
  const queryKey = typed && !looksLikeLinkOrCode(typed) ? `t:${typed}` : fromAddress ? `a:${address.trim()}` : '';
  useEffect(() => {
    if (!queryKey) { setSuggestions([]); return undefined; }
    const source = queryKey.startsWith('t:') ? 'typed' : 'address';
    const queries = source === 'typed' ? [queryKey.slice(2)] : addressQueries(queryKey.slice(2));
    if (queries.length === 0 || queries[0].length < 3) { setSuggestions([]); return undefined; }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        let found: PlaceSuggestion[] = [];
        for (const q of queries) {
          found = await searchPlaces(q, controller.signal);
          if (found.length > 0) break;
        }
        setSuggestionSource(source);
        setSuggestions(found);
      } catch {
        if (!controller.signal.aborted) setSuggestions([]);
      }
    }, source === 'typed' ? 400 : 900);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [queryKey]);

  // The last located delivery to this phone number, offered when nothing is pinned yet.
  const phoneKey = digits(customerPhone).slice(-9);
  useEffect(() => {
    if (!activeBusinessId || phoneKey.length < 9 || located || value.locationCode) { setRemembered(null); return undefined; }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const { data, error } = await api.rpc('delivery_last_location', { p_business: activeBusinessId, p_phone: phoneKey });
      if (cancelled || error) return;
      const row = (Array.isArray(data) ? data[0] : data) as
        { address: string; latitude: number | string | null; longitude: number | string | null; location_code: string; delivered_on: string } | undefined;
      if (!row) { setRemembered(null); return; }
      setRemembered({
        address: row.address,
        point: row.latitude != null && row.longitude != null ? { latitude: Number(row.latitude), longitude: Number(row.longitude) } : null,
        locationCode: row.location_code ?? '',
        on: row.delivered_on,
      });
    }, 500);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [activeBusinessId, phoneKey, located, value.locationCode]);

  const applyRemembered = (r: Remembered) => {
    onChange({
      latitude: r.point?.latitude ?? null,
      longitude: r.point?.longitude ?? null,
      locationCode: r.locationCode || value.locationCode,
      ...(address.trim() ? {} : { address: r.address }),
    });
    if (r.point) { setFocus(r.point); setShowMap(true); }
    setMessage('Last location used. Check it with the customer if they have moved.');
  };

  const handle = async (raw: string) => {
    const input = raw.trim();
    setMessage('');
    if (!input || busy) return;

    const code = parseGhanaPostCode(input);
    if (code) {
      onChange({ locationCode: code });
      setText('');
      setMessage(`GhanaPost GPS code ${code} added. Drop a pin too if you can, so the rider's map link is exact.`);
      return;
    }

    const parsed = parseLocation(input);
    if (parsed) {
      setPoint(parsed);
      setFocus(parsed);
      setText('');
      setShowMap(true);
      setMessage('Location added from the link.');
      return;
    }

    setBusy(true);
    try {
      if (isShortMapsLink(input)) {
        const { data, error } = await api.functions.invoke<{ latitude: number | null; longitude: number | null; placeName?: string }>(
          'resolve-map-link', { body: { url: input } },
        );
        if (!error && data?.latitude != null && data.longitude != null) {
          const p = { latitude: data.latitude, longitude: data.longitude };
          setPoint(p);
          setFocus(p);
          setText('');
          setShowMap(true);
          setMessage('Location added from the link.');
          return;
        }
        if (!error && data?.placeName) {
          setText(data.placeName);
          setMessage('The link names a place but not its position. Pick it from the list below.');
          return;
        }
        setMessage('No location could be read from that link. Tap the spot on the map instead.');
        setShowMap(true);
        return;
      }
      if (/^https?:\/\//i.test(input)) {
        setMessage('That link has no map position in it. Tap the spot on the map instead.');
        setShowMap(true);
        return;
      }
      const found = await searchPlaces(input);
      setSuggestionSource('typed');
      setSuggestions(found);
      if (found.length === 0) setMessage('No place found with that name. Tap the spot on the map instead.');
    } catch {
      setMessage('The place search isn\'t answering right now. Tap the spot on the map instead.');
      setShowMap(true);
    } finally {
      setBusy(false);
    }
  };

  const pickSuggestion = (s: PlaceSuggestion) => {
    setPoint(s.point);
    setFocus(s.point);
    setSuggestions([]);
    setText('');
    setShowMap(true);
    setMessage('Pinned near there. Drag the pin to the exact house if you know it.');
  };

  const mapOpen = showMap || located;
  const rememberedKey = remembered ? `${remembered.on}` : '';
  const showRemembered = remembered && !located && dismissed !== rememberedKey;

  return (
    <div className="space-y-2">
      {showRemembered && remembered && (
        <div className="rounded-xl border border-indigo-100 bg-indigo-50/70 p-3">
          <p className="text-xs font-semibold text-indigo-800 flex items-center gap-1.5">
            <i className="ri-history-line"></i>Delivered to this number before
            <span className="font-normal text-indigo-500">
              ({new Date(remembered.on).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })})
            </span>
          </p>
          <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">
            {remembered.address}{remembered.locationCode ? ` · ${remembered.locationCode}` : ''}
          </p>
          <div className="flex gap-2 mt-2">
            <button type="button" onClick={() => applyRemembered(remembered)} className="rounded-lg bg-indigo-600 hover:bg-indigo-700 px-3 py-1.5 text-xs font-bold text-white cursor-pointer">
              Use this location
            </button>
            <button type="button" onClick={() => setDismissed(rememberedKey)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer">
              Not this time
            </button>
          </div>
        </div>
      )}

      <div className="flex gap-2">
        <input
          value={text}
          onChange={(e) => { setText(e.target.value); setMessage(''); }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData('text');
            if (parseLocation(pasted) || isShortMapsLink(pasted) || parseGhanaPostCode(pasted)) {
              e.preventDefault();
              setText(pasted);
              void handle(pasted);
            }
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handle(text); } }}
          className={inputCls}
          placeholder="Search a place, or paste a WhatsApp location / Google Maps link / GhanaPost code"
          maxLength={500}
          aria-label="Find the delivery location"
          autoComplete="off"
        />
        <button
          type="button"
          onClick={() => { void handle(text); }}
          disabled={busy || !text.trim()}
          className="flex-shrink-0 rounded-lg border border-slate-200 px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
        >
          {busy ? <i className="ri-loader-4-line animate-spin"></i> : 'Find'}
        </button>
      </div>

      {message && <p className="text-xs text-slate-500">{message}</p>}

      {suggestions.length > 0 && (
        <div>
          <p className="text-[11px] font-semibold text-slate-400 mb-1">
            {suggestionSource === 'address' ? 'Places that match the address. Tap one to pin it:' : 'Tap a place to pin it:'}
          </p>
          <ul className="rounded-lg border border-slate-200 divide-y divide-slate-100 overflow-hidden">
            {suggestions.map((s) => (
              <li key={`${s.point.latitude},${s.point.longitude},${s.label}`}>
                <button type="button" onClick={() => pickSuggestion(s)} className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-indigo-50 cursor-pointer flex gap-2">
                  <i className="ri-map-pin-line text-indigo-500 mt-0.5"></i>
                  <span className="line-clamp-2">{s.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(point || value.locationCode) && (
        <div className="flex flex-wrap items-center gap-2">
          {point && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700">
              <i className="ri-map-pin-2-fill"></i>Pinned · {formatLatLng(point)}
              <a href={mapsLink({ ...value, address })} target="_blank" rel="noopener noreferrer" className="underline font-medium">View</a>
              <button type="button" onClick={() => setPoint(null)} className="ml-0.5 text-indigo-400 hover:text-indigo-700 cursor-pointer" aria-label="Remove the pin" title="Remove the pin">
                <i className="ri-close-line"></i>
              </button>
            </span>
          )}
          {value.locationCode && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
              <i className="ri-mail-line"></i>GhanaPost {value.locationCode}
              <button type="button" onClick={() => onChange({ locationCode: '' })} className="ml-0.5 text-emerald-400 hover:text-emerald-700 cursor-pointer" aria-label="Remove the GhanaPost code" title="Remove the GhanaPost code">
                <i className="ri-close-line"></i>
              </button>
            </span>
          )}
        </div>
      )}

      {mapOpen ? (
        <div className="space-y-1">
          <Suspense fallback={<div className="h-56 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center text-xs text-slate-400">Loading map…</div>}>
            <PinMap value={point} onChange={setPoint} focus={focus} />
          </Suspense>
          <p className="text-[11px] text-slate-400">Tap the map to drop the pin, or drag the pin to the exact spot.</p>
        </div>
      ) : (
        <button type="button" onClick={() => setShowMap(true)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer">
          <i className="ri-map-2-line"></i>Pick on the map
        </button>
      )}
    </div>
  );
}
