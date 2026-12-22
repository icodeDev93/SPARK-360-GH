import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { DEFAULT_MAP_CENTRE, type LatLng } from '@/lib/deliveryLocation';

interface PinMapProps {
  /** The pin, or null for none. */
  value: LatLng | null;
  /** Given: tapping the map or dragging the pin moves it. Left out: the map only shows the pin. */
  onChange?: (point: LatLng) => void;
  /** Moves the view here (e.g. a search result) without dropping a pin. */
  focus?: LatLng | null;
  className?: string;
}

// A pin drawn with CSS, so no marker images need to be bundled.
const pinIcon = L.divIcon({
  className: '',
  html: '<div style="width:30px;height:30px;border-radius:50% 50% 50% 0;background:#4f46e5;transform:rotate(-45deg);border:3px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,.35)"></div>',
  iconSize: [30, 30],
  iconAnchor: [15, 30],
});

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * A free OpenStreetMap map with one pin. Loaded only where a map is shown, so the till and other
 * pages don't carry the map code.
 */
export default function PinMap({ value, onChange, focus, className = 'h-56' }: PinMapProps) {
  const holder = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const editable = Boolean(onChange);

  // Create the map once.
  useEffect(() => {
    if (!holder.current) return undefined;
    const start = value ?? DEFAULT_MAP_CENTRE;
    const map = L.map(holder.current, {
      center: [start.latitude, start.longitude],
      zoom: value ? 16 : 12,
      scrollWheelZoom: editable,
      attributionControl: true,
    });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);
    if (editable) {
      map.on('click', (event: L.LeafletMouseEvent) => {
        onChangeRef.current?.({ latitude: round6(event.latlng.lat), longitude: round6(event.latlng.lng) });
      });
    }
    mapRef.current = map;
    // The map may be drawn inside a dialog that is still opening: measure again once it has settled.
    const timer = window.setTimeout(() => map.invalidateSize(), 150);
    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable]);

  // Keep the pin where the value says.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!value) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    const at: L.LatLngExpression = [value.latitude, value.longitude];
    if (!markerRef.current) {
      const marker = L.marker(at, { icon: pinIcon, draggable: editable, keyboard: false }).addTo(map);
      marker.on('dragend', () => {
        const p = marker.getLatLng();
        onChangeRef.current?.({ latitude: round6(p.lat), longitude: round6(p.lng) });
      });
      markerRef.current = marker;
    } else {
      markerRef.current.setLatLng(at);
    }
    if (!map.getBounds().contains(at)) map.setView(at, Math.max(map.getZoom(), 16));
  }, [value, editable]);

  useEffect(() => {
    if (focus && mapRef.current) mapRef.current.setView([focus.latitude, focus.longitude], 17);
  }, [focus]);

  return <div ref={holder} className={`relative isolate w-full rounded-xl border border-slate-200 overflow-hidden ${className}`} />;
}
