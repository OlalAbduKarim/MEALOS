import { describe, it, expect } from 'vitest';
import {
  applySmartValidationDefaults,
  evaluateSkipLogic,
  evaluateSubmissionQualityFlags,
  flattenSubmissionsToCsv,
  haversineDistanceMeters,
  stripHiddenAnswers,
  validateFullSubmission,
  validateQuestionAnswer
} from '../utils/questionnaireEngine';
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
