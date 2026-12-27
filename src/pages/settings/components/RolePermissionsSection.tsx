import { useState, useEffect, useCallback } from 'react';
import { useAuth, ALL_PERMISSIONS, NEVER_FOR_CASHIER, type DynamicPermissions } from '@/hooks/useAuth';
import { permissionLabel } from '@/lib/restaurantLabels';
import { api } from '@/lib/api';
import { writeLog } from '@/lib/activityLog';
import { useFeedbackModal } from '@/hooks/useFeedbackModal';
import { useBusiness } from '@/contexts/BusinessContext';
import { useCustomRoles, type CustomRole } from '@/hooks/useCustomRoles';
import { friendlyErrorMessage } from '@/lib/appErrors';

type ConfigRole = 'manager' | 'cashier';
/** A built-in level, or the id of a custom role. */
type Tab = ConfigRole | string;

const ROLE_META: Record<ConfigRole, { label: string; color: string; bg: string; icon: string; desc: string }> = {
  manager: {
    label: 'Manager',
    color: 'text-emerald-700',
    bg:    'bg-emerald-100',
    icon:  'ri-user-star-line',
    desc:  'Can oversee operations and view reports.',
  },
  cashier: {
    label: 'Attendant',
    color: 'text-amber-700',
    bg:    'bg-amber-100',
    icon:  'ri-user-line',
    desc:  'Front-line staff handling sales transactions.',
  },
};

/** Counter work only: such a role works like an attendant (one shop, can't delete records). Mirrors custom_role_level() in the database. */
const COUNTER_ONLY = ['pos', 'deliveries', 'sales-history', 'customers', 'credit', 'dashboard', 'kitchen'];
const levelFor = (perms: string[]): ConfigRole => perms.every((p) => COUNTER_ONLY.includes(p)) ? 'cashier' : 'manager';
const LEVEL_NOTE: Record<ConfigRole, string> = {
  cashier: 'Counter role: people with it work in one shop only and can’t delete records.',
  manager: 'People with this role can work in more than one shop and can delete records in the areas ticked.',
};

const permLabel = (key: string) => ALL_PERMISSIONS.find((p) => p.key === key)?.label ?? key;

function PermissionGrid({ level, perms, onToggle, readOnly, compact }: {
  level: ConfigRole; perms: string[]; onToggle: (key: string) => void; readOnly?: boolean; compact?: boolean;
}) {
  const { activeBusiness } = useBusiness();
  const isRestaurant = activeBusiness?.businessType === 'restaurant';
  return (
    <div className={`grid grid-cols-1 sm:grid-cols-2 ${compact ? 'gap-2' : 'gap-3 mb-6'}`}>
      {ALL_PERMISSIONS.filter((perm) => perm.key !== 'kitchen' || isRestaurant).map((perm) => {
        if (level === 'cashier' && NEVER_FOR_CASHIER.includes(perm.key)) {
          return (
            <div key={perm.key} className="flex items-center gap-3 p-3.5 rounded-xl border border-slate-100 bg-slate-50 select-none" title="Not available for attendants">
              <div className="w-5 h-5 flex-shrink-0 rounded flex items-center justify-center border-2 border-slate-200 bg-slate-100">
                <i className="ri-lock-line text-slate-400 text-[10px]"></i>
              </div>
              <div className="flex items-center gap-2.5 flex-1 min-w-0">
                <span className="w-8 h-8 flex items-center justify-center rounded-lg flex-shrink-0 bg-slate-100 text-slate-300">
                  <i className={`${perm.icon} text-sm`}></i>
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-slate-400">{permissionLabel(perm.key, perm.label, isRestaurant)}</span>
                  <span className="block text-[11px] text-slate-400">Not available for attendants</span>
                </span>
              </div>
            </div>
          );
        }
        const checked = perms.includes(perm.key);
        return (
          <button
            type="button"
            key={perm.key}
            disabled={readOnly}
            onClick={() => onToggle(perm.key)}
            aria-pressed={checked}
            className={`flex items-center gap-3 p-3.5 rounded-xl border text-left transition-all select-none ${readOnly ? 'cursor-default' : 'cursor-pointer'} ${
              checked ? 'bg-indigo-50 border-indigo-200' : 'bg-white border-slate-100 hover:border-slate-200'
            }`}
          >
            <span className={`w-5 h-5 flex-shrink-0 rounded flex items-center justify-center border-2 transition-all ${
              checked ? 'bg-indigo-600 border-indigo-600' : 'bg-white border-slate-300'
            }`}>
              {checked && <i className="ri-check-line text-white text-xs"></i>}
            </span>
            <span className={`w-8 h-8 flex items-center justify-center rounded-lg flex-shrink-0 ${
              checked ? 'bg-indigo-100 text-indigo-600' : 'bg-slate-100 text-slate-400'
            }`}>
              <i className={`${perm.icon} text-sm`}></i>
            </span>
            <span className={`text-sm font-semibold ${checked ? 'text-indigo-800' : 'text-slate-600'}`}>{permissionLabel(perm.key, perm.label, isRestaurant)}</span>
          </button>
        );
      })}
    </div>
  );
}

export default function RolePermissionsSection() {
  const { rolePermissions, currentUser } = useAuth();
  const { activeBusinessId } = useBusiness();
  const { showFeedback } = useFeedbackModal();
  const { roles: customRoles, reload: reloadRoles } = useCustomRoles(activeBusinessId);
  const isOwner = currentUser?.role === 'owner';

  const [activeTab, setActiveTab]     = useState<Tab>('manager');
  const [localPerms, setLocalPerms]   = useState<DynamicPermissions>(rolePermissions);
  const [saving, setSaving]           = useState(false);
  const [saved, setSaved]             = useState(false);
  const [error, setError]             = useState('');

  // Custom role being edited
  const [draftName, setDraftName]     = useState('');
  const [draftPerms, setDraftPerms]   = useState<string[]>([]);
  const [holders, setHolders]         = useState<Record<string, number>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);

  // New role dialog
  const [showNew, setShowNew]         = useState(false);
  const [newName, setNewName]         = useState('');
  const [newPerms, setNewPerms]       = useState<string[]>([]);
  const [newError, setNewError]       = useState('');

  const activeCustom: CustomRole | undefined = customRoles.find((r) => r.id === activeTab);
  const isBuiltIn = activeTab === 'manager' || activeTab === 'cashier';

  // Sync local state when real-time updates arrive from another owner
  useEffect(() => { setLocalPerms(rolePermissions); }, [rolePermissions]);

  // A deleted role (here or elsewhere) sends the screen back to Manager.
  useEffect(() => {
    if (!isBuiltIn && !activeCustom) setActiveTab('manager');
  }, [isBuiltIn, activeCustom]);

  // Load the role into the editor when it is opened or changed elsewhere.
  useEffect(() => {
    if (activeCustom) {
      setDraftName(activeCustom.name);
      setDraftPerms(activeCustom.permissions);
      setConfirmDelete(false);
      setError('');
    }
  }, [activeCustom]);

  const loadHolders = useCallback(async () => {
    if (!activeBusinessId) { setHolders({}); return; }
    const { data } = await api.from('business_users').select('custom_role_id')
      .eq('business_id', activeBusinessId).not('custom_role_id', 'is', null);
    const counts: Record<string, number> = {};
    for (const row of (data ?? []) as { custom_role_id: string }[]) counts[row.custom_role_id] = (counts[row.custom_role_id] ?? 0) + 1;
    setHolders(counts);
  }, [activeBusinessId]);
  useEffect(() => { void loadHolders(); }, [loadHolders, customRoles]);

  function toggleBuiltIn(permKey: string) {
    if (!isBuiltIn) return;
    const role = activeTab as ConfigRole;
    setLocalPerms((prev) => {
      const current = prev[role];
      const next = current.includes(permKey) ? current.filter((p) => p !== permKey) : [...current, permKey];
      return { ...prev, [role]: next };
    });
  }

  function toggleCustom(permKey: string) {
    setDraftPerms((prev) => prev.includes(permKey) ? prev.filter((p) => p !== permKey) : [...prev, permKey]);
  }

  async function handleSaveBuiltIn() {
    if (!activeBusinessId || !currentUser) {
      setError('Select an active business before saving permissions.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const { error: err } = await api
        .from('business_role_permissions')
        .upsert(
          [
            { business_id: activeBusinessId, role: 'manager', permissions: localPerms.manager, updated_at: new Date().toISOString(), updated_by: currentUser.id },
            { business_id: activeBusinessId, role: 'cashier', permissions: localPerms.cashier, updated_at: new Date().toISOString(), updated_by: currentUser.id },
          ],
          { onConflict: 'business_id,role' },
        );
      if (err) { setError(friendlyErrorMessage(err, 'The permissions could not be saved. Please try again.')); return; }
      const lines: string[] = [];
      (['manager', 'cashier'] as const).forEach((role) => {
        const prev = rolePermissions[role];
        const next = localPerms[role];
        const added   = next.filter((p) => !prev.includes(p));
        const removed = prev.filter((p) => !next.includes(p));
        if (added.length)   lines.push(`${ROLE_META[role].label}: granted [${added.join(', ')}]`);
        if (removed.length) lines.push(`${ROLE_META[role].label}: revoked [${removed.join(', ')}]`);
      });
      writeLog(currentUser, {
        category: 'settings', action: 'edit',
        description: lines.length ? `Updated role permissions — ${lines.join('; ')}` : 'Saved role permissions (no changes)',
      });
      setSaved(true);
      showFeedback({ title: 'Permissions Saved', message: 'Role permissions have been updated successfully.', buttonLabel: 'Continue' });
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(friendlyErrorMessage(err, 'The permissions could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  }

  const nameTaken = (name: string, exceptId?: string) =>
    customRoles.some((r) => r.id !== exceptId && r.name.trim().toLowerCase() === name.trim().toLowerCase())
    || ['owner', 'manager', 'attendant', 'cashier'].includes(name.trim().toLowerCase());

  async function handleCreate() {
    const name = newName.trim().replace(/\s+/g, ' ');
    if (!name) { setNewError('Give the role a name.'); return; }
    if (name.length > 40) { setNewError('Keep the name to 40 characters or fewer.'); return; }
    if (nameTaken(name)) { setNewError('That name is already used. Pick another.'); return; }
    const perms = newPerms;
    if (!perms.length) { setNewError('Tick at least one thing this role can access.'); return; }
    if (!activeBusinessId || !currentUser) { setNewError('Select an active business first.'); return; }
    setSaving(true);
    setNewError('');
    try {
      const { data, error: err } = await api.from('business_custom_roles')
        .insert({ business_id: activeBusinessId, name, base_role: levelFor(perms), permissions: perms })
        .select('id').single();
      if (err || !data) {
        setNewError(err && /duplicate|unique/i.test(err.message ?? '')
          ? 'That name is already used. Pick another.'
          : friendlyErrorMessage(err, 'The role could not be created. Please try again.'));
        return;
      }
      writeLog(currentUser, { category: 'settings', action: 'create', description: `Created role ${name} with access to [${perms.map(permLabel).join(', ')}]` });
      await reloadRoles();
      setActiveTab(data.id as string);
      setShowNew(false);
      setNewName('');
    } catch (err) {
      setNewError(friendlyErrorMessage(err, 'The role could not be created. Please try again.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveCustom() {
    if (!activeCustom || !currentUser) return;
    const name = draftName.trim().replace(/\s+/g, ' ');
    if (!name) { setError('Give the role a name.'); return; }
    if (name.length > 40) { setError('Keep the name to 40 characters or fewer.'); return; }
    if (nameTaken(name, activeCustom.id)) { setError('That name is already used. Pick another.'); return; }
    setSaving(true);
    setError('');
    try {
      const { error: err } = await api.from('business_custom_roles')
        .update({ name, permissions: draftPerms }).eq('id', activeCustom.id);
      if (err) {
        setError(/duplicate|unique/i.test(err.message ?? '')
          ? 'That name is already used. Pick another.'
          : friendlyErrorMessage(err, 'The role could not be saved. Please try again.'));
        return;
      }
      const added = draftPerms.filter((p) => !activeCustom.permissions.includes(p)).map(permLabel);
      const removed = activeCustom.permissions.filter((p) => !draftPerms.includes(p)).map(permLabel);
      const parts = [
        name !== activeCustom.name ? `renamed from ${activeCustom.name}` : '',
        added.length ? `granted [${added.join(', ')}]` : '',
        removed.length ? `revoked [${removed.join(', ')}]` : '',
      ].filter(Boolean);
      writeLog(currentUser, { category: 'settings', action: 'edit', description: `Updated role ${name}${parts.length ? ` — ${parts.join('; ')}` : ' (no changes)'}` });
      await reloadRoles();
      setSaved(true);
      showFeedback({ title: 'Role Saved', message: `Everyone with the ${name} role now has these permissions.`, buttonLabel: 'Continue' });
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(friendlyErrorMessage(err, 'The role could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteCustom() {
    if (!activeCustom || !currentUser) return;
    setSaving(true);
    setError('');
    try {
      const { error: err } = await api.from('business_custom_roles').delete().eq('id', activeCustom.id);
      if (err) { setError(friendlyErrorMessage(err, 'The role could not be deleted. Please try again.')); return; }
      writeLog(currentUser, { category: 'settings', action: 'delete', description: `Deleted role ${activeCustom.name}` });
      const level = activeCustom.baseRole;
      setActiveTab(level);
      await reloadRoles();
      showFeedback({ title: 'Role Deleted', message: `Anyone who had it now has the normal ${ROLE_META[level].label} permissions.`, buttonLabel: 'Continue' });
    } catch (err) {
      setError(friendlyErrorMessage(err, 'The role could not be deleted. Please try again.'));
    } finally {
      setSaving(false);
      setConfirmDelete(false);
    }
  }

  const tabButton = (key: string, label: string, icon: string, meta: { bg: string; color: string }, sub?: string) => {
    const isActive = activeTab === key;
    return (
      <button
        key={key}
        onClick={() => setActiveTab(key)}
        className={`flex items-center gap-2.5 px-4 py-2.5 rounded-xl border text-sm font-semibold transition-all cursor-pointer ${
          isActive ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'
        }`}
      >
        <span className={`w-6 h-6 flex items-center justify-center rounded-lg ${isActive ? 'bg-white/20' : meta.bg}`}>
          <i className={`${icon} text-xs ${isActive ? 'text-white' : meta.color}`}></i>
        </span>
        <span className="text-left leading-tight">
          {label}
          {sub && <span className={`block text-[10px] font-medium ${isActive ? 'text-white/75' : 'text-slate-400'}`}>{sub}</span>}
        </span>
      </button>
    );
  };

  const holderCount = activeCustom ? holders[activeCustom.id] ?? 0 : 0;

  return (
    <div>
      <div className="mb-6">
        <h2 className="text-slate-800 font-bold text-base">Role Permissions</h2>
        <p className="text-slate-400 text-sm mt-1">
          Choose which pages and features each role can access. Changes apply immediately to all logged-in users.
          {isOwner && ' Create your own roles, such as Storekeeper or Supervisor, for this business.'}
        </p>
      </div>

      {/* Role tabs */}
      <div className="flex flex-wrap gap-3 mb-6">
        {(Object.keys(ROLE_META) as ConfigRole[]).map((role) => tabButton(role, ROLE_META[role].label, ROLE_META[role].icon, ROLE_META[role]))}
        {customRoles.map((r) => tabButton(r.id, r.name, 'ri-shield-user-line', { bg: 'bg-violet-100', color: 'text-violet-700' }))}
        {isOwner && (
          <button
            onClick={() => { setShowNew(true); setNewName(''); setNewError(''); setNewPerms([]); }}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-dashed border-indigo-300 text-indigo-600 text-sm font-semibold hover:bg-indigo-50 cursor-pointer"
          >
            <i className="ri-add-line"></i>
            New role
          </button>
        )}
      </div>

      {isBuiltIn ? (
        <>
          <div className={`flex items-start gap-3 rounded-xl px-4 py-3 mb-6 ${ROLE_META[activeTab as ConfigRole].bg}`}>
            <i className={`${ROLE_META[activeTab as ConfigRole].icon} text-lg mt-0.5 ${ROLE_META[activeTab as ConfigRole].color}`}></i>
            <div>
              <p className={`text-sm font-semibold ${ROLE_META[activeTab as ConfigRole].color}`}>{ROLE_META[activeTab as ConfigRole].label}</p>
              <p className="text-slate-500 text-xs mt-0.5">{ROLE_META[activeTab as ConfigRole].desc}</p>
            </div>
          </div>
          <PermissionGrid level={activeTab as ConfigRole} perms={localPerms[activeTab as ConfigRole]} onToggle={toggleBuiltIn} />
        </>
      ) : activeCustom ? (
        <>
          <div className="rounded-xl px-4 py-3 mb-6 bg-violet-50 border border-violet-100">
            {isOwner ? (
              <label className="block">
                <span className="block text-xs font-semibold text-violet-800 mb-1">Role name</span>
                <input
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  maxLength={40}
                  className="w-full sm:max-w-xs border border-violet-200 rounded-lg px-3 py-2 text-sm text-slate-700 bg-white outline-none focus:border-violet-400"
                />
              </label>
            ) : (
              <p className="text-sm font-semibold text-violet-800">{activeCustom.name}</p>
            )}
            <p className="text-slate-500 text-xs mt-2">{LEVEL_NOTE[levelFor(draftPerms)]}</p>
            <p className="text-slate-500 text-xs mt-1">
              {holderCount === 0 ? 'Nobody has this role yet. Give it to someone in Users → Edit.' : `${holderCount} ${holderCount === 1 ? 'person has' : 'people have'} this role.`}
            </p>
          </div>
          <PermissionGrid level="manager" perms={draftPerms} onToggle={toggleCustom} readOnly={!isOwner} />
        </>
      ) : null}

      {/* Admin note */}
      <div className="flex items-start gap-2 bg-slate-50 border border-slate-100 rounded-xl px-4 py-3 mb-6 text-xs text-slate-400">
        <i className="ri-shield-check-line text-indigo-400 text-sm mt-0.5"></i>
        <span>
          <strong className="text-slate-500">Owner</strong> always has full access to all features and cannot be restricted.
          {' '}Anything you switch on or off for one person in Users → Edit still applies on top of their role.
        </span>
      </div>

      {error && (
        <div className="flex items-center gap-2 bg-red-50 border border-red-100 rounded-xl px-4 py-3 mb-4 text-sm text-red-600">
          <i className="ri-error-warning-line"></i>
          {error}
        </div>
      )}

      {isBuiltIn ? (
        <div className="flex justify-end">
          <button
            onClick={handleSaveBuiltIn}
            disabled={saving}
            className={`flex items-center gap-2 px-6 py-2.5 rounded-lg text-sm font-bold transition-all cursor-pointer disabled:opacity-60 ${
              saved ? 'bg-emerald-600 text-white' : 'bg-indigo-600 hover:bg-indigo-700 text-white'
            }`}
          >
            <i className={saved ? 'ri-checkbox-circle-fill' : saving ? 'ri-loader-4-line animate-spin' : 'ri-save-line'}></i>
            {saved ? 'Saved!' : saving ? 'Saving…' : 'Save Permissions'}
          </button>
        </div>
      ) : activeCustom && isOwner ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {confirmDelete ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-slate-600">
                Delete {activeCustom.name}?{holderCount > 0 && ` ${holderCount === 1 ? 'The person' : `The ${holderCount} people`} with it will get the normal ${ROLE_META[activeCustom.baseRole].label} permissions.`}
              </span>
              <button onClick={handleDeleteCustom} disabled={saving} className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-60">Delete</button>
              <button onClick={() => setConfirmDelete(false)} disabled={saving} className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 font-semibold cursor-pointer">Keep</button>
            </div>
          ) : (
            <button onClick={() => setConfirmDelete(true)} className="flex items-center gap-1.5 text-sm font-semibold text-red-600 hover:text-red-700 cursor-pointer">
              <i className="ri-delete-bin-line"></i>
              Delete role
            </button>
          )}
          <button
            onClick={handleSaveCustom}
            disabled={saving}
            className={`flex items-center gap-2 px-6 py-2.5 rounded-lg text-sm font-bold transition-all cursor-pointer disabled:opacity-60 ${
              saved ? 'bg-emerald-600 text-white' : 'bg-indigo-600 hover:bg-indigo-700 text-white'
            }`}
          >
            <i className={saved ? 'ri-checkbox-circle-fill' : saving ? 'ri-loader-4-line animate-spin' : 'ri-save-line'}></i>
            {saved ? 'Saved!' : saving ? 'Saving…' : 'Save Role'}
          </button>
        </div>
      ) : null}

      {/* New role dialog */}
      {showNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4" onKeyDown={(e) => { if (e.key === 'Escape') setShowNew(false); }}>
          <div className="bg-white rounded-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
              <div>
                <h3 className="text-slate-800 font-bold text-base">New role</h3>
                <p className="text-slate-400 text-xs mt-0.5">For this business only</p>
              </div>
              <button aria-label="Close" onClick={() => setShowNew(false)} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-400 cursor-pointer">
                <i className="ri-close-line text-lg"></i>
              </button>
            </div>
            <div className="px-6 py-5 space-y-5 overflow-y-auto flex-1">
              <label className="block">
                <span className="block text-sm font-semibold text-slate-700 mb-1.5">Role name</span>
                <input
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void handleCreate(); }}
                  maxLength={40}
                  placeholder="e.g. Storekeeper, Supervisor, Waiter"
                  className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400"
                />
              </label>
              <fieldset>
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                  <legend className="text-sm font-semibold text-slate-700">What this role can access</legend>
                  <span className="flex items-center gap-3 text-xs">
                    <span className="text-slate-400">{newPerms.length} selected</span>
                    {(['cashier', 'manager'] as ConfigRole[]).map((level) => (
                      <button key={level} type="button" className="font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
                        onClick={() => { setNewPerms([...(localPerms[level] ?? [])]); setNewError(''); }}>
                        Copy {ROLE_META[level].label}
                      </button>
                    ))}
                    {newPerms.length > 0 && (
                      <button type="button" className="font-semibold text-slate-500 hover:text-slate-700 cursor-pointer" onClick={() => setNewPerms([])}>Clear</button>
                    )}
                  </span>
                </div>
                <PermissionGrid
                  compact
                  level="manager"
                  perms={newPerms}
                  onToggle={(key) => { setNewPerms((prev) => prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]); setNewError(''); }}
                />
                {newPerms.length > 0 && <p className="text-xs text-slate-400 mt-2">{LEVEL_NOTE[levelFor(newPerms)]}</p>}
              </fieldset>
              {newError && <p className="text-sm text-red-600">{newError}</p>}
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-slate-100">
              <button onClick={() => setShowNew(false)} className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 cursor-pointer">Cancel</button>
              <button onClick={() => void handleCreate()} disabled={saving} className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold cursor-pointer disabled:opacity-60">
                {saving ? 'Creating…' : 'Create role'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
