import { useEffect, useMemo, useState } from 'react';

export const PAGE_SIZE = 25;

/**
 * Slice a list into pages. `resetKey` (e.g. the search text + filter) jumps back
 * to page 1 when it changes; the page is also clamped if the list shrinks.
 */
export function usePagination<T>(items: T[], resetKey: string, pageSize = PAGE_SIZE) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));

  useEffect(() => { setPage(1); }, [resetKey]);
  useEffect(() => { if (page > pageCount) setPage(pageCount); }, [page, pageCount]);

  const current = Math.min(page, pageCount);
  const pageItems = useMemo(() => items.slice((current - 1) * pageSize, current * pageSize), [items, current, pageSize]);

  return {
    page: current,
    pageCount,
    pageItems,
    total: items.length,
    from: items.length ? (current - 1) * pageSize + 1 : 0,
    to: Math.min(current * pageSize, items.length),
    setPage: (next: number) => {
      setPage(Math.min(Math.max(1, next), pageCount));
      window.scrollTo({ top: 0 });
    },
  };
}
