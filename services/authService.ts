import { UserProfile, UserRole, Project, FormSubmission, AccountabilityComplaint, Organisation } from '../types';
import { getSafeStorage } from './mealStorage';
import { supabase } from './supabaseClient';

export interface UserSession {
  user: UserProfile;
  token: string;
  isAuthenticated: boolean;
  loginTime: string;
  expiresAt: number;
}

// Reference institutional profiles for testing & permission verification fixtures
export const INSTITUTIONAL_USERS: UserProfile[] = [
  {
    id: 'user_admin_01',
    name: 'Dr. David Ssemwogerere',
    email: 'david.admin@ghea.org',
    role: 'platform_admin',
    organisationId: 'org_gh_health',
    activeProjectIds: ['proj_001']
  },
  {
    id: 'user_meal_02',
    name: 'Sarah Akello',
    email: 'sarah.meal@ghea.org',
    role: 'meal_officer',
    organisationId: 'org_gh_health',
    activeProjectIds: ['proj_001']
  },
  {
    id: 'user_pm_03',
    name: 'Jean-Paul Kamau',
    email: 'jp.kamau@ghea.org',
    role: 'project_manager',
    organisationId: 'org_gh_health',
    activeProjectIds: ['proj_001']
  },
  {
    id: 'user_reviewer_04',
    name: 'Fatima Al-Mansoor',
    email: 'fatima.rev@ghea.org',
    role: 'reviewer',
    organisationId: 'org_gh_health',
    activeProjectIds: ['proj_001']
  },
  {
    id: 'user_enum_05',
    name: 'Grace Auma',
    email: 'grace.enum@ghea.org',
    role: 'enumerator',
    organisationId: 'org_gh_health',
    activeProjectIds: ['proj_001']
  },
  {
    id: 'user_donor_06',
    name: 'Eleanor Vance',
    email: 'eleanor.vance@fcdo.gov.uk',
    role: 'viewer',
    organisationId: 'org_gh_health',
    activeProjectIds: ['proj_001']
  }
];

const GUEST_USER: UserProfile = {
  id: 'guest',
  name: 'Guest User',
  email: '',
  role: 'viewer',
  organisationId: '',
  activeProjectIds: []
};

class AccessControlService {
  private currentSession: UserSession | null = null;
  private isAuthResolved = false;
  private explicitSignOutInProgress = false;
  private authSubscribers: Array<(session: UserSession | null, isResolved?: boolean) => void> = [];

  constructor() {
    this.restoreSession();
    this.initSupabaseAuth();
  }

  private isDeviceOffline(): boolean {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  }

  private async initSupabaseAuth() {
    if (!supabase) {
      this.isAuthResolved = true;
      this.notifySubscribers();
      return;
    }
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) {
        await this.syncSupabaseUser(session.user, session.access_token);
      }

      supabase.auth.onAuthStateChange(async (event, session) => {
        if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.user) {
          await this.syncSupabaseUser(session.user, session.access_token);
        } else if (event === 'SIGNED_OUT') {
          // Never lock out a working field user due to a failed background token refresh while offline
          if (this.isDeviceOffline() && !this.explicitSignOutInProgress && this.currentSession?.user?.id) {
            return;
          }
          this.currentSession = null;
          this.persistSession(null);
          this.notifySubscribers();
        }
      });
    } catch (e) {
      console.warn('[AuthService] Supabase session check notice:', e);
    } finally {
      this.isAuthResolved = true;
      this.notifySubscribers();
    }
  }

  private clearActiveProjectSelection(): void {
    try {
      const storage = getSafeStorage();
      storage.removeItem('me_tracker_active_project_id');
    } catch {
      // ignore storage errors
    }
  }

  private generateUniqueOrgId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `org_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    }
    return `org_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  private async provisionUserWorkspaceInDb(params: {
    userId: string;
    email: string;
    name: string;
    orgId: string;
    orgName: string;
    role: UserRole;
  }): Promise<{ orgId: string; orgName: string; role: UserRole }> {
    const cleanOrgId = params.orgId || `org_${params.userId.replace(/-/g, '')}`;
    const cleanOrgName = params.orgName.trim() || `${params.name}'s Organisation`;
    const orgCode = cleanOrgName
      .replace(/[^a-zA-Z0-9\s]/g, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 3)
      .map(w => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 6) || 'ORG';

    if (supabase) {
      try {
        const { data: existingOrg } = await supabase
          .from('organisations')
          .select('id, name')
          .eq('id', cleanOrgId)
          .maybeSingle();

        if (!existingOrg) {
          const { error: orgErr } = await supabase.from('organisations').insert({
            id: cleanOrgId,
            name: cleanOrgName,
            code: orgCode,
            currency: 'USD ($)'
          });
          if (orgErr) {
            console.warn('[AuthService] Organisation provision notice:', orgErr.message);
          }
        } else if (existingOrg.name !== cleanOrgName && params.orgName.trim()) {
          await supabase
            .from('organisations')
            .update({ name: cleanOrgName })
            .eq('id', cleanOrgId);
        }

        const { error: profErr } = await supabase.from('user_profiles').upsert({
          id: params.userId,
          email: params.email,
          name: params.name,
          role: params.role,
          organisation_id: cleanOrgId,
          active_project_ids: []
        });
        if (profErr) {
          console.warn('[AuthService] Profile provision notice:', profErr.message);
        }
      } catch (e) {
        console.warn('[AuthService] Workspace auto-provision notice:', e);
      }
    }

    return { orgId: cleanOrgId, orgName: cleanOrgName, role: params.role };
  }

  private async syncSupabaseUser(
    sbUser: any,
    token: string,
    overrides?: { fallbackName?: string; fallbackOrgId?: string; fallbackOrgName?: string }
  ) {
    const previousUserId = this.currentSession?.user?.id;
    if (previousUserId && previousUserId !== sbUser.id) {
      this.clearActiveProjectSelection();
    }

    const metadata = sbUser.user_metadata || {};
    const resolvedName =
      overrides?.fallbackName ||
      metadata.name ||
      sbUser.email?.split('@')[0] ||
      'Account Owner';
    const fallbackOrgId =
      overrides?.fallbackOrgId ||
      metadata.organisation_id ||
      `org_${String(sbUser.id || '').replace(/-/g, '')}`;
    const fallbackOrgName =
      overrides?.fallbackOrgName ||
      metadata.organisation_name ||
      `${resolvedName}'s Organisation`;

    let profile: UserProfile | null = null;
    if (supabase) {
      try {
        const { data } = await supabase
          .from('user_profiles')
          .select('*')
          .eq('id', sbUser.id)
          .maybeSingle();

        if (data && data.organisation_id) {
          const normalizedRole: UserRole =
            data.role === 'platform_admin' ? 'org_admin' : ((data.role as UserRole) || 'org_admin');
          profile = {
            id: data.id,
            email: data.email || sbUser.email || '',
            name: data.name || resolvedName,
            role: normalizedRole,
            organisationId: data.organisation_id,
            activeProjectIds: data.active_project_ids || []
          };

          // Ensure organisation row exists for this profile (recover if deleted or partial)
          const { data: orgRow } = await supabase
            .from('organisations')
            .select('id')
            .eq('id', data.organisation_id)
            .maybeSingle();
          if (!orgRow) {
            await this.provisionUserWorkspaceInDb({
              userId: sbUser.id,
              email: profile.email,
              name: profile.name,
              orgId: data.organisation_id,
              orgName: fallbackOrgName,
              role: normalizedRole
            });
          }
        }
      } catch (err) {
        console.warn('[AuthService] User profile query notice:', err);
      }
    }

    if (!profile) {
      // Offline guard: reuse previously cached profile for this user if network/Supabase is unreachable
      if (this.isDeviceOffline()) {
        try {
          const storage = getSafeStorage();
          const rawCached = storage.getItem('meal_offline_cached_profile');
          if (rawCached) {
            const cachedProfile: UserProfile = JSON.parse(rawCached);
            if (cachedProfile && cachedProfile.id === sbUser.id && cachedProfile.organisationId) {
              profile = cachedProfile;
            }
          }
        } catch {
          // ignore
        }
      }
    }

    if (!profile) {
      const provisioned = this.isDeviceOffline()
        ? {
            orgId: fallbackOrgId,
            orgName: fallbackOrgName,
            role: 'org_admin' as UserRole
          }
        : await this.provisionUserWorkspaceInDb({
            userId: sbUser.id,
            email: sbUser.email || '',
            name: resolvedName,
            orgId: fallbackOrgId,
            orgName: fallbackOrgName,
            role: 'org_admin'
          });

      profile = {
        id: sbUser.id,
        email: sbUser.email || '',
        name: resolvedName,
        role: provisioned.role,
        organisationId: provisioned.orgId,
        activeProjectIds: []
      };
    }

    const session: UserSession = {
      user: profile,
      token: token || `sess_${profile.id}`,
      isAuthenticated: true,
      loginTime: new Date().toISOString(),
      expiresAt: Date.now() + 24 * 60 * 60 * 1000
    };

    this.currentSession = session;
    this.persistSession(session);
    this.notifySubscribers();
  }

  async ensureCurrentUserWorkspace(): Promise<UserProfile | null> {
    if (!supabase) return this.currentSession?.user || null;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) {
        await this.syncSupabaseUser(session.user, session.access_token);
        return this.currentSession?.user || null;
      }
    } catch (e) {
      console.warn('[AuthService] Workspace verification notice:', e);
    }
    return this.currentSession?.user || null;
  }

  private restoreSession(): void {
    try {
      const storage = getSafeStorage();
      const stored = storage.getItem('meal_active_session');
      if (stored) {
        const parsed: UserSession = JSON.parse(stored);
        // Always keep cached session alive when offline so field workers are never locked out
        if (parsed && parsed.user?.id && (parsed.expiresAt > Date.now() || this.isDeviceOffline())) {
          this.currentSession = parsed;
          return;
        }
      }
    } catch (e) {
      console.warn('Could not restore session:', e);
    }
    // No mock auto-login. Start unauthenticated if no stored valid session.
    this.currentSession = null;
  }

  private persistSession(session: UserSession | null): void {
    try {
      const storage = getSafeStorage();
      if (session) {
        storage.setItem('meal_active_session', JSON.stringify(session));
        storage.setItem('meal_offline_cached_profile', JSON.stringify(session.user));
        storage.setItem('meal_current_role', session.user.role);
        storage.setItem('meal_current_org_id', session.user.organisationId);
      } else {
        storage.removeItem('meal_active_session');
        storage.removeItem('meal_offline_cached_profile');
        storage.removeItem('meal_current_role');
        storage.removeItem('meal_current_org_id');
      }
    } catch (e) {
      console.warn('Session persistence error:', e);
    }
  }

  private notifySubscribers(): void {
    this.authSubscribers.forEach(cb => {
      try { cb(this.currentSession, this.isAuthResolved); } catch (e) { console.error(e); }
    });
  }

  public onAuthChange(callback: (session: UserSession | null, isResolved?: boolean) => void): () => void {
    this.authSubscribers.push(callback);
    callback(this.currentSession, this.isAuthResolved);
    return () => {
      this.authSubscribers = this.authSubscribers.filter(cb => cb !== callback);
    };
  }

  // --- Real Supabase Auth Methods ---
  async signUp(
    email: string,
    password: string,
    name: string,
    _role: UserRole = 'org_admin',
    orgName?: string
  ): Promise<{ success: boolean; error?: string; requiresEmailConfirmation?: boolean }> {
    if (!supabase) {
      return { success: false, error: 'Database authentication client is unavailable.' };
    }
    try {
      const cleanName = name.trim() || email.split('@')[0] || 'Account Owner';
      const cleanOrgName = (orgName || '').trim() || `${cleanName}'s Organisation`;
      // Each account owns an independent private organisation with full org_admin access (never platform_admin)
      const assignedRole: UserRole = 'org_admin';
      const orgId = this.generateUniqueOrgId();

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            name: cleanName,
            role: assignedRole,
            organisation_id: orgId,
            organisation_name: cleanOrgName
          }
        }
      });

      if (error) {
        return { success: false, error: error.message };
      }

      let activeUser = data.user;
      let activeSession = data.session;

      // If database trigger auto-confirmed the account or email confirmation was disabled, sign in immediately
      if (activeUser && !activeSession) {
        const signInRes = await supabase.auth.signInWithPassword({ email, password });
        if (signInRes.data?.session && signInRes.data?.user) {
          activeSession = signInRes.data.session;
          activeUser = signInRes.data.user;
        }
      }

      if (!activeUser || !activeSession) {
        return {
          success: false,
          requiresEmailConfirmation: true,
          error:
            'Your account was created, but Supabase Email Confirmation is currently enabled so no live session was returned. Disable "Confirm email" in Supabase Dashboard → Authentication → Providers → Email (and run the latest SQL migration) so new users log in immediately.'
        };
      }

      this.clearActiveProjectSelection();
      await this.syncSupabaseUser(activeUser, activeSession.access_token, {
        fallbackName: cleanName,
        fallbackOrgId: orgId,
        fallbackOrgName: cleanOrgName
      });

      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message || 'An unexpected error occurred during registration.' };
    }
  }

  async signIn(email: string, password: string): Promise<{ success: boolean; error?: string }> {
    if (!supabase) {
      return { success: false, error: 'Database authentication client is unavailable.' };
    }
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password
      });

      if (error) {
        return { success: false, error: error.message };
      }

      if (data.session && data.user) {
        this.clearActiveProjectSelection();
        await this.syncSupabaseUser(data.user, data.session.access_token);
      }

      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to authenticate user.' };
    }
  }

  async signOut(): Promise<void> {
    this.explicitSignOutInProgress = true;
    try {
      if (supabase && !this.isDeviceOffline()) {
        try {
          await supabase.auth.signOut();
        } catch (e) {
          console.warn('Supabase signOut notice:', e);
        }
      }
      this.logout();
    } finally {
      this.explicitSignOutInProgress = false;
    }
  }

  async resetPassword(email: string): Promise<{ success: boolean; error?: string }> {
    if (!supabase) {
      return { success: false, error: 'Database authentication client is unavailable.' };
    }
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email);
      if (error) return { success: false, error: error.message };
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to request password reset.' };
    }
  }

  loginAs(userProfile: UserProfile): UserSession {
    const previousUserId = this.currentSession?.user?.id;
    if (previousUserId && previousUserId !== userProfile.id) {
      this.clearActiveProjectSelection();
    }
    const session: UserSession = {
      user: userProfile,
      token: `sess_${userProfile.id}_${Date.now()}`,
      isAuthenticated: true,
      loginTime: new Date().toISOString(),
      expiresAt: Date.now() + 8 * 60 * 60 * 1000
    };

    this.currentSession = session;
    this.persistSession(session);
    this.notifySubscribers();

    return session;
  }

  logout(): void {
    this.currentSession = null;
    this.clearActiveProjectSelection();
    this.persistSession(null);
    this.notifySubscribers();
  }

  getCurrentSession(): UserSession | null {
    return this.currentSession;
  }

  isAuthenticated(): boolean {
    if (!this.currentSession) return false;
    return this.currentSession.expiresAt > Date.now() || this.isDeviceOffline();
  }

  getCurrentUser(): UserProfile {
    if (!this.currentSession) {
      return GUEST_USER;
    }
    if (this.currentSession.expiresAt < Date.now() && !this.isDeviceOffline()) {
      return GUEST_USER;
    }
    return this.currentSession.user;
  }

  getCurrentRole(): UserRole {
    return this.getCurrentUser().role;
  }

  // --- Granular Security Policy Checks (Strictly Isolated Per Account Organisation) ---
  canAccessOrganisation(targetOrgId: string): boolean {
    const user = this.getCurrentUser();
    if (!user.organisationId || !targetOrgId) return false;
    return user.organisationId === targetOrgId;
  }

  canAccessProject(project: Project | null): boolean {
    if (!project) return false;
    const user = this.getCurrentUser();
    if (!user.organisationId) return false;
    if (project.organisationId && project.organisationId !== user.organisationId) return false;
    if (user.role === 'platform_admin' || user.role === 'org_admin' || user.role === 'meal_officer') return true;
    if (user.activeProjectIds.length === 0) return true;
    return user.activeProjectIds.includes(project.id);
  }

  canMutateProject(_project?: Project | null): boolean {
    const role = this.getCurrentRole();
    if (role === 'viewer' || role === 'enumerator' || role === 'analyst') return false;
    if (role === 'platform_admin' || role === 'org_admin' || role === 'project_manager') return true;
    return false;
  }

  canMutateIndicator(): boolean {
    const role = this.getCurrentRole();
    return role === 'platform_admin' || role === 'org_admin' || role === 'meal_officer' || role === 'project_manager';
  }

  canApproveSubmission(submission: FormSubmission): { allowed: boolean; reason?: string } {
    const user = this.getCurrentUser();
    const role = user.role;

    if (role === 'viewer') {
      return { allowed: false, reason: 'Donor / Viewers have strictly read-only access.' };
    }

    if (role === 'enumerator') {
      return { allowed: false, reason: 'Field Enumerators cannot approve submissions.' };
    }

    if (role === 'analyst') {
      return { allowed: false, reason: 'Statistical Analysts cannot approve raw field records.' };
    }

    if (submission.enumeratorId === user.id) {
      return { allowed: false, reason: 'Policy Violation: Field collectors cannot approve their own submissions.' };
    }

    const authorizedRoles: UserRole[] = ['platform_admin', 'org_admin', 'meal_officer', 'reviewer'];
    if (!authorizedRoles.includes(role)) {
      return { allowed: false, reason: `Role ${role} is not authorized to approve submissions.` };
    }

    return { allowed: true };
  }

  canAccessSafeguardingRecord(complaint: AccountabilityComplaint): boolean {
    if (!complaint.isSafeguardingSensitive) return true;
    const role = this.getCurrentRole();
    return role === 'platform_admin' || role === 'org_admin' || role === 'meal_officer';
  }

  canPublishReport(): boolean {
    const role = this.getCurrentRole();
    return role === 'platform_admin' || role === 'org_admin' || role === 'project_manager' || role === 'meal_officer';
  }

  canViewAuditLogs(): boolean {
    const role = this.getCurrentRole();
    return role === 'platform_admin' || role === 'org_admin' || role === 'meal_officer';
  }

  isReadOnly(): boolean {
    return this.getCurrentRole() === 'viewer';
  }
}

export const accessControl = new AccessControlService();
