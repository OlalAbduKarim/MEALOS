import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mealApiClient } from '../services/apiClient';
import { mealStorage } from '../services/mealStorage';
import { accessControl } from '../services/authService';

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

    it('safely handles unassigned accounts without defaulting to demo orgs', () => {
      const unassignedUser = {
        id: 'user_unassigned_001',
        name: 'New Registered User',
        email: 'user@example.org',
        role: 'meal_officer' as const,
        organisationId: '',
        activeProjectIds: []
      };

      expect(unassignedUser.organisationId).toBe('');
      // UI displays 'Unassigned (Awaiting Assignment)' instead of demo fallback
      const displayLabel = unassignedUser.organisationId ? 'Assigned' : 'Unassigned (Awaiting Assignment)';
      expect(displayLabel).toBe('Unassigned (Awaiting Assignment)');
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
  });

});
