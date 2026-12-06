import { GeoStellaMark } from '../../../../src/components/brand/GeoStellaLogo';

/** The GeoStella mark, shared with the main app. `tile` shows it on the blue app-icon square. */
export function BrandMark({ className = 'h-9 w-9', tile = true }: { className?: string; tile?: boolean }) {
  return <GeoStellaMark className={className} variant={tile ? 'tile' : 'color'} />;
}
