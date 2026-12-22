import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { reportAppError } from '@/lib/appErrors';

/** A named set of permissions an owner made for one business. It sits on the Manager or Attendant level. */
export interface CustomRole {
  id: string;
  name: string;
  baseRole: 'manager' | 'cashier';
  permissions: string[];
}

type Row = { id: string; name: string; base_role: string; permissions: string[] | null };

export const toCustomRole = (r: Row): CustomRole => ({
  id: r.id,
  name: r.name,
  baseRole: r.base_role === 'cashier' ? 'cashier' : 'manager',
  permissions: r.permissions ?? [],
});

/** The custom roles of one business, kept up to date while the screen is open. */
export function useCustomRoles(businessId: string | null | undefined) {
  const [roles, setRoles] = useState<CustomRole[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!businessId) { setRoles([]); setLoading(false); return; }
    const { data, error } = await api
      .from('business_custom_roles')
      .select('id, name, base_role, permissions')
      .eq('business_id', businessId)
      .order('name');
    if (error) {
      reportAppError('Custom roles could not be loaded', error, { level: 'warning' });
    } else {
      setRoles(((data ?? []) as Row[]).map(toCustomRole));
    }
    setLoading(false);
  }, [businessId]);

  useEffect(() => {
    setLoading(true);
    void reload();
    if (!businessId) return undefined;
    const channel = api
      .channel(`custom_roles_${businessId}`)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'business_custom_roles', filter: `business_id=eq.${businessId}` },
        () => { void reload(); })
      .subscribe();
    return () => { api.removeChannel(channel); };
  }, [businessId, reload]);

  return { roles, loading, reload };
}
