import { describe, it, expect } from 'vitest';
import {
  applySmartValidationDefaults,
  clearSkippedAnswers,
  computeQuestionnaireFlow,
  evaluateSkipLogic,
  evaluateSubmissionQualityFlags,
  flattenSubmissionsToCsv,
  getGridValidationDetails,
  getQuestionDirectory,
  haversineDistanceMeters,
  resolveSectionNavigationAction,
  stripHiddenAnswers,
  validateFullSubmission,
  validateQuestionAnswer
} from '../utils/questionnaireEngine';
import { buildDataSheetPayload } from '../services/fieldStudioService';
import {
  Questionnaire,
  QuestionnaireQuestion,
  StudioFormSubmission
} from '../types';

const makeQuestionnaire = (overrides?: Partial<Questionnaire>): Questionnaire => ({
  id: 'q_test_1',
  projectId: 'proj_1',
  title: 'Community Water Access Survey',
  description: 'Domain-agnostic survey',
  status: 'active',
  schema: {
    sections: [
      {
        id: 'sec_1',
        title: 'Demographics & Dates',
        questions: [
          {
            id: 'q_age',
            key: 'respondent_age',
            label: 'Respondent Age',
            type: 'age',
            required: true
          },
          {
            id: 'q_birth_year',
            key: 'birth_year',
            label: 'Birth Year',
            type: 'year',
            required: false
          },
          {
            id: 'q_email',
            key: 'contact_email',
            label: 'Contact Email',
            type: 'email',
            required: false
          },
          {
            id: 'q_start_date',
            key: 'start_date',
            label: 'Start Date',
            type: 'date',
            required: false
          },
          {
            id: 'q_end_date',
            key: 'end_date',
            label: 'End Date',
            type: 'date',
            required: false,
            validation: { mustBeOnOrAfterQuestionId: 'q_start_date' }
          }
        ]
      },
      {
        id: 'sec_2',
        title: 'Satisfaction & Conditional Follow-up',
        questions: [
          {
            id: 'q_used_service',
            key: 'used_service',
            label: 'Did household access the service?',
            type: 'single_choice',
            required: true,
            options: ['Yes', 'No']
          },
          {
            id: 'q_reason_no',
            key: 'reason_no',
            label: 'Primary reason for non-access',
            type: 'short_text',
            required: true,
            skipLogic: {
              enabled: true,
              matchType: 'all',
              conditions: [
                {
                  id: 'c1',
                  sourceQuestionId: 'q_used_service',
                  operator: 'equals',
                  value: 'No'
                }
              ]
            }
          },
          { id: 'q_r1', key: 'r1', label: 'Rate Q1', type: 'rating', required: false, ratingMax: 5 },
          { id: 'q_r2', key: 'r2', label: 'Rate Q2', type: 'rating', required: false, ratingMax: 5 },
          { id: 'q_r3', key: 'r3', label: 'Rate Q3', type: 'rating', required: false, ratingMax: 5 },
          { id: 'q_r4', key: 'r4', label: 'Rate Q4', type: 'rating', required: false, ratingMax: 5 },
          { id: 'q_r5', key: 'r5', label: 'Rate Q5', type: 'rating', required: false, ratingMax: 5 }
        ]
      }
    ]
  },
  settings: {
    capture_gps: true,
    min_expected_seconds_per_question: 4,
    flag_odd_hours: true,
    odd_hours_start: 23,
    odd_hours_end: 5,
    allow_duplicate_gps: false,
    gps_low_accuracy_threshold_meters: 50,
    gps_cluster_radius_meters: 15,
    gps_cluster_window_minutes: 10
  },
  ...overrides
});

describe('Questionnaire Engine — Smart Validations', () => {
  it('enforces Age integer bounds (0..120) and issues non-blocking soft warning above 105', () => {
    const qAge: QuestionnaireQuestion = {
      id: 'q_age',
      key: 'age',
      label: 'Participant Age',
      type: 'age',
      required: true
    };
    const badNegative = validateQuestionAnswer(qAge, -3);
    expect(badNegative.valid).toBe(false);

    const badDecimal = validateQuestionAnswer(qAge, 24.5);
    expect(badDecimal.valid).toBe(false);

    const badOverMax = validateQuestionAnswer(qAge, 130);
    expect(badOverMax.valid).toBe(false);

    const softWarn = validateQuestionAnswer(qAge, 110);
    expect(softWarn.valid).toBe(true);
    expect(softWarn.warnings.length).toBe(1);
  });

  it('caps Birth Year at current year while general Year allows +10 future years', () => {
    const currentYear = new Date().getFullYear();
    const birthQ: QuestionnaireQuestion = {
      id: 'q_by',
      key: 'birth_year',
      label: 'Year of Birth',
      type: 'year',
      required: false
    };
    const birthRules = applySmartValidationDefaults(birthQ);
    expect(birthRules.max).toBe(currentYear);
    expect(validateQuestionAnswer(birthQ, currentYear + 1).valid).toBe(false);

    const targetYearQ: QuestionnaireQuestion = {
      id: 'q_ty',
      key: 'target_year',
      label: 'Target Reporting Year',
      type: 'year',
      required: false
    };
    expect(validateQuestionAnswer(targetYearQ, currentYear + 2).valid).toBe(true);
  });

  it('validates email, phone, percentage, and cross-field End Date >= Start Date', () => {
    const questionnaire = makeQuestionnaire();
    const invalidRes = validateFullSubmission(questionnaire.schema, {
      q_age: 32,
      q_email: 'not-an-email',
      q_start_date: '2026-05-10',
      q_end_date: '2026-05-01',
      q_used_service: 'Yes'
    });
    expect(invalidRes.valid).toBe(false);
    expect(invalidRes.errorsByQuestionId.q_email?.length).toBeGreaterThan(0);
    expect(invalidRes.errorsByQuestionId.q_end_date?.length).toBeGreaterThan(0);

    const validRes = validateFullSubmission(questionnaire.schema, {
      q_age: 32,
      q_email: 'enumerator@ngo-partner.org',
      q_start_date: '2026-05-01',
      q_end_date: '2026-05-10',
      q_used_service: 'Yes'
    });
    expect(validRes.valid).toBe(true);
  });
});

describe('Questionnaire Engine — Skip Logic & Stripping', () => {
  it('evaluates All/Any operators and strips hidden answers on submit', () => {
    const questionnaire = makeQuestionnaire();
    expect(
      evaluateSkipLogic(questionnaire.schema.sections[1].questions[1].skipLogic, {
        q_used_service: 'Yes'
      })
    ).toBe(false);

    expect(
      evaluateSkipLogic(questionnaire.schema.sections[1].questions[1].skipLogic, {
        q_used_service: 'No'
      })
    ).toBe(true);

    // If user previously typed reason_no then changed answer to Yes, hidden field must be cleared
    const stripped = stripHiddenAnswers(questionnaire.schema, {
      q_age: 40,
      q_used_service: 'Yes',
      q_reason_no: 'Distance too far'
    });
    expect(stripped.q_reason_no).toBeUndefined();
    expect(stripped.q_age).toBe(40);
  });
});

describe('Questionnaire Engine — Automated Quality & Fraud Flags', () => {
  it('detects TOO_FAST, GPS_MISSING, GPS_LOW_ACCURACY, GPS_DUPLICATE_CLUSTER, ODD_HOURS, and STRAIGHT_LINING', () => {
    const questionnaire = makeQuestionnaire();

    const baseTime = new Date(2026, 6, 15, 1, 15, 0); // 01:15 AM local -> ODD_HOURS
    const peerSub: StudioFormSubmission = {
      id: 'sub_peer_1',
      questionnaireId: questionnaire.id,
      projectId: questionnaire.projectId,
      collectorName: 'Collector Alpha',
      answers: { q_age: 30, q_used_service: 'Yes' },
      startedAt: new Date(baseTime.getTime() - 120_000).toISOString(),
      submittedAt: new Date(baseTime.getTime() - 60_000).toISOString(),
      durationSeconds: 60,
      gpsLat: 0.347596,
      gpsLng: 32.58252,
      gpsAccuracyMeters: 10,
      collectedOffline: false,
      reviewStatus: 'pending'
    };

    const suspectSub: StudioFormSubmission = {
      id: 'sub_suspect',
      questionnaireId: questionnaire.id,
      projectId: questionnaire.projectId,
      collectorName: 'Collector Beta',
      answers: {
        q_age: 35,
        q_used_service: 'Yes',
        q_r1: 4,
        q_r2: 4,
        q_r3: 4,
        q_r4: 4,
        q_r5: 4
      },
      startedAt: new Date(baseTime.getTime() - 5000).toISOString(),
      submittedAt: baseTime.toISOString(),
      durationSeconds: 5, // TOO_FAST for 11 visible questions * 4s
      gpsLat: 0.3476,
      gpsLng: 32.58253, // ~1.2m from peerSub within 1 minute -> GPS_DUPLICATE_CLUSTER
      gpsAccuracyMeters: 85, // > 50m -> GPS_LOW_ACCURACY
      collectedOffline: true,
      reviewStatus: 'pending'
    };

    const dist = haversineDistanceMeters(
      Number(peerSub.gpsLat),
      Number(peerSub.gpsLng),
      Number(suspectSub.gpsLat),
      Number(suspectSub.gpsLng)
    );
    expect(dist).toBeLessThan(15);

    const flags = evaluateSubmissionQualityFlags({
      submission: suspectSub,
      questionnaire,
      existingSubmissions: [peerSub]
    });

    const types = flags.map(f => f.flagType);
    expect(types).toContain('TOO_FAST');
    expect(types).toContain('GPS_LOW_ACCURACY');
    expect(types).toContain('GPS_DUPLICATE_CLUSTER');
    expect(types).toContain('ODD_HOURS');
    expect(types).toContain('STRAIGHT_LINING');

    const missingGpsSub: StudioFormSubmission = {
      ...suspectSub,
      id: 'sub_no_gps',
      gpsLat: null,
      gpsLng: null,
      gpsAccuracyMeters: null
    };
    const missingFlags = evaluateSubmissionQualityFlags({
      submission: missingGpsSub,
      questionnaire,
      existingSubmissions: []
    });
    expect(missingFlags.map(f => f.flagType)).toContain('GPS_MISSING');
  });

  it('flattens submissions to RFC4180 CSV with spreadsheet formula-injection protection', () => {
    const questionnaire = makeQuestionnaire();
    const csv = flattenSubmissionsToCsv(questionnaire, [
      {
        id: 'sub_csv_1',
        questionnaireId: questionnaire.id,
        projectId: questionnaire.projectId,
        collectorName: '=HYPERLINK("http://evil")',
        answers: { q_age: 29, q_used_service: 'Yes' },
        startedAt: '2026-06-01T10:00:00Z',
        submittedAt: '2026-06-01T10:05:00Z',
        durationSeconds: 300,
        gpsLat: 0.34,
        gpsLng: 32.58,
        gpsAccuracyMeters: 12,
        collectedOffline: false,
        reviewStatus: 'approved',
        flags: []
      }
    ]);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain('Respondent Age');
    expect(csv).toContain('29');
  });
});

describe('Questionnaire Engine — Google-Forms Option Routing & Early Termination', () => {
  const buildBranchingQuestionnaire = (): Questionnaire => ({
    id: 'q_branch',
    projectId: 'proj_1',
    title: 'Household Intake & Service Audit',
    description: '',
    status: 'active',
    schema: {
      sections: [
        {
          id: 'sec_consent',
          title: 'Consent & Screening',
          questions: [
            {
              id: 'q_consent',
              key: 'consent',
              label: 'Do you consent to this interview?',
              type: 'single_choice',
              required: true,
              options: ['Yes', 'No', 'Jump Straight to Feedback'],
              enableOptionRouting: true,
              optionRouting: {
                No: { action: 'end_early' },
                'Jump Straight to Feedback': { action: 'section', targetId: 'sec_feedback' }
              }
            },
            {
              id: 'q_after_consent',
              key: 'after_consent',
              label: 'Household Head Name',
              type: 'short_text',
              required: true
            }
          ]
        },
        {
          id: 'sec_demographics',
          title: 'Demographics',
          questions: [
            {
              id: 'q_members',
              key: 'members',
              label: 'Household Members',
              type: 'number',
              required: true
            }
          ]
        },
        {
          id: 'sec_feedback',
          title: 'Service Matrix',
          questions: [
            {
              id: 'q_grid',
              key: 'service_grid',
              label: 'Service Feedback',
              type: 'multiple_choice_grid',
              required: false,
              requireResponsePerRow: true,
              limitOneResponsePerColumn: false,
              allowMultiplePerRow: false,
              gridRows: [
                { id: 'r_staff', key: 'staff', label: 'Staff listened well' },
                { id: 'r_wait', key: 'wait', label: 'Waiting time was reasonable' }
              ],
              gridColumns: ['Disagree', 'Neutral', 'Agree']
            }
          ]
        }
      ]
    },
    settings: {
      capture_gps: false,
      min_expected_seconds_per_question: 5,
      flag_odd_hours: false,
      allow_duplicate_gps: true
    }
  });

  it('numbers questions cleanly across sections for condition & routing dropdowns', () => {
    const q = buildBranchingQuestionnaire();
    const dir = getQuestionDirectory(q.schema);
    expect(dir.map(d => d.displayLabel)).toEqual([
      'Q1 - Do you consent to this interview?',
      'Q2 - Household Head Name',
      'Q3 - Household Members',
      'Q4 - Service Feedback'
    ]);
  });

  it('triggers early termination, skips downstream required fields, auto-clears phantom answers, and exempts TOO_FAST', () => {
    const q = buildBranchingQuestionnaire();

    // Enumerator first entered Yes + filled Sec 2 & Sec 3, then went back & switched Consent -> No
    const dirtyAnswers = {
      q_consent: 'No',
      q_after_consent: 'Jane Doe',
      q_members: 4,
      q_grid: { r_staff: 'Agree', r_wait: 'Agree' }
    };

    const flow = computeQuestionnaireFlow(q.schema, dirtyAnswers);
    expect(flow.earlyTermination?.triggered).toBe(true);
    expect(flow.visibleQuestions.map(item => item.id)).toEqual(['q_consent']);

    const nav = resolveSectionNavigationAction(q.schema, 0, dirtyAnswers);
    expect(nav.action).toBe('end_early');
    expect(nav.nextSectionIndex).toBeNull();

    // Skipped required questions (q_after_consent, q_members, q_grid) must NOT fail validation
    const validation = validateFullSubmission(q.schema, dirtyAnswers);
    expect(validation.valid).toBe(true);

    // Auto-clearing removes all phantom answers from bypassed/terminated questions
    const cleared = clearSkippedAnswers(q.schema, dirtyAnswers);
    expect(cleared).toEqual({ q_consent: 'No' });

    // Early-terminated 2-second screening interview must NOT be flagged TOO_FAST
    const flags = evaluateSubmissionQualityFlags({
      submission: {
        id: 'sub_early_1',
        questionnaireId: q.id,
        projectId: q.projectId,
        collectorName: 'Collector A',
        answers: cleared,
        startedAt: '2026-06-01T10:00:00Z',
        submittedAt: '2026-06-01T10:00:02Z',
        durationSeconds: 2,
        collectedOffline: false,
        reviewStatus: 'pending',
        terminatedEarly: true,
        terminationReason: flow.earlyTermination?.reason
      },
      questionnaire: q,
      existingSubmissions: []
    });
    expect(flags.map(f => f.flagType)).not.toContain('TOO_FAST');
  });

  it('jumps directly from Section 1 to Section 3 and skips Section 2 cleanly', () => {
    const q = buildBranchingQuestionnaire();
    const answers = {
      q_consent: 'Jump Straight to Feedback',
      q_members: 99, // leftover from bypassed section 2
      q_grid: { r_staff: 'Agree', r_wait: 'Neutral' }
    };

    const nav = resolveSectionNavigationAction(q.schema, 0, answers);
    expect(nav.action).toBe('section');
    expect(nav.nextSectionIndex).toBe(2);

    const flow = computeQuestionnaireFlow(q.schema, answers);
    expect(flow.visibleSectionIds.has('sec_demographics')).toBe(false);
    expect(flow.visibleQuestionIds.has('q_members')).toBe(false);

    // Required q_members in skipped Section 2 is exempt; grid in Section 3 passes
    expect(validateFullSubmission(q.schema, answers).valid).toBe(true);
    expect(clearSkippedAnswers(q.schema, answers).q_members).toBeUndefined();
  });
});

describe('Questionnaire Engine — Multiple Choice Grid Validation, CSV & Data Sheet Expansion', () => {
  const gridQuestion: QuestionnaireQuestion = {
    id: 'q_grid_1',
    key: 'facility_rating',
    label: 'Facility Feedback',
    type: 'multiple_choice_grid',
    required: false,
    requireResponsePerRow: true,
    limitOneResponsePerColumn: true,
    allowMultiplePerRow: false,
    gridRows: [
      { id: 'r1', key: 'cleanliness', label: 'Cleanliness' },
      { id: 'r2', key: 'staff', label: 'Staff Courtesy' }
    ],
    gridColumns: ['Poor', 'Fair', 'Good']
  };

  it('validates requireResponsePerRow and limitOneResponsePerColumn per row & column', () => {
    const missingRowRes = getGridValidationDetails(gridQuestion, { r1: 'Good' });
    expect(missingRowRes.missingRowIds).toEqual(['r2']);
    expect(missingRowRes.errors[0]).toContain('Staff Courtesy');

    const duplicateColRes = getGridValidationDetails(gridQuestion, {
      r1: 'Good',
      r2: 'Good'
    });
    expect(duplicateColRes.duplicateColumns).toEqual(['Good']);
    expect(validateQuestionAnswer(gridQuestion, { r1: 'Good', r2: 'Good' }).valid).toBe(false);

    const validRes = validateQuestionAnswer(gridQuestion, { r1: 'Fair', r2: 'Good' });
    expect(validRes.valid).toBe(true);
  });

  it('flattens Multiple Choice Grid rows into clean CSV and categorical Data Sheet columns without [object Object]', () => {
    const multiGridQ: QuestionnaireQuestion = {
      ...gridQuestion,
      allowMultiplePerRow: true,
      limitOneResponsePerColumn: false
    };
    const questionnaire: Questionnaire = {
      id: 'q_csv_grid',
      projectId: 'proj_1',
      title: 'Clinic Survey',
      description: '',
      status: 'active',
      schema: {
        sections: [
          {
            id: 'sec_1',
            title: 'Consent',
            questions: [
              {
                id: 'q_consent',
                key: 'consent',
                label: 'Consent',
                type: 'single_choice',
                required: true,
                options: ['Yes', 'No'],
                enableOptionRouting: true,
                optionRouting: { No: { action: 'end_early' } }
              }
            ]
          },
          {
            id: 'sec_2',
            title: 'Feedback',
            questions: [multiGridQ]
          }
        ]
      },
      settings: {
        capture_gps: false,
        min_expected_seconds_per_question: 4,
        flag_odd_hours: false,
        allow_duplicate_gps: true
      }
    };

    const fullSub: StudioFormSubmission = {
      id: 'sub_grid_full',
      questionnaireId: questionnaire.id,
      projectId: questionnaire.projectId,
      collectorName: 'Collector 1',
      answers: {
        q_consent: 'Yes',
        q_grid_1: {
          r1: ['Fair', 'Good'],
          r2: 'Good'
        }
      },
      startedAt: '2026-06-10T09:00:00Z',
      submittedAt: '2026-06-10T09:02:00Z',
      durationSeconds: 120,
      collectedOffline: false,
      reviewStatus: 'approved'
    };

    const earlySub: StudioFormSubmission = {
      id: 'sub_grid_early',
      questionnaireId: questionnaire.id,
      projectId: questionnaire.projectId,
      collectorName: 'Collector 2',
      answers: {
        q_consent: 'No'
      },
      startedAt: '2026-06-10T09:05:00Z',
      submittedAt: '2026-06-10T09:05:04Z',
      durationSeconds: 4,
      collectedOffline: false,
      reviewStatus: 'pending',
      terminatedEarly: true,
      terminationReason: 'Consent: No'
    };

    const csv = flattenSubmissionsToCsv(questionnaire, [fullSub, earlySub]);
    expect(csv).toContain('Facility Feedback [Cleanliness]');
    expect(csv).toContain('Facility Feedback [Staff Courtesy]');
    expect(csv).toContain('Fair; Good');
    expect(csv).toContain('Terminated Early');
    expect(csv).toContain('Consent: No');
    expect(csv).not.toContain('[object Object]');

    const { columnsSchema, rowsData } = buildDataSheetPayload(questionnaire, [fullSub, earlySub]);
    const cleanCol = columnsSchema.find(c => c.label === 'Facility Feedback [Cleanliness]');
    const staffCol = columnsSchema.find(c => c.label === 'Facility Feedback [Staff Courtesy]');
    expect(cleanCol?.type).toBe('categorical');
    expect(staffCol?.type).toBe('categorical');

    expect(rowsData[0][cleanCol!.key]).toBe('Fair; Good');
    expect(rowsData[0][staffCol!.key]).toBe('Good');
    expect(rowsData[0].terminated_early).toBe('No');

    // Early terminated row leaves skipped grid columns blank
    expect(rowsData[1][cleanCol!.key]).toBe('');
    expect(rowsData[1][staffCol!.key]).toBe('');
    expect(rowsData[1].terminated_early).toBe('Yes');
    expect(rowsData[1].termination_reason).toBe('Consent: No');
  });
});
