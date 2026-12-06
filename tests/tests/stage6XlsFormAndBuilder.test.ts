import { describe, it, expect } from 'vitest';
import {
  exportFormToXlsFormWorkbook,
  parseXlsFormWorkbook,
  validateFormForDeployment,
  evaluateRelevantExpression
} from '../utils/xlsformUtils';
import { CollectionForm } from '../types';

describe('Stage 6: XLSForm Import/Export, Validation & Skip Logic', () => {
  const sampleForm: CollectionForm = {
    id: 'form_wash_01',
    projectId: 'proj_001',
    title: 'WASH Facility Assessment Survey',
    description: 'Annual WASH monitoring questionnaire',
    version: 2,
    status: 'published',
    createdAt: '2026-03-01T10:00:00Z',
    fields: [
      {
        id: 'f_consent',
        koboQuestionName: 'consent',
        label: 'Did the respondent provide informed consent?',
        fieldType: 'radio',
        required: true,
        options: ['Yes', 'No'],
        groupName: 'Consent & Identification',
        translations: {
          French: 'Le repondant a-t-il donne son consentement ?',
          Swahili: 'Je, mhojiwa ametoa idhini?'
        }
      },
      {
        id: 'f_taps',
        koboQuestionName: 'functional_taps',
        label: 'Number of functional water taps',
        fieldType: 'number',
        required: true,
        groupName: 'Water Infrastructure',
        relevant: "${consent} = 'Yes'",
        constraintExpr: '. >= 0 and . <= 500',
        constraintMessage: 'Must be between 0 and 500.',
        mappedIndicatorId: 'ind_wash_1',
        translations: {
          French: 'Nombre de robinets fonctionnels',
          Swahili: 'Idadi ya mifereji inayofanya kazi'
        }
      },
      {
        id: 'f_issues',
        koboQuestionName: 'reported_issues',
        label: 'Select any observed maintenance issues',
        fieldType: 'checkbox',
        required: false,
        options: ['Low pressure', 'Broken valve', 'Contamination risk'],
        groupName: 'Water Infrastructure',
        relevant: "${consent} = 'Yes' and ${functional_taps} <= 5"
      },
      {
        id: 'f_gps',
        koboQuestionName: 'facility_gps',
        label: 'Facility GPS Coordinates',
        fieldType: 'gps',
        required: false,
        groupName: 'Location'
      }
    ]
  };

  it('round-trips a CollectionForm through XLSX XLSForm export and import preserving groups, choices, logic, and multi-language labels', () => {
    const buffer = exportFormToXlsFormWorkbook(sampleForm);
    expect(buffer.byteLength).toBeGreaterThan(100);

    const parsed = parseXlsFormWorkbook(buffer);
    expect(parsed.title).toBe('WASH Facility Assessment Survey');
    expect(parsed.warnings).toHaveLength(0);
    expect(parsed.fields).toHaveLength(4);

    const f0 = parsed.fields[0];
    expect(f0.koboQuestionName).toBe('consent');
    expect(f0.fieldType).toBe('select');
    expect(f0.required).toBe(true);
    expect(f0.groupName).toBe('Consent & Identification');
    expect(f0.options).toEqual(['Yes', 'No']);
    expect(f0.translations?.French).toBe('Le repondant a-t-il donne son consentement ?');
    expect(f0.translations?.Swahili).toBe('Je, mhojiwa ametoa idhini?');

    const f1 = parsed.fields[1];
    expect(f1.koboQuestionName).toBe('functional_taps');
    expect(f1.fieldType).toBe('number');
    expect(f1.groupName).toBe('Water Infrastructure');
    expect(f1.relevant).toBe("${consent} = 'Yes'");
    expect(f1.constraintExpr).toBe('. >= 0 and . <= 500');
    expect(f1.constraintMessage).toBe('Must be between 0 and 500.');

    const f2 = parsed.fields[2];
    expect(f2.fieldType).toBe('checkbox');
    expect(f2.options).toEqual(['Low pressure', 'Broken valve', 'Contamination risk']);

    const f3 = parsed.fields[3];
    expect(f3.fieldType).toBe('gps');
    expect(f3.groupName).toBe('Location');
  });

  it('validates deployment readiness, catching empty titles, duplicate vars, empty choice lists, and warning on unmapped indicators', () => {
    const validRes = validateFormForDeployment(sampleForm);
    expect(validRes.valid).toBe(true);
    expect(validRes.errors).toHaveLength(0);
    expect(validRes.warnings).toHaveLength(0);

    const unmappedForm: CollectionForm = {
      ...sampleForm,
      fields: sampleForm.fields.map(f => ({ ...f, mappedIndicatorId: undefined }))
    };
    const warnRes = validateFormForDeployment(unmappedForm);
    expect(warnRes.valid).toBe(true);
    expect(warnRes.warnings.length).toBeGreaterThan(0);

    const brokenForm: CollectionForm = {
      ...sampleForm,
      title: '   ',
      fields: [
        { id: '1', koboQuestionName: 'dup_var', label: 'Q1', fieldType: 'select', required: true, options: [] },
        { id: '2', koboQuestionName: 'dup_var', label: '', fieldType: 'text', required: false }
      ]
    };
    const invalidRes = validateFormForDeployment(brokenForm);
    expect(invalidRes.valid).toBe(false);
    expect(invalidRes.errors.some(e => /title/i.test(e))).toBe(true);
    expect(invalidRes.errors.some(e => /Duplicate/i.test(e))).toBe(true);
    expect(invalidRes.errors.some(e => /empty label/i.test(e))).toBe(true);
    expect(invalidRes.errors.some(e => /at least one answer choice/i.test(e))).toBe(true);
  });

  it('evaluates XLSForm relevant conditional expressions accurately', () => {
    const fields = sampleForm.fields;

    expect(
      evaluateRelevantExpression("${consent} = 'Yes'", { f_consent: 'Yes' }, fields)
    ).toBe(true);
    expect(
      evaluateRelevantExpression("${consent} = 'Yes'", { f_consent: 'No' }, fields)
    ).toBe(false);

    expect(
      evaluateRelevantExpression(
        "${consent} = 'Yes' and ${functional_taps} <= 5",
        { f_consent: 'Yes', f_taps: 3 },
        fields
      )
    ).toBe(true);

    expect(
      evaluateRelevantExpression(
        "${consent} = 'Yes' and ${functional_taps} <= 5",
        { f_consent: 'Yes', f_taps: 12 },
        fields
      )
    ).toBe(false);

    expect(
      evaluateRelevantExpression(
        "selected(${reported_issues}, 'Broken valve') or ${functional_taps} > 10",
        { f_issues: ['Low pressure', 'Broken valve'], f_taps: 2 },
        fields
      )
    ).toBe(true);
  });
});
