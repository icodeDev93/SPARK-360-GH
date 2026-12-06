import { useId } from 'react';

/*
 * The GeoStella mark: a hexagon drawn by the letters G and S, with a gold guiding star in the gap at the top.
 * Used by the main app and the admin console. The same drawing is in public/brand/*.svg (favicon, emails,
 * branding files): change both together.
 *
 *   tile  – white letters on a rounded blue square (app icon, headers, small sizes)
 *   color – blue letters, no background (on white or light backgrounds)
 *   white – white letters, no background (on dark or blue backgrounds)
 */
export type GeoStellaMarkVariant = 'tile' | 'color' | 'white';

const LETTERS = [
  'M24.2 17.2 L11.5 24.5 V45.5 L28.6 55.4 V38.6 H19.5',
  'M52.5 27.2 V24.5 L39.8 17.2 V25.6 L52.5 34 V45.5 L35.4 55.4 V47',
];
const STAR = 'M32 4.5 L33.7 11.3 L40.5 13 L33.7 14.7 L32 21.5 L30.3 14.7 L23.5 13 L30.3 11.3 Z';

export function GeoStellaMark({
  className = 'w-10 h-10',
  variant = 'tile',
  title,
}: {
  className?: string;
  variant?: GeoStellaMarkVariant;
  /** Give a title when the mark stands alone as the brand name; otherwise it's decorative. */
  title?: string;
}) {
  const id = useId().replace(/:/g, '');
  const blue = `gs-blue-${id}`;
  const gold = `gs-gold-${id}`;
  const tile = variant === 'tile';
  const letters = (
    <>
      <g fill="none" stroke={variant === 'color' ? `url(#${blue})` : '#fff'} strokeWidth={tile ? 5.4 : 5} strokeMiterlimit={10}>
        {LETTERS.map((d) => <path key={d} d={d} />)}
      </g>
      <path d={STAR} fill={`url(#${gold})`} />
    </>
  );

  return (
    <svg viewBox="0 0 64 64" className={className} role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <defs>
        <linearGradient id={blue} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3d6ef4" />
          <stop offset="1" stopColor="#1e44bc" />
        </linearGradient>
        <linearGradient id={gold} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#fcd34d" />
          <stop offset="1" stopColor="#f59e0b" />
        </linearGradient>
      </defs>
      {tile ? (
        <>
          <rect width="64" height="64" rx="15" fill={`url(#${blue})`} />
          <g transform="translate(32 32.5) scale(0.86) translate(-32 -31.3)">{letters}</g>
        </>
      ) : letters}
    </svg>
  );
}
