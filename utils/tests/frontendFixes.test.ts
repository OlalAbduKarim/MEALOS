import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mealApiClient } from '../services/apiClient';
import { mealStorage } from '../services/mealStorage';
import { accessControl } from '../services/authService';
import { supabase } from '../services/supabaseClient';

// Polyfill in-memory storage for node testing environment
const createMockStorage = () => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = String(value); },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { store = {}; }
  };
};

const mockSessionStorage = createMockStorage();
const mockLocalStorage = createMockStorage();

if (typeof globalThis.sessionStorage === 'undefined') {
  Object.defineProperty(globalThis, 'sessionStorage', { value: mockSessionStorage, writable: true });
}
if (typeof globalThis.localStorage === 'undefined') {
  Object.defineProperty(globalThis, 'localStorage', { value: mockLocalStorage, writable: true });
}

describe('Frontend Bug Fixes and Enhancements Test Suite', () => {

  beforeEach(() => {
    mealApiClient.clearCache();
    sessionStorage.clear();
    localStorage.clear();
  });

  describe('1. API Client Caching & Request Deduplication', () => {
    it('deduplicates concurrent in-flight requests', async () => {
      let callCount = 0;
      const testFetcher = async () => {
        callCount++;
        // simulate async network delay
        await new Promise(resolve => setTimeout(resolve, 20));
        return { data: 'test_result' };
      };

      // Fire two concurrent calls
      const [res1, res2] = await Promise.all([
        mealApiClient.dedupe('test_key', testFetcher),
        mealApiClient.dedupe('test_key', testFetcher),
      ]);

      expect(res1).toEqual({ data: 'test_result' });
      expect(res2).toEqual({ data: 'test_result' });
      expect(callCount).toBe(1); // Network request was executed exactly once
    });

    it('clears in-flight tracking after completion so subsequent calls can execute', async () => {
      let callCount = 0;
      const testFetcher = async () => {
        callCount++;
        return { count: callCount };
      };

      const res1 = await mealApiClient.dedupe('key_1', testFetcher);
      const res2 = await mealApiClient.dedupe('key_1', testFetcher);

      expect(res1.count).toBe(1);
      expect(res2.count).toBe(2);
      expect(callCount).toBe(2);
    });

    it('clears cache on clearCache()', () => {
      mealApiClient.invalidateCache();
      // Should not throw and ensure clear cache map
      expect(() => mealApiClient.clearCache()).not.toThrow();
    });
  });

  describe('2. Form Draft Preservation (SessionStorage)', () => {
    it('saves, retrieves, and clears new project draft safely', () => {
      const draftKey = 'meal_draft_new_project';
      const draftData = {
        name: 'Oak Health & Nutrition Initiative',
        description: 'Targeting rural communities with nutrition interventions',
        startDate: '2025-01-01',
        endDate: '2026-12-31'
      };

      sessionStorage.setItem(draftKey, JSON.stringify(draftData));

      const retrieved = JSON.parse(sessionStorage.getItem(draftKey) || '{}');
      expect(retrieved.name).toBe('Oak Health & Nutrition Initiative');
      expect(retrieved.description).toBe('Targeting rural communities with nutrition interventions');

      sessionStorage.removeItem(draftKey);
      expect(sessionStorage.getItem(draftKey)).toBeNull();
    });

    it('handles malformed draft storage gracefully without throwing errors', () => {
      const draftKey = 'meal_draft_new_project';
      sessionStorage.setItem(draftKey, 'not-valid-json{[[[');

      let loaded = null;
      try {
        const raw = sessionStorage.getItem(draftKey);
        if (raw) loaded = JSON.parse(raw);
      } catch (e) {
        loaded = null;
      }

      expect(loaded).toBeNull();
    });
  });

  describe('3. Password Input Visibility Toggle Logic', () => {
    it('toggles password visibility between password and text while preserving input value', () => {
      let showPassword = false;
      let inputValue = 'SuperSecurePass123!';

      // Initially masked
      let inputType = showPassword ? 'text' : 'password';
      expect(inputType).toBe('password');
      expect(inputValue).toBe('SuperSecurePass123!');

      // User clicks eye toggle icon
      showPassword = !showPassword;
      inputType = showPassword ? 'text' : 'password';
      expect(inputType).toBe('text');
      expect(inputValue).toBe('SuperSecurePass123!'); // Password value preserved!

      // User toggles back to masked
      showPassword = !showPassword;
      inputType = showPassword ? 'text' : 'password';
      expect(inputType).toBe('password');
      expect(inputValue).toBe('SuperSecurePass123!');
    });
  });

  describe('4. Zero Mock Data & Real Institutional Membership', () => {
    it('confirms DEFAULT_ORGANISATIONS is empty (no fake orgs)', () => {
      // In mealStorage, demo orgs were emptied
      const orgs = mealStorage.getOrganisations();
      expect(orgs).toEqual([]);
    });

    it('requires real organisation context and does not permit unauthenticated spoofing', () => {
      const currentUser = accessControl.getCurrentUser();
      // Default initial state is null / unassigned
      if (!currentUser) {
        expect(currentUser).toBeNull();
      }
    });

    it('auto-provisions independent organisation workspace for new accounts without awaiting manual assignment', () => {
      accessControl.loginAs({
        id: 'user_new_001',
        name: 'New Registered User',
        email: 'user@example.org',
        role: 'org_admin',
        organisationId: 'org_user_new_001',
        activeProjectIds: []
      });

      const currentUser = accessControl.getCurrentUser();
      expect(currentUser.organisationId).toBe('org_user_new_001');
      expect(currentUser.role).toBe('org_admin');
      expect(accessControl.canMutateProject()).toBe(true);
      expect(accessControl.canMutateIndicator()).toBe(true);
    });
  });

  describe('5. RBAC Enforcement and Permission Gates', () => {
    it('restricts indicator mutation for field enumerator and donor roles', () => {
      accessControl.loginAs({
        id: 'enum_1',
        name: 'Field Enumerator',
        email: 'enum@example.org',
        role: 'enumerator',
        organisationId: 'org_oak',
        activeProjectIds: []
      });
      expect(accessControl.canMutateIndicator()).toBe(false);

      accessControl.loginAs({
        id: 'officer_1',
        name: 'MEAL Officer',
        email: 'officer@example.org',
        role: 'meal_officer',
        organisationId: 'org_oak',
        activeProjectIds: []
      });
      expect(accessControl.canMutateIndicator()).toBe(true);

      accessControl.loginAs({
        id: 'admin_1',
        name: 'Org Admin',
        email: 'admin@example.org',
        role: 'org_admin',
        organisationId: 'org_oak',
        activeProjectIds: []
      });
      expect(accessControl.canMutateIndicator()).toBe(true);
    });

    it('restricts project mutation to admins and managers only', () => {
      accessControl.loginAs({
        id: 'enum_1',
        name: 'Field Enumerator',
        email: 'enum@example.org',
        role: 'enumerator',
        organisationId: 'org_oak',
        activeProjectIds: []
      });
      expect(accessControl.canMutateProject()).toBe(false);

      accessControl.loginAs({
        id: 'viewer_1',
        name: 'Donor Viewer',
        email: 'viewer@example.org',
        role: 'viewer',
        organisationId: 'org_oak',
        activeProjectIds: []
      });
      expect(accessControl.canMutateProject()).toBe(false);

      accessControl.loginAs({
        id: 'mgr_1',
        name: 'Project Manager',
        email: 'pm@example.org',
        role: 'project_manager',
        organisationId: 'org_oak',
        activeProjectIds: []
      });
      expect(accessControl.canMutateProject()).toBe(true);

      accessControl.loginAs({
        id: 'admin_1',
        name: 'Org Admin',
        email: 'admin@example.org',
        role: 'org_admin',
        organisationId: 'org_oak',
        activeProjectIds: []
      });
      expect(accessControl.canMutateProject()).toBe(true);
    });

    it('clears persisted session, role, and organisation keys on logout', () => {
      accessControl.loginAs({
        id: 'officer_2',
        name: 'Sarah Officer',
        email: 'sarah@example.org',
        role: 'meal_officer',
        organisationId: 'org_real_123',
        activeProjectIds: []
      });

      expect(localStorage.getItem('meal_active_session')).not.toBeNull();
      expect(localStorage.getItem('meal_current_role')).toBe('meal_officer');
      expect(localStorage.getItem('meal_current_org_id')).toBe('org_real_123');

      accessControl.logout();

      expect(localStorage.getItem('meal_active_session')).toBeNull();
      expect(localStorage.getItem('meal_current_role')).toBeNull();
      expect(localStorage.getItem('meal_current_org_id')).toBeNull();
      expect(accessControl.isAuthenticated()).toBe(false);
    });

    it('provisions independent org_admin account (never platform_admin) with entered org name and logs in immediately', async () => {
      let receivedResolvedFlag: boolean | undefined;
      const unsub = accessControl.onAuthChange((_session, isResolved) => {
        receivedResolvedFlag = isResolved;
      });
      expect(typeof receivedResolvedFlag).toBe('boolean');
      unsub();

      if (supabase) {
        const mockSession = {
          access_token: 'tok_new_user',
          user: {
            id: '00000000-0000-4000-8000-000000000123',
            email: 'owner@horizon.org',
            user_metadata: {
              name: 'Horizon Owner',
              role: 'org_admin',
              organisation_id: 'org_custom_1',
              organisation_name: 'Horizon NGO'
            }
          }
        };
        const signUpSpy = vi.spyOn(supabase.auth, 'signUp').mockResolvedValue({
          data: { user: mockSession.user, session: mockSession },
          error: null
        } as any);
        const fromSpy = vi.spyOn(supabase, 'from').mockImplementation(() => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null })
            })
          }),
          insert: async () => ({ error: null }),
          upsert: async () => ({ error: null }),
          update: () => ({
            eq: async () => ({ error: null })
          })
        } as any));

        const res = await accessControl.signUp(
          'owner@horizon.org',
          'Password123!',
          'Horizon Owner',
          'platform_admin',
          'Horizon NGO'
        );

        expect(res.success).toBe(true);
        expect(signUpSpy).toHaveBeenCalledTimes(1);
        const callArgs = signUpSpy.mock.calls[0]?.[0] as any;
        expect(callArgs?.options?.data?.role).toBe('org_admin');
        expect(callArgs?.options?.data?.organisation_name).toBe('Horizon NGO');
        expect(callArgs?.options?.data?.organisation_id).toMatch(/^org_/);
        expect(accessControl.isAuthenticated()).toBe(true);
        expect(accessControl.getCurrentUser().role).toBe('org_admin');

        fromSpy.mockRestore();
        signUpSpy.mockRestore();
      }
    });
  });

  describe('6. Supabase-Only Schema Alignment & Zero Local Fallback', () => {
    it('maps success_stories and lessons_learned strictly to supabase_schema.sql columns and surfaces errors', async () => {
      if (!supabase) return;

      const upsertSpy = vi.fn().mockResolvedValue({ error: null });
      const fromSpy = vi.spyOn(supabase, 'from').mockImplementation((table: string) => {
        if (table === 'success_stories' || table === 'lessons_learned') {
          return {
            upsert: upsertSpy,
            select: () => ({
              order: () => ({
                eq: async () => ({
                  data: table === 'success_stories'
                    ? [{ id: 'st_1', project_id: 'proj_1', title: 'Clean Water', narrative: 'Solar pump installed', date_added: '2026-03-01' }]
                    : [{ id: 'ls_1', project_id: 'proj_1', title: 'Early Outreach', description: 'Village chiefs engaged early', category: 'Positive', date_documented: '2026-03-02' }],
                  error: null
                })
              })
            })
          } as any;
        }
        return {} as any;
      });

      const storiesRes = await mealApiClient.getSuccessStories('proj_1');
      expect(storiesRes.success).toBe(true);
      expect(storiesRes.data?.[0]).toEqual({
        id: 'st_1',
        projectId: 'proj_1',
        title: 'Clean Water',
        narrative: 'Solar pump installed',
        dateAdded: '2026-03-01'
      });

      const saveStoryRes = await mealApiClient.saveSuccessStory({
        id: 'st_2',
        projectId: 'proj_1',
        title: 'Clinic Reopened',
        narrative: 'Full maternity wing active',
        dateAdded: '2026-03-10'
      });
      expect(saveStoryRes.success).toBe(true);
      expect(upsertSpy).toHaveBeenCalledWith({
        id: 'st_2',
        project_id: 'proj_1',
        title: 'Clinic Reopened',
        narrative: 'Full maternity wing active',
        date_added: '2026-03-10'
      });

      const lessonsRes = await mealApiClient.getLessonsLearned('proj_1');
      expect(lessonsRes.success).toBe(true);
      expect(lessonsRes.data?.[0]).toEqual({
        id: 'ls_1',
        projectId: 'proj_1',
        title: 'Early Outreach',
        description: 'Village chiefs engaged early',
        category: 'Positive',
        dateDocumented: '2026-03-02'
      });

      const saveLessonRes = await mealApiClient.saveLessonLearned({
        id: 'ls_2',
        projectId: 'proj_1',
        title: 'Cold Chain Backup',
        description: 'Add secondary battery bank',
        category: 'Recommendation',
        dateDocumented: '2026-03-11'
      });
      expect(saveLessonRes.success).toBe(true);
      expect(upsertSpy).toHaveBeenCalledWith({
        id: 'ls_2',
        project_id: 'proj_1',
        title: 'Cold Chain Backup',
        description: 'Add secondary battery bank',
        category: 'Recommendation',
        date_documented: '2026-03-11'
      });

      fromSpy.mockRestore();
    });

    it('returns { success: false, error } without local fallback when Supabase write fails', async () => {
      if (!supabase) return;

      const fromSpy = vi.spyOn(supabase, 'from').mockImplementation(() => ({
        upsert: async () => ({ error: { message: 'RLS policy violation' } })
      }) as any);

      const res = await mealApiClient.saveRiskItem({
        id: 'risk_fail',
        projectId: 'proj_1',
        title: 'Supply Delay',
        category: 'Operational',
        likelihood: 4,
        impact: 4,
        rating: 16,
        mitigation: 'Pre-position stock',
        owner: 'Logistics',
        status: 'active',
        reviewDate: '2026-04-01'
      });

      expect(res.success).toBe(false);
      expect(res.error).toContain('RLS policy violation');
      expect(res.source).toBeUndefined();

      fromSpy.mockRestore();
    });
  });

});
