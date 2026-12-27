// Restaurants use their own words for a few pages. The page addresses and permission keys stay the
// same; only the names people see change. Shops keep the usual names.

/** Page names for restaurants, by page address. */
const RESTAURANT_PAGE_LABELS: Record<string, string> = {
  '/pos': 'Orders',
  '/credit': 'Payment on Delivery',
  '/inventory': 'Menu & Stock',
};

/** Access (permission) names for restaurants, by permission key. */
const RESTAURANT_PERMISSION_LABELS: Record<string, string> = {
  pos: 'Orders',
  credit: 'Payment on Delivery',
};

export const pageLabel = (path: string, label: string, isRestaurant: boolean) =>
  (isRestaurant ? RESTAURANT_PAGE_LABELS[path] ?? label : label);

export const permissionLabel = (key: string, label: string, isRestaurant: boolean) =>
  (isRestaurant ? RESTAURANT_PERMISSION_LABELS[key] ?? label : label);
