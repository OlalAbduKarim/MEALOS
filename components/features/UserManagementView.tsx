import React, { useState, useEffect, useCallback } from 'react';
import { UserProfile, UserRole } from '../../types';
import Button from '../ui/Button';
import { UsersIcon, ShieldCheckIcon, PlusIcon } from '../../constants';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import { supabase } from '../../services/supabaseClient';

interface UserManagementViewProps {
  currentRole: UserRole;
  onRoleChange: (newRole: UserRole) => void;
}

const ROLE_PERMISSIONS: Record<UserRole, { label: string; desc: string; permissions: string[] }> = {
  platform_admin: {
    label: 'Platform Administrator',
    desc: 'Unrestricted system-wide configuration, database maintenance, and tenant isolation management.',
    permissions: ['System Admin', 'Manage All Orgs', 'Audit Logs', 'Database Backups', 'Security Configuration']
  },
  org_admin: {
    label: 'Organisation Administrator',
    desc: 'Manages organisation projects, team membership invitations, and institutional reporting policies.',
    permissions: ['Manage Projects', 'Invite Users', 'Configure Settings', 'Approve Reports', 'Full Read/Write']
  },
  project_manager: {
    label: 'Project Manager',
    desc: 'Supervises project activity timelines, budgets, risk registers, and operational deliverables.',
    permissions: ['Manage Workplans', 'Update Risks', 'View All Indicators', 'Sign-off Reports', 'Commission Evaluations']
  },
  meal_officer: {
    label: 'MEAL Lead / Officer',
    desc: 'Designs LogFrames, Theory of Change, Indicator PIRS, data collection forms, and quality checks.',
    permissions: ['Design Frameworks', 'Build Forms', 'Manage Indicators', 'Run DQA Checks', 'Generate Reports']
  },
  reviewer: {
    label: 'Data Quality Reviewer',
    desc: 'Validates raw field submissions against facility ledgers and approves them into indicator points.',
    permissions: ['Review Submissions', 'Approve Data Points', 'Return for Correction', 'Run DQA Cleaning']
  },
  enumerator: {
    label: 'Field Enumerator / Data Collector',
    desc: 'Performs mobile field surveys, captures geotagged observations, and saves draft records.',
    permissions: ['Fill Forms', 'Submit Field Data', 'Save Draft Submissions', 'Capture GPS']
  },
  analyst: {
    label: 'Statistical Analyst / Researcher',
    desc: 'Accesses verified data for statistical calculations, cross-tabulations, and disaggregation.',
    permissions: ['Statistical Analysis', 'Export Data', 'View Dashboards', 'Inspect Indicators']
  },
  viewer: {
    label: 'Donor / Read-Only Viewer',
    desc: 'Audits approved reports, indicator tracking tables, and high-level project dashboards.',
    permissions: ['View Dashboards', 'View Approved Reports', 'Read Only ITT']
  }
};

const ASSIGNABLE_ROLES: UserRole[] = [
  'org_admin',
  'project_manager',
  'meal_officer',
  'reviewer',
  'enumerator',
  'analyst',
  'viewer'
];

const isUuidFormat = (val: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

const generateRandomPassword = (): string => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  let out = '';
  const arr = new Uint8Array(12);
  crypto.getRandomValues(arr);
  for (let i = 0; i < arr.length; i++) {
    out += chars[arr[i] % chars.length];
  }
  return out;
};

export const UserManagementView: React.FC<UserManagementViewProps> = ({ currentRole }) => {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [serviceRoleReady, setServiceRoleReady] = useState<boolean | null>(null);
  const [isAdding, setIsAdding] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('enumerator');
  const [password, setPassword] = useState(() => generateRandomPassword());
  const [validationError, setValidationError] = useState<string | null>(null);

  const [createdCredentials, setCreatedCredentials] = useState<{
    name: string;
    email: string;
    role: UserRole;
    password: string;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const currentUser = accessControl.getCurrentUser();

  const getBearerToken = async (): Promise<string | null> => {
    if (!supabase) return null;
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || null;
  };

  const loadUsersAndStatus = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const cu = accessControl.getCurrentUser();
      if (!cu.organisationId) {
        setUsers([]);
        return;
      }
      const res = await mealApiClient.getUserProfiles(cu.organisationId);
      if (!res.success) {
        setLoadError(res.error || 'Failed to load user profiles from Supabase.');
        setUsers([]);
      } else {
        setUsers(res.data || []);
      }

      const token = await getBearerToken();
      if (token) {
        const statusResp = await fetch('/api/team/status', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (statusResp.ok) {
          const json = await statusResp.json();
          setServiceRoleReady(Boolean(json.serviceRoleConfigured));
        }
      }
    } catch (e: any) {
      setLoadError(e?.message || 'Failed to load user profiles from Supabase.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUsersAndStatus();
  }, [currentRole, loadUsersAndStatus]);

  const handleCreateTeamLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    setActionNotice(null);

    if (!name.trim() || !email.trim()) {
      setValidationError('Full name and institutional email are required.');
      return;
    }
    if (!password || password.length < 8) {
      setValidationError('Temporary password must be at least 8 characters long.');
      return;
    }

    const token = await getBearerToken();
    if (!token) {
      setValidationError('Your login session expired. Please sign in again.');
      return;
    }

    setIsSaving(true);
    try {
      const resp = await fetch('/api/team/invite', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          role,
          password
        })
      });

      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setValidationError(payload?.error || `Invite failed (${resp.status}).`);
        return;
      }

      const createdUser: UserProfile = payload.user;
      const issuedPassword: string = payload.temporaryPassword || password;

      await mealApiClient.logAudit({
        organisationId: currentUser.organisationId,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        action: 'Team Login Provisioned',
        entityType: 'UserProfile',
        entityId: createdUser.id,
        details: `Created verified login account for ${createdUser.name} (${createdUser.email}) as ${createdUser.role}`
      });

      setUsers(prev => [createdUser, ...prev.filter(u => u.email !== createdUser.email)]);
      setCreatedCredentials({
        name: createdUser.name,
        email: createdUser.email,
        role: createdUser.role,
        password: issuedPassword
      });
      setIsAdding(false);
      setName('');
      setEmail('');
      setPassword(generateRandomPassword());
      setCopiedCreds(false);
    } catch (e: any) {
      setValidationError(e?.message || 'Failed to provision team login.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleUpdateMemberRole = async (targetUser: UserProfile, nextRole: UserRole) => {
    if (targetUser.role === nextRole) return;
    const token = await getBearerToken();
    if (!token) return;

    setBusyUserId(targetUser.id);
    setActionNotice(null);
    try {
      const resp = await fetch(`/api/team/member/${encodeURIComponent(targetUser.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ role: nextRole })
      });
      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setActionNotice({ type: 'error', text: payload?.error || 'Could not update role.' });
        return;
      }
      setUsers(prev => prev.map(u => (u.id === targetUser.id ? { ...u, role: nextRole } : u)));
      setActionNotice({
        type: 'success',
        text: `Updated ${targetUser.name}'s role to ${ROLE_PERMISSIONS[nextRole]?.label || nextRole}.`
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleRemoveMember = async (targetUser: UserProfile) => {
    const token = await getBearerToken();
    if (!token) return;
    setBusyUserId(targetUser.id);
    setActionNotice(null);
    try {
      const resp = await fetch(`/api/team/member/${encodeURIComponent(targetUser.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setActionNotice({ type: 'error', text: payload?.error || 'Could not remove team member.' });
        return;
      }
      setUsers(prev => prev.filter(u => u.id !== targetUser.id));
      setActionNotice({
        type: 'success',
        text: `Removed ${targetUser.name} (${targetUser.email}) from the organisation.`
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleCopyCredentials = () => {
    if (!createdCredentials) return;
    const text = `Mealos Analytica Login Credentials\nName: ${createdCredentials.name}\nEmail: ${createdCredentials.email}\nTemporary Password: ${createdCredentials.password}\nRole: ${ROLE_PERMISSIONS[createdCredentials.role]?.label || createdCredentials.role}\nSign In URL: ${window.location.origin}`;
    navigator.clipboard.writeText(text).then(() => {
      setCopiedCreds(true);
      setTimeout(() => setCopiedCreds(false), 2500);
    });
  };

  const isAdmin = currentRole === 'platform_admin' || currentRole === 'org_admin';

  if (!isAdmin) {
    return (
      <div className="p-8 bg-white rounded-lg border border-neutral-200 text-center space-y-2 max-w-lg mx-auto my-8">
        <ShieldCheckIcon className="w-10 h-10 text-amber-500 mx-auto" />
        <h3 className="text-base font-bold text-neutral-800">Administrator Access Required</h3>
        <p className="text-xs text-neutral-600">
          User and role management is restricted to Organisation Administrators. Your current role is{' '}
          <span className="font-semibold">{ROLE_PERMISSIONS[currentRole]?.label || currentRole}</span>.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white p-5 rounded-lg border border-neutral-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <span className="p-2 bg-blue-50 text-primary rounded-md">
            <UsersIcon className="w-6 h-6" />
          </span>
          <div>
            <h2 className="text-xl font-bold text-neutral-800">
              Team Accounts &amp; Role-Based Access Control (RBAC)
            </h2>
            <p className="text-xs text-neutral-500">
              Provision verified Supabase Auth logins scoped strictly to your organisation, assign MEAL roles, and manage active members.
            </p>
          </div>
        </div>

        <Button
          onClick={() => {
            setValidationError(null);
            setPassword(generateRandomPassword());
            setIsAdding(true);
          }}
          leftIcon={<PlusIcon />}
        >
          Create Team Member Login
        </Button>
      </div>

      {serviceRoleReady === false && (
        <div className="bg-amber-50 border border-amber-300 rounded-lg p-4 text-xs text-amber-900 space-y-1">
          <div className="font-bold">Server Setup Required for Creating Team Logins</div>
          <p>
            To create real Supabase Auth login accounts for teammates directly from this screen, add{' '}
            <span className="font-mono font-semibold">SUPABASE_SERVICE_ROLE_KEY</span> in{' '}
            <strong>Settings &rarr; Secrets</strong> and restart the server. Updating roles or removing existing members already works without it.
          </p>
        </div>
      )}

      {createdCredentials && (
        <div className="bg-emerald-50 border border-emerald-300 rounded-lg p-4 text-xs text-emerald-950 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-sm">
              Verified Login Created for {createdCredentials.name}
            </span>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="primary" onClick={handleCopyCredentials}>
                {copiedCreds ? 'Copied Credentials!' : 'Copy Login Details'}
              </Button>
              <button
                type="button"
                onClick={() => setCreatedCredentials(null)}
                className="text-emerald-800 underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
          <p className="text-emerald-900">
            Share these credentials securely with your teammate—their account is already confirmed and bound to your organisation:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-white border border-emerald-200 rounded p-2.5 font-mono text-[11px]">
            <div>
              <span className="text-neutral-500 block font-sans">Email</span>
              <strong>{createdCredentials.email}</strong>
            </div>
            <div>
              <span className="text-neutral-500 block font-sans">Temporary Password</span>
              <strong>{createdCredentials.password}</strong>
            </div>
            <div>
              <span className="text-neutral-500 block font-sans">Assigned Role</span>
              <strong>{ROLE_PERMISSIONS[createdCredentials.role]?.label || createdCredentials.role}</strong>
            </div>
          </div>
        </div>
      )}

      {actionNotice && (
        <div
          className={`p-3 rounded-lg border text-xs flex items-center justify-between ${
            actionNotice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{actionNotice.text}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Active Role Banner */}
      <div className="bg-neutral-900 text-white p-4 rounded-xl shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[10px] uppercase font-bold tracking-wider text-neutral-400">
            Verified Institutional Profile Role
          </span>
          <h3 className="text-base font-bold text-white">
            Active Role:{' '}
            <span className="text-emerald-400">
              {ROLE_PERMISSIONS[currentRole]?.label || currentRole}
            </span>
          </h3>
          <p className="text-xs text-neutral-300 mt-0.5 max-w-xl">
            {ROLE_PERMISSIONS[currentRole]?.desc}
          </p>
        </div>
        <span className="px-3 py-1.5 rounded bg-neutral-800 border border-neutral-700 text-xs font-semibold text-emerald-300 self-start sm:self-center">
          Enforced via Supabase Auth &amp; RLS
        </span>
      </div>

      {loadError && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs flex items-center justify-between">
          <span>{loadError}</span>
          <Button size="sm" variant="secondary" onClick={loadUsersAndStatus}>
            Retry
          </Button>
        </div>
      )}

      {/* Team Roster Table */}
      <div className="bg-white rounded-lg border border-neutral-200 shadow-sm overflow-hidden">
        <div className="p-4 bg-neutral-50 border-b border-neutral-200 flex justify-between items-center">
          <h3 className="text-sm font-bold text-neutral-800">
            Organisation Team Roster ({users.length})
          </h3>
          {isLoading && <span className="text-xs text-neutral-500">Syncing with Supabase...</span>}
        </div>

        {users.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-neutral-100 text-neutral-600 text-xs uppercase font-semibold border-b">
                <tr>
                  <th className="py-2.5 px-4">User</th>
                  <th className="py-2.5 px-4">Email</th>
                  <th className="py-2.5 px-4">Login Status</th>
                  <th className="py-2.5 px-4">Role Assigned</th>
                  <th className="py-2.5 px-4">Permissions</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {users.map(u => {
                  const rInfo = ROLE_PERMISSIONS[u.role];
                  const hasVerifiedLogin = isUuidFormat(u.id);
                  const isSelf = u.id === currentUser.id;
                  return (
                    <tr key={u.id} className="hover:bg-neutral-50">
                      <td className="py-3 px-4 font-bold text-neutral-800">
                        {u.name} {isSelf && <span className="text-[10px] text-primary font-normal">(You)</span>}
                      </td>
                      <td className="py-3 px-4 font-mono text-neutral-500">{u.email}</td>
                      <td className="py-3 px-4">
                        {hasVerifiedLogin ? (
                          <span className="px-2 py-0.5 rounded font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Verified Login
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                            Legacy Profile Only
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {isSelf ? (
                          <span className="px-2 py-0.5 rounded font-semibold bg-blue-50 text-primary">
                            {rInfo?.label || u.role}
                          </span>
                        ) : (
                          <select
                            value={u.role}
                            disabled={busyUserId === u.id}
                            onChange={e => handleUpdateMemberRole(u, e.target.value as UserRole)}
                            className="px-2 py-1 border border-neutral-300 rounded text-xs bg-white font-semibold text-neutral-800"
                          >
                            {ASSIGNABLE_ROLES.map(rKey => (
                              <option key={rKey} value={rKey}>
                                {ROLE_PERMISSIONS[rKey].label}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td className="py-3 px-4 text-neutral-600">
                        {rInfo?.permissions?.slice(0, 3).join(' · ') || 'Standard access'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {!isSelf && (
                          <button
                            type="button"
                            disabled={busyUserId === u.id}
                            onClick={() => handleRemoveMember(u)}
                            className="text-rose-600 hover:text-rose-800 font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {busyUserId === u.id ? 'Working...' : 'Remove'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="text-center py-12 px-4">
            <UsersIcon className="mx-auto h-12 w-12 text-neutral-300 mb-2" />
            <h4 className="text-sm font-bold text-neutral-700">No Team Members Added Yet</h4>
            <p className="text-xs text-neutral-500 max-w-sm mx-auto mt-1 mb-4">
              Provision a verified login account for any enumerator, reviewer, analyst, or project manager in your organisation.
            </p>
            <Button size="sm" onClick={() => setIsAdding(true)} leftIcon={<PlusIcon />}>
              Create First Team Login
            </Button>
          </div>
        )}
      </div>

      {/* Create Team Login Modal */}
      {isAdding && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateTeamLogin}
            className="bg-white rounded-xl shadow-2xl max-w-md w-full p-6 space-y-4"
          >
            <div>
              <h3 className="text-base font-bold text-neutral-800">
                Create Verified Team Member Login
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Creates an active Supabase Auth login bound strictly to your organisation.
              </p>
            </div>

            {validationError && (
              <div className="p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-700">
                {validationError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Full Name *</label>
              <input
                type="text"
                required
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g., Mariam Namubiru"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">
                Institutional Email *
              </label>
              <input
                type="email"
                required
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="e.g., mariam@organisation.org"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">
                Functional MEAL Role
              </label>
              <select
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm bg-white"
                value={role}
                onChange={e => setRole(e.target.value as UserRole)}
              >
                {ASSIGNABLE_ROLES.map(rKey => (
                  <option key={rKey} value={rKey}>
                    {ROLE_PERMISSIONS[rKey].label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-neutral-700">
                  Initial Login Password * (min 8 chars)
                </label>
                <button
                  type="button"
                  onClick={() => setPassword(generateRandomPassword())}
                  className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                >
                  Generate Password
                </button>
              </div>
              <input
                type="text"
                required
                minLength={8}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm font-mono focus:ring-2 focus:ring-primary"
                value={password}
                onChange={e => setPassword(e.target.value)}
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setIsAdding(false)}
                disabled={isSaving}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isSaving}>
                {isSaving ? 'Creating Account...' : 'Create Team Login'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default UserManagementView;
