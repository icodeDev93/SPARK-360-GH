import { useState, useEffect } from 'react';
import { api } from '@/lib/api';
import { useBusiness } from '@/contexts/BusinessContext';

export interface StockAlertItem {
  id: string; name: string; productCode: string; category: string;
  stock: number; reorder: number; image: string;
  severity: 'critical' | 'low' | 'warning';
}

const DISMISSED_KEY = 'bizzyapp_dismissed_alerts';

function getSeverity(stock: number, reorder: number): 'critical' | 'low' | 'warning' {
  if (stock === 0) return 'critical';
  const ratio = stock / reorder;
  if (ratio <= 0.3) return 'critical';
  if (ratio <= 0.6) return 'low';
  return 'warning';
}

function loadDismissed(): Set<string> {
  try {
    const stored = localStorage.getItem(DISMISSED_KEY);
    if (stored) return new Set(JSON.parse(stored) as string[]);
  } catch { /* ignore */ }
  return new Set();
}

export function useStockAlerts() {
  const { activeBusinessId } = useBusiness();
  const [allAlerts, setAllAlerts] = useState<StockAlertItem[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(loadDismissed);

  useEffect(() => {
    (async () => {
      if (!activeBusinessId) {
        setAllAlerts([]);
        return;
      }
      const { data: items, error } = await api
        .from('inventory')
        .select('product_code, product_name, category_name, current_stock, reorder_level, image_url, track_stock')
        .eq('business_id', activeBusinessId);

      if (error) return;

      const alerts: StockAlertItem[] = (items ?? [])
        // Made-to-order dishes have no stock to run low on.
        .filter((i) => i.track_stock !== false && i.current_stock <= i.reorder_level)
        .map((i) => ({
          id: i.product_code, name: i.product_name, productCode: i.product_code,
          category: i.category_name ?? '', stock: i.current_stock,
          reorder: i.reorder_level, image: i.image_url ?? '',
          severity: getSeverity(i.current_stock, i.reorder_level),
        }))
        .sort((a, b) => {
          const order = { critical: 0, low: 1, warning: 2 };
          return order[a.severity] - order[b.severity];
        });

      setAllAlerts(alerts);
    })();
  }, [activeBusinessId]);

  const activeAlerts = allAlerts.filter((a) => !dismissed.has(a.id));

  const dismissAlert = (id: string) => {
    setDismissed((prev) => {
      const next = new Set(prev); next.add(id);
      localStorage.setItem(DISMISSED_KEY, JSON.stringify([...next]));
      return next;
    });
  };

  const dismissAll = () => {
    const ids = allAlerts.map((a) => a.id);
    setDismissed((prev) => {
      const next = new Set([...prev, ...ids]);
      localStorage.setItem(DISMISSED_KEY, JSON.stringify([...next]));
      return next;
    });
  };

  const restoreAll = () => {
    setDismissed(new Set());
    localStorage.removeItem(DISMISSED_KEY);
  };

  return {
    allAlerts, activeAlerts, dismissAlert, dismissAll, restoreAll,
    criticalCount: activeAlerts.filter((a) => a.severity === 'critical').length,
    lowCount: activeAlerts.filter((a) => a.severity === 'low').length,
  };
}
