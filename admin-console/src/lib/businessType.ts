import type { BusinessType } from '@/types';

export const BUSINESS_TYPE_OPTIONS: { value: BusinessType; label: string; examples: string }[] = [
  { value: 'restaurant', label: 'Restaurant / Food', examples: 'Restaurants, chop bars, fast food, cafés, bakeries' },
  { value: 'general', label: 'Shop / General business', examples: 'Shops, supermarkets, pharmacies, wholesale and everything else' },
];

export function businessTypeLabel(type: string | null | undefined): string {
  return type === 'restaurant' ? 'Restaurant / Food' : 'Shop / General business';
}
