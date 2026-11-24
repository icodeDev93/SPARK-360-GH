import { useId } from 'react';

/** GeoStella mark: globe ("Geo") with a gold guiding star ("Stella"). */
export function BrandMark({ className = 'h-9 w-9', tile = true }: { className?: string; tile?: boolean }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`bg-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3D6EF4" />
          <stop offset="1" stopColor="#1E44BC" />
        </linearGradient>
        <linearGradient id={`gold-${id}`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#FCD34D" />
          <stop offset="1" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
      {tile && <rect width="64" height="64" rx="15" fill={`url(#bg-${id})`} />}
      <g fill="none" stroke={tile ? '#fff' : 'currentColor'} strokeWidth="3.6" strokeLinecap="round">
        <circle cx="25.5" cy="39" r="17" />
        <ellipse cx="25.5" cy="39" rx="7.3" ry="17" />
        <path d="M8.5 39H42.5" />
      </g>
      <path d="M44.1 7.9Q46.3 17.2 55.6 19.4Q46.3 21.6 44.1 30.9Q41.9 21.6 32.6 19.4Q41.9 17.2 44.1 7.9Z" fill={`url(#gold-${id})`} />
    </svg>
  );
}
