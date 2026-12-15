import { describe, it, expect } from 'vitest';
import { isPrivateOrBlockedIp, validateWebhookUrlSafe } from '../server/integrationsRouter';
import {
  STANDARD_FORM_TEMPLATES,
  buildQuestionnaireFromTemplate
} from '../components/features/FormTemplatesView';
import { Project } from '../types';

describe('Form Templates Studio Conversion & Webhook SSRF Guards', () => {
  it('converts every form template into a valid multi-section Studio Questionnaire', () => {
    const mockProject: Project = {
      id: 'proj_test_123',
      organisationId: 'org_test_1',
      name: 'Clean Water Initiative',
      code: 'CWI-01',
      description: 'Test clean water WASH programme',
      status: 'Active',
      startDate: '2025-01-01',
      endDate: '2026-12-31',
      sector: 'WASH',
      location: 'Northern District'
    };

    for (const template of STANDARD_FORM_TEMPLATES) {
      const q = buildQuestionnaireFromTemplate(template, mockProject);
      expect(q.projectId).toBe(mockProject.id);
      expect(q.status).toBe('draft');
      expect(q.title).toContain(template.name);
      expect(q.schema.sections.length).toBeGreaterThan(0);

      const seenKeys = new Set<string>();
      for (const sec of q.schema.sections) {
        expect(sec.id).toBeTruthy();
        expect(sec.questions.length).toBeGreaterThan(0);
        for (const question of sec.questions) {
          expect(seenKeys.has(question.key)).toBe(false);
          seenKeys.add(question.key);
          if (question.type === 'multiple_choice_grid') {
            expect((question.gridRows || []).length).toBeGreaterThan(0);
            expect((question.gridColumns || []).length).toBeGreaterThan(0);
          }
        }
      }
    }
  });

  it('blocks private, loopback, link-local, and metadata IP addresses from webhook targets', async () => {
    expect(isPrivateOrBlockedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrBlockedIp('10.0.0.5')).toBe(true);
    expect(isPrivateOrBlockedIp('192.168.1.10')).toBe(true);
    expect(isPrivateOrBlockedIp('172.16.0.1')).toBe(true);
    expect(isPrivateOrBlockedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrBlockedIp('::1')).toBe(true);
    expect(isPrivateOrBlockedIp('8.8.8.8')).toBe(false);

    await expect(validateWebhookUrlSafe('http://localhost:3000/hook')).rejects.toThrow();
    await expect(validateWebhookUrlSafe('http://127.0.0.1:8080/hook')).rejects.toThrow();
    await expect(validateWebhookUrlSafe('http://169.254.169.254/latest/meta-data')).rejects.toThrow();
    await expect(validateWebhookUrlSafe('file:///etc/passwd')).rejects.toThrow();
  });
});
