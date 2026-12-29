// Access levels and extra rights. A permission list keeps each page's key, and a page's level is
// written as extra keys next to it (mirrors the database's has_business_permission):
//   No access  -> nothing
//   View only  -> 'inventory'
//   Add & edit -> 'inventory', 'inventory.edit'
//   Full       -> 'inventory', 'inventory.edit', 'inventory.delete'

export const LEVEL_PAGES = ['inventory', 'customers', 'expenses', 'purchases', 'deliveries'] as const;
export type LevelPage = (typeof LEVEL_PAGES)[number];
export type AccessLevel = 'none' | 'view' | 'edit' | 'full';

export const ACCESS_LEVELS: { level: AccessLevel; label: string; hint: string }[] = [
  { level: 'none', label: 'No access',  hint: 'Can’t open this page' },
  { level: 'view', label: 'View only',  hint: 'Can look, can’t change anything' },
  { level: 'edit', label: 'Add & edit', hint: 'Can add and change records, can’t delete' },
  { level: 'full', label: 'Full',       hint: 'Can add, change and delete' },
];

/** Rights that cut across pages. Approving a request carries it out, so 'approve' needs 'void-sales'. */
export const EXTRA_PERMISSIONS = [
  { key: 'export',     label: 'Export & download', icon: 'ri-download-2-line',  desc: 'CSV and PDF files, and printed reports and lists' },
  { key: 'void-sales', label: 'Refunds & returns', icon: 'ri-refund-2-line',    desc: 'Refund a sale, return items or delete a sale, always with a reason. Managers and owners only: everyone else asks for approval.' },
  { key: 'approve',    label: 'Approve refunds & returns',  icon: 'ri-checkbox-multiple-line', desc: 'Approve or decline refund and return requests from attendants. Comes with Refunds & returns.' },
] as const;

/** The most an attendant-level role can have; the database never lets attendants change stock, expenses or purchases, or delete. */
export const ATTENDANT_MAX_LEVEL: Record<LevelPage, AccessLevel> = {
  inventory: 'view',
  customers: 'edit',
  expenses:  'view',
  purchases: 'view',
  deliveries: 'edit',
};

const RANK: Record<AccessLevel, number> = { none: 0, view: 1, edit: 2, full: 3 };

export const isLevelPage = (key: string): key is LevelPage => (LEVEL_PAGES as readonly string[]).includes(key);

export function levelAllowed(page: LevelPage, level: AccessLevel, attendant: boolean): boolean {
  return !attendant || RANK[level] <= RANK[ATTENDANT_MAX_LEVEL[page]];
}

export function levelOf(has: (key: string) => boolean, page: LevelPage): AccessLevel {
  if (!has(page)) return 'none';
  if (!has(`${page}.edit`)) return 'view';
  return has(`${page}.delete`) ? 'full' : 'edit';
}

/** The keys to switch on and off to put a page at a level. */
export function levelChanges(page: LevelPage, level: AccessLevel): Record<string, boolean> {
  return {
    [page]: RANK[level] >= RANK.view,
    [`${page}.edit`]: RANK[level] >= RANK.edit,
    [`${page}.delete`]: level === 'full',
  };
}

/** Keeps Approve tied to Refunds & returns. */
export function withDependencies(changes: Record<string, boolean>): Record<string, boolean> {
  const next = { ...changes };
  if (next.approve === true) next['void-sales'] = true;
  if (next['void-sales'] === false) next.approve = false;
  return next;
}

/** Applies on/off changes to a plain permission list (a role's list). */
export function applyToList(perms: string[], changes: Record<string, boolean>): string[] {
  const set = new Set(perms);
  for (const [key, on] of Object.entries(changes)) {
    if (on) set.add(key); else set.delete(key);
  }
  return [...set].sort();
}

const LEVEL_SUFFIX_LABEL: Record<string, string> = { edit: 'add & edit', delete: 'delete' };

/** Readable name for any permission key, for the Activity Log. */
export function accessKeyLabel(key: string, pageLabel: (page: string) => string): string {
  const extra = EXTRA_PERMISSIONS.find((p) => p.key === key);
  if (extra) return extra.label;
  const [page, suffix] = key.split('.');
  if (suffix) return `${pageLabel(page)}: ${LEVEL_SUFFIX_LABEL[suffix] ?? suffix}`;
  return pageLabel(key);
}
