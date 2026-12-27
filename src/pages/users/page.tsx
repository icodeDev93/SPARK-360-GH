import RowActions from '@/components/ui/RowActions';
import { useState, useEffect } from 'react';
import AppLayout from '@/components/feature/AppLayout';
import type { UserRole, PermissionOverrides } from '@/hooks/useAuth';
import { ROLE_LABELS, ALL_PERMISSIONS, NEVER_FOR_CASHIER, useAuth } from '@/hooks/useAuth';
import { permissionLabel } from '@/lib/restaurantLabels';
import { api } from '@/lib/api';
import PasswordInput from '@/components/ui/PasswordInput';
import { writeLog, diffFields } from '@/lib/activityLog';
import { sanitizeEmail, sanitizeText } from '@/lib/sanitize';
import { useFeedbackModal } from '@/hooks/useFeedbackModal';
import { useBusiness } from '@/contexts/BusinessContext';
import { friendlyErrorMessage, reportAppError } from '@/lib/appErrors';
import { useCustomRoles } from '@/hooks/useCustomRoles';

interface AppUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  initials: string;
  avatarColor: string;
  avatarUrl: string | null;
  status: 'Active' | 'Inactive';
  primaryBusinessId: string | null;
  permissionOverrides: PermissionOverrides;
  /** Custom role held in the business being viewed. */
  customRoleId: string | null;
}

function getInitials(name: string) {
  return name.trim().split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}

function mapRow(r: Record<string, unknown>, membershipRole?: UserRole, membershipOverrides?: PermissionOverrides, customRoleId?: string | null): AppUser {
  const raw = membershipOverrides ?? r.permission_overrides as PermissionOverrides | null | undefined;
  const name = (r.name as string) ?? '';
  const role = membershipRole ?? r.role as UserRole;
  return {
    id:                  r.id as string,
    name,
    email:               r.email as string,
    role,
    initials:            (r.initials as string | null | undefined)?.trim() || getInitials(name) || 'US',
    avatarColor:         (r.avatar_color as string | null | undefined)?.trim()
      || (role === 'manager' ? 'bg-emerald-600' : role === 'cashier' ? 'bg-amber-600' : 'bg-indigo-600'),
    avatarUrl:           (r.avatar_url as string | null | undefined) ?? null,
    status:              (r.status as 'Active' | 'Inactive') ?? 'Active',
    primaryBusinessId:   (r.primary_business_id as string | null) ?? null,
    permissionOverrides: { granted: raw?.granted ?? [], revoked: raw?.revoked ?? [] },
    customRoleId:        customRoleId ?? null,
  };
}

const EMPTY_OVERRIDES: PermissionOverrides = { granted: [], revoked: [] };

const EMPTY_FORM = {
  name: '', email: '', role: 'cashier' as UserRole,
  status: 'Active' as 'Active' | 'Inactive',
  password: '', confirmPassword: '',
  businessId: '',
  customRoleId: null as string | null,
  overrides: EMPTY_OVERRIDES,
};

function hasCustomOverrides(o: PermissionOverrides) {
  return o.granted.length > 0 || o.revoked.length > 0;
}

export default function UsersPage() {
  const { rolePermissions, currentUser } = useAuth();
  const { businesses, activeBusinessId, activeBusiness } = useBusiness();
  const { showFeedback } = useFeedbackModal();
  const [users, setUsers]           = useState<AppUser[]>([]);
  const [loading, setLoading]       = useState(true);
  const [saving, setSaving]         = useState(false);
  const [formError, setFormError]   = useState('');
  const [showForm, setShowForm]     = useState(false);
  const [addingExisting, setAddingExisting] = useState(false);
  const [editTarget, setEditTarget] = useState<AppUser | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [removeOthers, setRemoveOthers] = useState<string[] | null>(null);
  const [removing, setRemoving] = useState<'business' | 'account' | null>(null);
  const [form, setForm]             = useState(EMPTY_FORM);
  const [errors, setErrors]         = useState<Record<string, string>>({});
  const [search, setSearch]         = useState('');
  const [roleFilter, setRoleFilter] = useState<'All' | UserRole>('All');
  const [pendingInvites, setPendingInvites] = useState<Set<string>>(new Set());
  const [resendingId, setResendingId] = useState<string | null>(null);
  const activeBusinesses = businesses.filter((business) => business.status === 'active');
  const mainOwnerId = businesses.find((business) => business.id === activeBusinessId)?.ownerId ?? null;
  const isMainOwner = Boolean(currentUser && currentUser.id === mainOwnerId);
  const { roles: customRoles } = useCustomRoles(activeBusinessId);
  const canUseCustomRoles = currentUser?.role === 'owner';
  const formCustomRole = customRoles.find((r) => r.id === form.customRoleId) ?? null;

  useEffect(() => {
    (async () => {
      if (!activeBusinessId) {
        setUsers([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      const business = businesses.find((item) => item.id === activeBusinessId);
      const { data: memberships, error: membershipError } = await api
        .from('business_users')
        .select('user_id, role, permission_overrides, custom_role_id')
        .eq('business_id', activeBusinessId);
      if (membershipError) {
        setFormError(membershipError.message);
        reportAppError('Users could not be loaded', membershipError);
        setLoading(false);
        return;
      }
      const profileIds = [...new Set([
        ...(memberships ?? []).map((membership) => membership.user_id),
        ...(business?.ownerId ? [business.ownerId] : []),
      ])];
      if (!profileIds.length) {
        setUsers([]);
        setLoading(false);
        return;
      }
      const { data, error } = await api.from('profiles').select('*').in('id', profileIds).order('name');
      if (error) reportAppError('User profiles could not be loaded', error);
      if (!error && data) {
        const membershipByUser = new Map<string, { role?: string; permission_overrides?: unknown; custom_role_id?: string | null }>(
          (memberships ?? []).map((membership: { user_id: string; role?: string; permission_overrides?: unknown; custom_role_id?: string | null }) => [membership.user_id, membership]),
        );
        setUsers(data.map((profile) => mapRow(
          profile,
          profile.id === business?.ownerId ? 'owner' : membershipByUser.get(profile.id)?.role as UserRole | undefined,
          membershipByUser.get(profile.id)?.permission_overrides as PermissionOverrides | undefined,
          membershipByUser.get(profile.id)?.custom_role_id ?? null,
        )));
        // Staff who were invited by email but haven't set their password yet.
        const { data: pending } = await api.rpc('pending_invite_user_ids', { user_ids: profileIds });
        setPendingInvites(new Set(((pending ?? []) as unknown[])
          .map((row) => (typeof row === 'string' ? row : (row as { pending_invite_user_ids?: string }).pending_invite_user_ids ?? ''))
          .filter(Boolean)));
      }
      setLoading(false);
    })();
  }, [activeBusinessId, businesses]);

  const openAdd  = () => {
    setAddingExisting(false);
    setEditTarget(null);
    setForm({ ...EMPTY_FORM, businessId: activeBusinesses.some((business) => business.id === activeBusinessId) ? activeBusinessId ?? '' : activeBusinesses[0]?.id ?? '' });
    setErrors({});
    setFormError('');
    setShowForm(true);
  };
  const openAddExisting = () => {
    setAddingExisting(true);
    setEditTarget(null);
    setForm({ ...EMPTY_FORM, role: 'cashier', businessId: activeBusinessId ?? activeBusinesses[0]?.id ?? '' });
    setErrors({});
    setFormError('');
    setShowForm(true);
  };
  const openEdit = (u: AppUser) => {
    setEditTarget(u);
    setForm({
      name: u.name, email: u.email, role: u.role, status: u.status,
      customRoleId: u.customRoleId,
      password: '', confirmPassword: '',
      businessId: u.role === 'owner' ? '' : activeBusinessId ?? u.primaryBusinessId ?? '',
      overrides: { granted: [...u.permissionOverrides.granted], revoked: [...u.permissionOverrides.revoked] },
    });
    setErrors({}); setFormError(''); setShowForm(true);
  };
  const closeForm = () => { setShowForm(false); setEditTarget(null); setAddingExisting(false); setSaving(false); };

  // When role changes in form, clear overrides so they start fresh for the new role
  function handleRoleChange(value: string) {
    const custom = value.startsWith('custom:') ? customRoles.find((r) => r.id === value.slice(7)) : undefined;
    const newRole: UserRole = custom ? custom.baseRole : value as UserRole;
    setForm((p) => ({
      ...p,
      role: newRole,
      customRoleId: custom?.id ?? null,
      businessId: newRole !== 'owner'
        ? (activeBusinesses.some((business) => business.id === p.businessId)
            ? p.businessId
            : activeBusinesses.some((business) => business.id === activeBusinessId)
              ? activeBusinessId ?? ''
              : activeBusinesses[0]?.id ?? '')
        : '',
      overrides: EMPTY_OVERRIDES,
    }));
  }

  // Toggle a permission override for the user being edited
  function togglePermission(key: string) {
    const rolePerms = form.role === 'owner'
      ? (ALL_PERMISSIONS.map((p) => p.key) as string[])
      : formCustomRole?.permissions ?? (rolePermissions[form.role as 'manager' | 'cashier'] ?? []);
    const roleHas = rolePerms.includes(key);

    setForm((prev) => {
      const { granted, revoked } = prev.overrides;
      if (roleHas) {
        // Role provides this — toggle revoke
        return revoked.includes(key)
          ? { ...prev, overrides: { granted, revoked: revoked.filter((p) => p !== key) } }
          : { ...prev, overrides: { granted, revoked: [...revoked, key] } };
      } else {
        // Role doesn't provide this — toggle custom grant
        return granted.includes(key)
          ? { ...prev, overrides: { granted: granted.filter((p) => p !== key), revoked } }
          : { ...prev, overrides: { granted: [...granted, key], revoked } };
      }
    });
  }

  function getPermState(key: string): 'role' | 'custom' | 'revoked' | 'none' {
    if (form.role === 'owner') return 'role';
    const rolePerms = formCustomRole?.permissions ?? rolePermissions[form.role as 'manager' | 'cashier'] ?? [];
    const { granted, revoked } = form.overrides;
    if (revoked.includes(key)) return 'revoked';
    if (granted.includes(key)) return 'custom';
    if (rolePerms.includes(key)) return 'role';
    return 'none';
  }

  const validate = () => {
    const e: Record<string, string> = {};
    if (!addingExisting && !form.name.trim()) e.name = 'Name is required';
    if (!form.email.trim()) e.email = 'Email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) e.email = 'Invalid email address';
    if (form.role !== 'owner' && !form.businessId) e.businessId = 'Business is required for managers and attendants';
    if (form.role !== 'owner' && form.businessId && !activeBusinesses.some((business) => business.id === form.businessId)) {
      e.businessId = 'Select an active business';
    }
    // New users set their own password from the invite email; owners can still
    // set one when editing an existing user.
    if (editTarget && form.password) {
      if (form.password.length < 10) e.password = 'Minimum 10 characters';
      if (form.password !== form.confirmPassword) e.confirmPassword = 'Passwords do not match';
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSave = async () => {
    if (!validate()) return;
    setSaving(true);
    setFormError('');

    try {
      if (addingExisting) {
        const cleanEmail = sanitizeEmail(form.email);
        const { data, error } = await api.functions.invoke('add-existing-user', {
          body: {
            email: cleanEmail,
            businessId: form.businessId,
            role: form.role,
            permissionOverrides: form.overrides,
            customRoleId: form.role === 'owner' ? null : form.customRoleId,
          },
        });
        let functionMessage = (data as { error?: string } | null)?.error;
        if (!functionMessage && error && 'context' in error && error.context instanceof Response) {
          const responseBody = await error.context.clone().json().catch(() => null) as { error?: string } | null;
          functionMessage = responseBody?.error;
        }
        if (error || functionMessage) {
          setFormError(functionMessage ?? error?.message ?? 'Unable to add the existing user.');
          return;
        }
        const result = data as { profile?: Record<string, unknown>; role?: UserRole; permissionOverrides?: PermissionOverrides } | null;
        if (!result?.profile) { setFormError('The existing user was added, but no profile was returned.'); return; }
        const addedUser = mapRow(result.profile, result.role ?? form.role, result.permissionOverrides ?? form.overrides, form.customRoleId);
        if (form.businessId === activeBusinessId) {
          setUsers((prev) => [...prev.filter((user) => user.id !== addedUser.id), addedUser].sort((a, b) => a.name.localeCompare(b.name)));
        }
        if (currentUser) {
          writeLog(currentUser, { category: 'users', action: 'create', description: `Added existing user ${addedUser.name} to the selected business as ${ROLE_LABELS[addedUser.role].label}` });
        }
        showFeedback({ title: 'Existing User Added', message: `${addedUser.name} now has access to this business.`, buttonLabel: 'Continue' });
      } else if (editTarget) {
        const cleanName = sanitizeText(form.name);
        const cleanEmail = sanitizeEmail(form.email);
        const initials = getInitials(cleanName);
        const overridesToSave = form.role === 'owner' ? EMPTY_OVERRIDES : form.overrides;

        let updatedProfile: Record<string, unknown> | undefined;

        const { data, error } = await api.functions.invoke('update-user', {
          body: {
            userId: editTarget.id,
            name: cleanName,
            role: form.role,
            status: form.status,
            permissionOverrides: overridesToSave,
            businessId: form.role === 'owner' ? null : form.businessId,
            customRoleId: form.role === 'owner' ? null : form.customRoleId,
            fromBusinessId: activeBusinessId,
            ...(form.password ? { password: form.password } : {}),
          },
        });
        if (error || (data as { error?: string } | null)?.error) {
          let functionMessage = (data as { error?: string } | null)?.error;
          if (!functionMessage && error && 'context' in error && error.context instanceof Response) {
            const responseBody = await error.context.clone().json().catch(() => null) as { error?: string } | null;
            functionMessage = responseBody?.error;
          }
          setFormError(functionMessage ?? friendlyErrorMessage(error, 'The changes could not be saved. Please try again.'));
          return;
        }
        updatedProfile = (data as { profile?: Record<string, unknown> } | null)?.profile;
        if (!updatedProfile) { setFormError('The changes could not be confirmed. Refresh the page to check them.'); return; }

        if (currentUser) {
          const changes = diffFields(
            { name: editTarget.name, role: editTarget.role, status: editTarget.status },
            { name: cleanName,       role: form.role,       status: form.status },
            { name: 'Name', role: 'Role', status: 'Status' },
          );
          const overrideChanged =
            JSON.stringify(editTarget.permissionOverrides) !== JSON.stringify(overridesToSave);
          if (overrideChanged) changes.push({ field: 'Permission Overrides', old: 'previous', new: 'updated' });
          if (form.password)   changes.push({ field: 'Password', old: '••••••••', new: '(changed)' });
          writeLog(currentUser, {
            category: 'users', action: 'edit',
            description: `Edited user ${cleanName} (${ROLE_LABELS[form.role].label})`,
            changes,
          });
        }

        const movedAway = form.role !== 'owner' && form.businessId !== activeBusinessId;
        const roleChanged = editTarget.role !== form.role || (editTarget.customRoleId ?? null) !== (form.role === 'owner' ? null : form.customRoleId);
        setUsers((prev) => movedAway
          ? prev.filter((u) => u.id !== editTarget.id)
          : prev.map((u) =>
            u.id === editTarget.id
              ? { ...mapRow(updatedProfile, form.role, overridesToSave, form.role === 'owner' ? null : form.customRoleId), email: cleanEmail, initials }
              : u
          ));
        showFeedback({
          title: 'User Updated',
          message: roleChanged
            ? `${cleanName} is now ${form.role === 'owner' ? 'an Owner' : formCustomRole ? formCustomRole.name : `a ${ROLE_LABELS[form.role].label}`}.`
            : `${cleanName} has been updated successfully.`,
          buttonLabel: 'Continue',
        });
      } else {
        const cleanName = sanitizeText(form.name);
        const cleanEmail = sanitizeEmail(form.email);
        const overridesToSave = form.role === 'owner' ? EMPTY_OVERRIDES : form.overrides;

        const { data, error } = await api.functions.invoke('create-user', {
          body: {
            name: cleanName,
            email: cleanEmail,
            role: form.role,
            status: form.status,
            permissionOverrides: overridesToSave,
            businessId: form.role === 'owner' ? null : form.businessId,
            customRoleId: form.role === 'owner' ? null : form.customRoleId,
          },
        });

        if (error || (data as { error?: string } | null)?.error) {
          let functionMessage = (data as { error?: string } | null)?.error;
          if (!functionMessage && error && 'context' in error && error.context instanceof Response) {
            const responseBody = await error.context.clone().json().catch(() => null) as { error?: string } | null;
            functionMessage = responseBody?.error;
          }
          setFormError(functionMessage ?? error?.message ?? 'User creation failed.');
          return;
        }

        const profile = (data as { profile?: Record<string, unknown> } | null)?.profile;
        if (!profile) {
          setFormError('User was created, but no profile was returned.');
          return;
        }

        const newUser = mapRow(profile, form.role, overridesToSave, form.role === 'owner' ? null : form.customRoleId);
        setUsers((prev) => [...prev, newUser].sort((a, b) => a.name.localeCompare(b.name)));
        setPendingInvites((prev) => new Set(prev).add(newUser.id));

        if (currentUser) {
          writeLog(currentUser, {
            category: 'users',
            action: 'create',
            description: `Invited user ${cleanName} (${ROLE_LABELS[form.role].label}) by email`,
          });
        }

        showFeedback({
          title: 'Invite Sent',
          message: `${cleanName} will get an email at ${cleanEmail} with a link to set their password. The link expires in 24 hours; you can resend it from this list.`,
          buttonLabel: 'Continue',
        });
      }

      closeForm();
    } catch (error) {
      setFormError(friendlyErrorMessage(error, 'The changes could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const handleResendInvite = async (target: AppUser) => {
    setResendingId(target.id);
    try {
      const { data, error } = await api.functions.invoke('resend-invite', { body: { userId: target.id } });
      let functionMessage = (data as { error?: string } | null)?.error;
      if (!functionMessage && error && 'context' in error && error.context instanceof Response) {
        const responseBody = await error.context.clone().json().catch(() => null) as { error?: string } | null;
        functionMessage = responseBody?.error;
      }
      if (error || functionMessage) {
        showFeedback({ title: 'Invite Not Sent', message: functionMessage ?? error?.message ?? 'The invite could not be resent.', buttonLabel: 'Close' });
        return;
      }
      if (currentUser) {
        writeLog(currentUser, { category: 'users', action: 'edit', description: `Resent invite email to ${target.name}` });
      }
      showFeedback({ title: 'Invite Resent', message: `A new invite link was emailed to ${target.email}. It expires in 24 hours.`, buttonLabel: 'Continue' });
    } finally {
      setResendingId(null);
    }
  };

  // Open the remove dialog and find which other businesses the user works in.
  const openRemove = async (target: AppUser) => {
    setDeleteTarget(target.id);
    setRemoveOthers(null);
    const { data, error } = await api.from('business_users').select('business_id').eq('user_id', target.id);
    if (error) {
      setDeleteTarget(null);
      showFeedback({ title: 'Unable to Remove User', message: friendlyErrorMessage(error, 'This user could not be loaded. Please try again.'), kind: 'warning' });
      return;
    }
    setRemoveOthers((data ?? []).map((m) => m.business_id as string).filter((id) => id !== activeBusinessId));
  };

  const handleRemove = async (scope: 'business' | 'account') => {
    const target = users.find((u) => u.id === deleteTarget);
    if (!target || target.role === 'owner' || !activeBusinessId) {
      setDeleteTarget(null);
      return;
    }
    setRemoving(scope);
    try {
      const { error } = await api.functions.invoke('remove-user', { body: { userId: target.id, businessId: activeBusinessId, scope } });
      if (error) {
        let message: string | undefined;
        if ('context' in error && error.context instanceof Response) {
          const body = await error.context.clone().json().catch(() => null) as { error?: string } | null;
          message = body?.error;
        }
        showFeedback({ title: 'Unable to Remove User', message: message ?? friendlyErrorMessage(error, 'The user could not be removed. Please try again.'), kind: 'warning' });
        return;
      }
      const businessName = businesses.find((b) => b.id === activeBusinessId)?.businessName ?? 'this business';
      setUsers((prev) => prev.filter((u) => u.id !== target.id));
      setPendingInvites((prev) => { const next = new Set(prev); next.delete(target.id); return next; });
      if (currentUser) {
        writeLog(currentUser, {
          category: 'users', action: 'delete',
          description: scope === 'account'
            ? `Removed ${target.name} (${ROLE_LABELS[target.role].label}) and deleted their login`
            : `Removed ${target.name} (${ROLE_LABELS[target.role].label}) from ${businessName}`,
        });
      }
      showFeedback({
        title: 'User Removed',
        message: scope === 'account'
          ? `${target.name} has been removed and their login deleted. ${target.email} can now be added again.`
          : `${target.name} no longer has access to ${businessName}.`,
        buttonLabel: 'Continue',
        kind: 'deleted',
      });
      setDeleteTarget(null);
    } finally {
      setRemoving(null);
    }
  };

  const filtered = users.filter((u) => {
    const q = search.toLowerCase();
    const matchSearch = u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
    const matchRole   = roleFilter === 'All' || u.role === roleFilter;
    return matchSearch && matchRole;
  });

  const counts = {
    owner:   users.filter((u) => u.role === 'owner').length,
    manager: users.filter((u) => u.role === 'manager').length,
    cashier: users.filter((u) => u.role === 'cashier').length,
  };

  return (
    <AppLayout>
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-slate-800 font-bold text-xl">User Management</h2>
          <p className="text-slate-400 text-sm mt-0.5">Manage staff accounts and role permissions</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={openAddExisting} className="flex items-center gap-2 border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-700 px-4 py-2.5 rounded-lg text-sm font-bold transition-all cursor-pointer whitespace-nowrap">
            <i className="ri-user-shared-line text-base"></i>
            Add Existing User
          </button>
          <button onClick={openAdd} className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-lg text-sm font-bold transition-all cursor-pointer whitespace-nowrap">
            <i className="ri-user-add-line text-base"></i>
            Add New User
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {[
          { label: 'Total Users',    value: users.length,   icon: 'ri-team-line',        color: 'bg-indigo-50 text-indigo-600' },
          { label: 'Owners', value: counts.owner,   icon: 'ri-shield-user-line', color: 'bg-violet-50 text-violet-600' },
          { label: 'Managers',       value: counts.manager, icon: 'ri-user-star-line',   color: 'bg-emerald-50 text-emerald-600' },
          { label: 'Attendants',     value: counts.cashier, icon: 'ri-user-line',        color: 'bg-amber-50 text-amber-600' },
        ].map((s) => (
          <div key={s.label} className="bg-white rounded-xl p-4 flex items-center gap-3 border border-slate-100">
            <div className={`w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 ${s.color}`}>
              <i className={`${s.icon} text-lg`}></i>
            </div>
            <div>
              <p className="text-slate-800 text-xl font-bold">{s.value}</p>
              <p className="text-slate-400 text-xs">{s.label}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3 mb-4">
        <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2 flex-1 max-w-xs">
          <i className="ri-search-line text-slate-400 text-sm"></i>
          <input
            type="text"
            placeholder="Search name or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="bg-transparent text-sm text-slate-600 placeholder-slate-400 outline-none flex-1"
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {(['All', 'owner', 'manager', 'cashier'] as const).map((r) => (
            <button
              key={r}
              onClick={() => setRoleFilter(r)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap capitalize ${
                roleFilter === r ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:border-indigo-300'
              }`}
            >
              {r === 'All' ? 'All Roles' : ROLE_LABELS[r].label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl border border-slate-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 border-b border-slate-100">
              <tr>
                {['User', 'Email', 'Role', 'Status', 'Actions'].map((h) => (
                  <th key={h} className="text-left text-xs font-semibold text-slate-400 uppercase tracking-wide px-5 py-3.5 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-14 text-center">
                    <div className="flex flex-col items-center gap-2">
                      <i className="ri-loader-4-line animate-spin text-2xl text-indigo-400"></i>
                      <p className="text-slate-400 text-sm">Loading users…</p>
                    </div>
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-14 text-center">
                    <div className="flex flex-col items-center gap-2">
                      <i className="ri-team-line text-3xl text-slate-300"></i>
                      <p className="text-slate-400 text-sm font-medium">No users found</p>
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map((u, i) => {
                  const role = ROLE_LABELS[u.role];
                  const customRole = u.role !== 'owner' ? customRoles.find((r) => r.id === u.customRoleId) : undefined;
                  const customised = u.role !== 'owner' && hasCustomOverrides(u.permissionOverrides);
                  return (
                    <tr key={u.id} className={`border-b border-slate-50 hover:bg-slate-50 transition-all ${i % 2 === 1 ? 'bg-slate-50/30' : ''}`}>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className={`w-9 h-9 rounded-full ${u.avatarColor} flex items-center justify-center text-white text-sm font-bold flex-shrink-0 overflow-hidden`}>
                            {u.avatarUrl
                              ? <img src={u.avatarUrl} alt={`${u.name} avatar`} className="w-full h-full object-cover" />
                              : u.initials}
                          </div>
                          <span className="text-slate-800 text-sm font-semibold">{u.name}</span>
                        </div>
                      </td>
                      <td className="px-5 py-3.5"><span className="text-slate-500 text-sm">{u.email}</span></td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full ${role.bg} ${role.color}`}>
                            {customRole ? customRole.name : role.label}
                          </span>
                          {customised && (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-violet-100 text-violet-600">
                              <i className="ri-equalizer-line text-xs"></i>
                              Custom
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        {pendingInvites.has(u.id) ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800" title="Hasn't set a password from the invite email yet">
                            <i className="ri-mail-send-line text-xs"></i>
                            Invite pending
                          </span>
                        ) : (
                          <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full ${
                            u.status === 'Active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                          }`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${u.status === 'Active' ? 'bg-emerald-500' : 'bg-slate-400'}`}></span>
                            {u.status}
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <RowActions
                          label={`Actions for ${u.name}`}
                          actions={u.role === 'owner' ? (isMainOwner && u.id !== mainOwnerId && u.id !== currentUser?.id
                            ? [{ label: 'Edit', icon: 'ri-edit-line', onClick: () => openEdit(u) }]
                            : []) : [
                            pendingInvites.has(u.id) && { label: resendingId === u.id ? 'Sending invite…' : 'Resend invite email', icon: 'ri-mail-send-line', disabled: resendingId === u.id, onClick: () => { void handleResendInvite(u); } },
                            { label: 'Edit', icon: 'ri-edit-line', onClick: () => openEdit(u) },
                            { label: 'Remove user', icon: 'ri-delete-bin-line', danger: true, onClick: () => { void openRemove(u); } },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[92vh]">
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
              <div>
                <h2 className="text-slate-800 font-bold text-base">{editTarget ? 'Edit User' : addingExisting ? 'Add Existing User' : 'Add New User'}</h2>
                <p className="text-slate-400 text-xs mt-0.5">{addingExisting ? 'Use an email belonging to a user you created' : 'Fill in the details below'}</p>
              </div>
              <button aria-label="Close" onClick={closeForm} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-400 cursor-pointer">
                <i className="ri-close-line text-lg"></i>
              </button>
            </div>

            <div className="px-6 py-5 space-y-4 overflow-y-auto flex-1">
              {formError && (
                <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5">
                  <i className="ri-error-warning-line text-red-500 text-base flex-shrink-0 mt-0.5"></i>
                  <p className="text-red-600 text-sm">{formError}</p>
                </div>
              )}

              {!addingExisting && <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">Full Name <span className="text-red-400">*</span></label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="e.g. Kofi Boateng"
                  autoComplete="off"
                  maxLength={100}
                  className={`w-full border rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none transition-all ${errors.name ? 'border-red-400' : 'border-slate-200 focus:border-indigo-400'}`}
                />
                {errors.name && <p className="text-red-500 text-xs mt-1">{errors.name}</p>}
              </div>}

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">Email Address <span className="text-red-400">*</span></label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                  placeholder="e.g. kofi@example.com"
                  autoComplete="off"
                  disabled={!!editTarget}
                  className={`w-full border rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none transition-all disabled:bg-slate-50 disabled:text-slate-400 ${errors.email ? 'border-red-400' : 'border-slate-200 focus:border-indigo-400'}`}
                />
                {errors.email && <p className="text-red-500 text-xs mt-1">{errors.email}</p>}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">Role</label>
                  <select
                    value={form.customRoleId && formCustomRole ? `custom:${form.customRoleId}` : form.role}
                    onChange={(e) => handleRoleChange(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 bg-white cursor-pointer"
                  >
                    {!addingExisting && (!editTarget || isMainOwner) && <option value="owner">Owner</option>}
                    <option value="manager">Manager</option>
                    <option value="cashier">Attendant</option>
                    {canUseCustomRoles && customRoles.length > 0 && (!form.businessId || form.businessId === activeBusinessId) && (
                      <optgroup label="Your roles">
                        {customRoles.map((r) => (
                            <option key={r.id} value={`custom:${r.id}`}>
                              {r.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                  </select>
                </div>
                {!addingExisting && <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm((p) => ({ ...p, status: e.target.value as 'Active' | 'Inactive' }))}
                    className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 bg-white cursor-pointer"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>}
              </div>

              {editTarget && form.role === 'owner' && editTarget.role !== 'owner' && (
                <p className="flex items-start gap-2 bg-indigo-50 border border-indigo-100 rounded-lg px-3 py-2.5 text-indigo-800 text-xs">
                  <i className="ri-information-line text-sm flex-shrink-0"></i>
                  As an Owner, {form.name.trim() || 'this person'} can see and change everything in all your businesses, including staff and settings. You can change them back to Manager or Attendant at any time.
                </p>
              )}

              {form.role !== 'owner' && (
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Assigned Business <span className="text-red-400">*</span>
                  </label>
                  <select
                    value={form.businessId}
                    onChange={(e) => setForm((p) => ({ ...p, businessId: e.target.value, customRoleId: e.target.value === activeBusinessId ? p.customRoleId : null }))}
                    className={`w-full border rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 bg-white cursor-pointer ${errors.businessId ? 'border-red-400' : 'border-slate-200'}`}
                  >
                    <option value="">Select business</option>
                    {activeBusinesses.map((business) => (
                      <option key={business.id} value={business.id}>{business.businessName}</option>
                    ))}
                  </select>
                  {errors.businessId && <p className="text-red-500 text-xs mt-1">{errors.businessId}</p>}
                </div>
              )}

              {/* Access Permissions */}
              <div className="border-t border-slate-100 pt-4">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-sm font-semibold text-slate-700">Access Permissions</p>
                  {form.role !== 'owner' && hasCustomOverrides(form.overrides) && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-violet-100 text-violet-600">
                      <i className="ri-equalizer-line text-xs"></i>
                      Customised
                    </span>
                  )}
                </div>

                {form.role === 'owner' ? (
                  <div className="flex items-start gap-2 bg-indigo-50 border border-indigo-100 rounded-lg px-3 py-2.5 text-xs text-indigo-700">
                    <i className="ri-shield-check-fill text-sm mt-0.5"></i>
                    <span>Owner has full access to all features and cannot be restricted.</span>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      {ALL_PERMISSIONS
                        // Payroll is never available to attendants.
                        .filter((perm) => form.role !== 'cashier' || !NEVER_FOR_CASHIER.includes(perm.key))
                        // The kitchen screen only exists for restaurants.
                        .filter((perm) => perm.key !== 'kitchen' || activeBusiness?.businessType === 'restaurant')
                        .map((perm) => {
                        const state = getPermState(perm.key);
                        const checked = state === 'role' || state === 'custom';
                        return (
                          <label
                            key={perm.key}
                            onClick={() => togglePermission(perm.key)}
                            className={`flex items-center gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-all select-none ${
                              state === 'role'    ? 'bg-indigo-50 border-indigo-100' :
                              state === 'custom'  ? 'bg-emerald-50 border-emerald-100' :
                              state === 'revoked' ? 'bg-red-50 border-red-100' :
                              'bg-white border-slate-100 hover:border-slate-200'
                            }`}
                          >
                            <div className={`w-4 h-4 flex-shrink-0 rounded flex items-center justify-center border-2 transition-all ${
                              state === 'role'    ? 'bg-indigo-600 border-indigo-600' :
                              state === 'custom'  ? 'bg-emerald-600 border-emerald-600' :
                              state === 'revoked' ? 'bg-white border-red-300' :
                              'bg-white border-slate-300'
                            }`}>
                              {checked && <i className="ri-check-line text-white" style={{ fontSize: '10px' }}></i>}
                              {state === 'revoked' && <i className="ri-close-line text-red-400" style={{ fontSize: '10px' }}></i>}
                            </div>
                            <span className={`text-xs font-semibold flex-1 ${
                              state === 'role'    ? 'text-indigo-700' :
                              state === 'custom'  ? 'text-emerald-700' :
                              state === 'revoked' ? 'text-red-500' :
                              'text-slate-500'
                            }`}>
                              {permissionLabel(perm.key, perm.label, activeBusiness?.businessType === 'restaurant')}
                            </span>
                            {state === 'custom'  && <span className="text-xs font-bold text-emerald-500">+</span>}
                            {state === 'revoked' && <span className="text-xs font-bold text-red-400">Off</span>}
                          </label>
                        );
                      })}
                    </div>
                    <div className="flex items-center gap-4 mt-3 text-xs text-slate-400">
                      <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-indigo-600 inline-block"></span>From role</span>
                      <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 inline-block"></span>Custom grant</span>
                      <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm border-2 border-red-300 inline-block"></span>Blocked</span>
                    </div>
                  </>
                )}
              </div>

              {/* Invite note (new users set their own password) */}
              {!addingExisting && !editTarget && (
                <div className="border-t border-slate-100 pt-4">
                  <div className="flex items-start gap-3 rounded-lg bg-indigo-50 border border-indigo-100 px-3.5 py-3">
                    <i className="ri-mail-send-line text-indigo-600 text-base mt-0.5"></i>
                    <p className="text-[13px] text-slate-700 leading-snug">
                      We&apos;ll email {form.email.trim() ? <span className="font-semibold break-all">{form.email.trim()}</span> : 'this person'} a link to set their own password.
                      They can sign in once they&apos;ve done that. The link expires in 24 hours.
                    </p>
                  </div>
                </div>
              )}

              {/* Password (owners can reset it when editing) */}
              {!addingExisting && editTarget && <div className="border-t border-slate-100 pt-4">
                <p className="text-sm font-semibold text-slate-700 mb-3">
                  {editTarget ? 'Change Password' : 'Password'}
                  {!editTarget && <span className="text-red-400 ml-0.5">*</span>}
                  {editTarget && <span className="text-slate-400 text-xs font-normal ml-2">Leave blank to keep current password</span>}
                </p>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      {editTarget ? 'New Password' : 'Password'} {!editTarget && <span className="text-red-400">*</span>}
                    </label>
                    <PasswordInput
                      value={form.password}
                      onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))}
                      placeholder="••••••••"
                      autoComplete="new-password"
                      iconClassName="text-sm"
                      inputClassName={`w-full border rounded-lg px-4 py-2.5 pr-10 text-sm text-slate-700 outline-none transition-all ${errors.password ? 'border-red-400' : 'border-slate-200 focus:border-indigo-400'}`}
                    />
                    {errors.password && <p className="text-red-500 text-xs mt-1">{errors.password}</p>}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      Confirm Password {!editTarget && <span className="text-red-400">*</span>}
                    </label>
                    <PasswordInput
                      value={form.confirmPassword}
                      onChange={(e) => setForm((p) => ({ ...p, confirmPassword: e.target.value }))}
                      placeholder="••••••••"
                      autoComplete="new-password"
                      iconClassName="text-sm"
                      inputClassName={`w-full border rounded-lg px-4 py-2.5 pr-10 text-sm text-slate-700 outline-none transition-all ${errors.confirmPassword ? 'border-red-400' : 'border-slate-200 focus:border-indigo-400'}`}
                    />
                    {errors.confirmPassword && <p className="text-red-500 text-xs mt-1">{errors.confirmPassword}</p>}
                  </div>
                </div>
              </div>}
            </div>

            <div className="flex gap-3 px-6 py-4 border-t border-slate-100">
              <button onClick={closeForm} disabled={saving} className="flex-1 py-2.5 border border-slate-200 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap transition-all disabled:opacity-50">
                Cancel
              </button>
              <button onClick={handleSave} disabled={saving} className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-lg text-sm font-bold cursor-pointer whitespace-nowrap transition-all flex items-center justify-center gap-2">
                {saving ? <><i className="ri-loader-4-line animate-spin"></i> {editTarget || addingExisting ? 'Saving…' : 'Sending…'}</> : editTarget ? 'Save Changes' : addingExisting ? 'Add Existing User' : 'Send Invite'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Remove user */}
      {deleteTarget && (() => {
        const target = users.find((u) => u.id === deleteTarget);
        if (!target) return null;
        const businessName = businesses.find((b) => b.id === activeBusinessId)?.businessName ?? 'this business';
        const pending = pendingInvites.has(target.id);
        const otherNames = (removeOthers ?? []).map((id) => businesses.find((b) => b.id === id)?.businessName ?? 'another business');
        const close = () => { if (!removing) setDeleteTarget(null); };
        const spin = (scope: 'business' | 'account') => removing === scope ? <i className="ri-loader-4-line animate-spin mr-1.5" aria-hidden="true"></i> : null;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
            <div role="dialog" aria-modal="true" aria-label={`Remove ${target.name}`} className="bg-white rounded-2xl p-6 w-full max-w-md mx-4">
              <div className="w-12 h-12 flex items-center justify-center bg-red-100 rounded-xl mb-4">
                <i className="ri-user-unfollow-line text-red-600 text-xl"></i>
              </div>
              <h3 className="text-slate-800 font-bold text-base mb-2">Remove {target.name}?</h3>
              {removeOthers === null ? (
                <p className="text-slate-500 text-sm mb-6 flex items-center gap-2"><i className="ri-loader-4-line animate-spin" aria-hidden="true"></i>Checking their businesses…</p>
              ) : removeOthers.length === 0 ? (
                <div className="text-slate-500 text-sm mb-6 leading-relaxed space-y-2">
                  <p>
                    {target.name} only works at <strong className="text-slate-700">{businessName}</strong>, so their login will be deleted
                    {pending ? ' and the invite link will stop working' : ''}. <strong className="text-slate-700">{target.email}</strong> can then be added again, here or elsewhere.
                  </p>
                  <p>Sales, receipts and activity they recorded stay, with their name on them. This can't be undone.</p>
                </div>
              ) : (
                <div className="text-slate-500 text-sm mb-6 leading-relaxed space-y-2">
                  <p>{target.name} also works at <strong className="text-slate-700">{otherNames.join(', ')}</strong>.</p>
                  <p>Remove them from <strong className="text-slate-700">{businessName}</strong> only, or remove them everywhere and delete their login. Sales and activity they recorded stay either way.</p>
                </div>
              )}
              <div className="flex flex-col gap-2">
                {removeOthers !== null && removeOthers.length > 0 && (
                  <button onClick={() => { void handleRemove('business'); }} disabled={!!removing} className="w-full py-2.5 rounded-lg bg-red-500 hover:bg-red-600 disabled:opacity-60 text-white text-sm font-bold cursor-pointer">
                    {spin('business')}Remove from {businessName} only
                  </button>
                )}
                {removeOthers !== null && (
                  <button
                    onClick={() => { void handleRemove('account'); }}
                    disabled={!!removing}
                    className={`w-full py-2.5 rounded-lg text-sm font-bold cursor-pointer disabled:opacity-60 ${removeOthers.length > 0 ? 'border border-red-200 text-red-600 hover:bg-red-50' : 'bg-red-500 hover:bg-red-600 text-white'}`}
                  >
                    {spin('account')}{removeOthers.length > 0 ? 'Remove everywhere and delete login' : 'Remove and delete login'}
                  </button>
                )}
                <button onClick={close} disabled={!!removing} className="w-full py-2.5 rounded-lg border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-60 cursor-pointer">Cancel</button>
              </div>
            </div>
          </div>
        );
      })()}
    </AppLayout>
  );
}
