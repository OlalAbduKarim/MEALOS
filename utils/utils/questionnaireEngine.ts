import {
  Questionnaire,
  QuestionnaireQuestion,
  QuestionnaireSchema,
  QuestionnaireSection,
  QuestionValidationRules,
  SkipLogicCondition,
  SkipLogicGroup,
  StudioFormSubmission,
  SubmissionFlag
} from '../types';

export interface QuestionValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface SubmissionValidationSummary {
  valid: boolean;
  errorsByQuestionId: Record<string, string[]>;
  warningsByQuestionId: Record<string, string[]>;
}

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;
const PHONE_REGEX = /^[+]?[\d\s\-()]{7,20}$/;
const YEAR_REGEX = /^\d{4}$/;

export const sanitizeQuestionKey = (label: string, existingKeys: string[] = []): string => {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'field';

  let candidate = base;
  let counter = 2;
  const taken = new Set(existingKeys);
  while (taken.has(candidate)) {
    candidate = `${base}_${counter++}`;
  }
  return candidate;
};

export const applySmartValidationDefaults = (
  question: QuestionnaireQuestion,
  forceOverwrite = false
): QuestionValidationRules => {
  const current = { ...(question.validation || {}) };
  const label = (question.label || '').trim();
  const currentYear = new Date().getFullYear();

  const shouldSet = (existingVal: unknown) =>
    forceOverwrite || existingVal === undefined || existingVal === null || existingVal === '';

  if (question.type === 'age' || /\bage\b/i.test(label)) {
    if (shouldSet(current.min)) current.min = 0;
    if (shouldSet(current.max)) current.max = 120;
    if (shouldSet(current.integerOnly)) current.integerOnly = true;
    if (shouldSet(current.softWarningMax)) current.softWarningMax = 105;
    if (shouldSet(current.softWarningMessage)) {
      current.softWarningMessage = 'Unusual age (>105). Please double-check with the respondent.';
    }
    current.smartRuleTag = 'age';
    return current;
  }

  if (question.type === 'year' || /\byear\b/i.test(label)) {
    const isBirthYear = /\bbirth\b/i.test(label);
    if (shouldSet(current.min)) current.min = 1900;
    if (shouldSet(current.max) || (isBirthYear && Number(current.max) > currentYear)) {
      current.max = isBirthYear ? currentYear : currentYear + 10;
    }
    if (shouldSet(current.integerOnly)) current.integerOnly = true;
    if (shouldSet(current.regexPattern)) current.regexPattern = '^\\d{4}$';
    if (shouldSet(current.regexMessage)) current.regexMessage = 'Enter a 4-digit year (YYYY).';
    current.smartRuleTag = isBirthYear ? 'birth_year' : 'year';
    return current;
  }

  if (question.type === 'email' || /\be-?mail\b/i.test(label)) {
    if (shouldSet(current.regexPattern)) current.regexPattern = EMAIL_REGEX.source;
    if (shouldSet(current.regexMessage)) current.regexMessage = 'Enter a valid email address.';
    current.smartRuleTag = 'email';
    return current;
  }

  if (question.type === 'phone' || /\b(phone|tel|telephone|mobile)\b/i.test(label)) {
    if (shouldSet(current.regexPattern)) current.regexPattern = PHONE_REGEX.source;
    if (shouldSet(current.regexMessage)) {
      current.regexMessage = 'Enter a valid phone number (7–20 digits, spaces, +, -, or parentheses).';
    }
    current.smartRuleTag = 'phone';
    return current;
  }

  if (/%|\bpercent(age)?\b/i.test(label) && (question.type === 'number' || question.type === 'decimal')) {
    if (shouldSet(current.min)) current.min = 0;
    if (shouldSet(current.max)) current.max = 100;
    current.smartRuleTag = 'percentage';
    return current;
  }

  return current;
};

export const isAnswerPresent = (value: unknown): boolean => {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'boolean') return true;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if ('lat' in obj && 'lng' in obj) {
      return typeof obj.lat === 'number' && typeof obj.lng === 'number';
    }
    return Object.keys(obj).length > 0;
  }
  return false;
};

const evaluateCondition = (
  condition: SkipLogicCondition,
  answers: Record<string, any>
): boolean => {
  const rawAnswer = answers[condition.sourceQuestionId];
  const answered = isAnswerPresent(rawAnswer);

  switch (condition.operator) {
    case 'is_answered':
      return answered;
    case 'is_empty':
      return !answered;
    case 'equals': {
      if (!answered) return false;
      if (Array.isArray(rawAnswer)) {
        return rawAnswer.map(v => String(v).toLowerCase()).includes(String(condition.value ?? '').toLowerCase());
      }
      return String(rawAnswer).trim().toLowerCase() === String(condition.value ?? '').trim().toLowerCase();
    }
    case 'not_equals': {
      if (!answered) return true;
      if (Array.isArray(rawAnswer)) {
        return !rawAnswer.map(v => String(v).toLowerCase()).includes(String(condition.value ?? '').toLowerCase());
      }
      return String(rawAnswer).trim().toLowerCase() !== String(condition.value ?? '').trim().toLowerCase();
    }
    case 'contains': {
      if (!answered) return false;
      const needle = String(condition.value ?? '').trim().toLowerCase();
      if (!needle) return true;
      if (Array.isArray(rawAnswer)) {
        return rawAnswer.some(item => String(item).toLowerCase().includes(needle));
      }
      return String(rawAnswer).toLowerCase().includes(needle);
    }
    case 'greater_than': {
      if (!answered) return false;
      const numA = Number(rawAnswer);
      const numB = Number(condition.value);
      return Number.isFinite(numA) && Number.isFinite(numB) && numA > numB;
    }
    case 'less_than': {
      if (!answered) return false;
      const numA = Number(rawAnswer);
      const numB = Number(condition.value);
      return Number.isFinite(numA) && Number.isFinite(numB) && numA < numB;
    }
    default:
      return true;
  }
};

export const evaluateSkipLogic = (
  skipLogic: SkipLogicGroup | undefined,
  answers: Record<string, any>
): boolean => {
  if (!skipLogic || !skipLogic.enabled || !skipLogic.conditions || skipLogic.conditions.length === 0) {
    return true;
  }
  const validConditions = skipLogic.conditions.filter(c => Boolean(c.sourceQuestionId));
  if (validConditions.length === 0) return true;

  if (skipLogic.matchType === 'any') {
    return validConditions.some(cond => evaluateCondition(cond, answers));
  }
  return validConditions.every(cond => evaluateCondition(cond, answers));
};

export const getVisibleSections = (
  schema: QuestionnaireSchema,
  answers: Record<string, any>
): QuestionnaireSection[] => {
  return (schema?.sections || []).filter(sec => evaluateSkipLogic(sec.skipLogic, answers));
};

export const getVisibleQuestionsForSection = (
  section: QuestionnaireSection,
  answers: Record<string, any>
): QuestionnaireQuestion[] => {
  if (!evaluateSkipLogic(section.skipLogic, answers)) return [];
  return (section.questions || []).filter(q => evaluateSkipLogic(q.skipLogic, answers));
};

export const getAllVisibleQuestions = (
  schema: QuestionnaireSchema,
  answers: Record<string, any>
): QuestionnaireQuestion[] => {
  const result: QuestionnaireQuestion[] = [];
  for (const section of schema?.sections || []) {
    if (!evaluateSkipLogic(section.skipLogic, answers)) continue;
    for (const q of section.questions || []) {
      if (evaluateSkipLogic(q.skipLogic, answers)) {
        result.push(q);
      }
    }
  }
  return result;
};

export const stripHiddenAnswers = (
  schema: QuestionnaireSchema,
  answers: Record<string, any>
): Record<string, any> => {
  const visibleIds = new Set(getAllVisibleQuestions(schema, answers).map(q => q.id));
  const cleaned: Record<string, any> = {};
  for (const [key, val] of Object.entries(answers || {})) {
    if (visibleIds.has(key)) {
      cleaned[key] = val;
    }
  }
  return cleaned;
};

export const validateQuestionAnswer = (
  question: QuestionnaireQuestion,
  rawValue: unknown,
  allAnswers: Record<string, any> = {},
  schema?: QuestionnaireSchema
): QuestionValidationResult => {
  const errors: string[] = [];
  const warnings: string[] = [];
  const rules = applySmartValidationDefaults(question);
  const present = isAnswerPresent(rawValue);

  if (question.required && !present) {
    errors.push(`"${question.label}" is required.`);
    return { valid: false, errors, warnings };
  }

  if (!present) {
    return { valid: true, errors, warnings };
  }

  const strVal = typeof rawValue === 'string' ? rawValue.trim() : String(rawValue);

  // Numeric checks (number, decimal, age, year, rating)
  const isNumericType =
    question.type === 'number' ||
    question.type === 'decimal' ||
    question.type === 'age' ||
    question.type === 'year' ||
    question.type === 'rating';

  if (isNumericType) {
    const num = Number(rawValue);
    if (!Number.isFinite(num) || strVal === '') {
      errors.push(`"${question.label}" must be a valid number.`);
      return { valid: false, errors, warnings };
    }

    if ((question.type === 'number' || question.type === 'age' || question.type === 'year' || rules.integerOnly) && !Number.isInteger(num)) {
      errors.push(`"${question.label}" must be a whole number (no decimals).`);
    }

    if (question.type === 'year' && !YEAR_REGEX.test(strVal)) {
      errors.push(`"${question.label}" must be a valid 4-digit year.`);
    }

    if (rules.min !== undefined && num < rules.min) {
      errors.push(`"${question.label}" must be at least ${rules.min}.`);
    }
    if (rules.max !== undefined && num > rules.max) {
      errors.push(`"${question.label}" must be no greater than ${rules.max}.`);
    }

    if (question.type === 'rating') {
      const maxRating = question.ratingMax || 5;
      if (num < 1 || num > maxRating) {
        errors.push(`"${question.label}" rating must be between 1 and ${maxRating}.`);
      }
    }

    if (rules.softWarningMax !== undefined && num > rules.softWarningMax) {
      warnings.push(
        rules.softWarningMessage ||
          `Value (${num}) is unusually high for "${question.label}". Please verify.`
      );
    }
    if (rules.softWarningMin !== undefined && num < rules.softWarningMin) {
      warnings.push(
        rules.softWarningMessage ||
          `Value (${num}) is unusually low for "${question.label}". Please verify.`
      );
    }
  }

  // String length & regex checks
  if (question.type === 'short_text' || question.type === 'long_text' || question.type === 'email' || question.type === 'phone') {
    if (rules.minLength !== undefined && strVal.length < rules.minLength) {
      errors.push(`"${question.label}" must be at least ${rules.minLength} characters.`);
    }
    if (rules.maxLength !== undefined && strVal.length > rules.maxLength) {
      errors.push(`"${question.label}" cannot exceed ${rules.maxLength} characters.`);
    }
  }

  if (question.type === 'email' && !EMAIL_REGEX.test(strVal)) {
    errors.push(rules.regexMessage || `"${question.label}" must be a valid email address.`);
  }

  if (question.type === 'phone' && !PHONE_REGEX.test(strVal)) {
    errors.push(rules.regexMessage || `"${question.label}" must be a valid phone number.`);
  }

  if (rules.regexPattern && question.type !== 'email' && question.type !== 'phone' && question.type !== 'year') {
    try {
      const re = new RegExp(rules.regexPattern);
      if (!re.test(strVal)) {
        errors.push(rules.regexMessage || `"${question.label}" format is invalid.`);
      }
    } catch {
      // Ignore malformed custom regex in UI builder
    }
  }

  // Date & cross-field date comparisons
  if (question.type === 'date') {
    const parsed = Date.parse(strVal);
    if (Number.isNaN(parsed)) {
      errors.push(`"${question.label}" must be a valid date.`);
    } else {
      const allQuestions = (schema?.sections || []).flatMap(s => s.questions);
      if (rules.mustBeOnOrAfterQuestionId) {
        const refVal = allAnswers[rules.mustBeOnOrAfterQuestionId];
        if (isAnswerPresent(refVal)) {
          const refDate = Date.parse(String(refVal));
          if (!Number.isNaN(refDate) && parsed < refDate) {
            const refLabel =
              allQuestions.find(q => q.id === rules.mustBeOnOrAfterQuestionId)?.label || 'reference date';
            errors.push(`"${question.label}" cannot be earlier than "${refLabel}".`);
          }
        }
      } else if (/\b(end|completion|exit)\s*date\b/i.test(question.label)) {
        // Automatic cross-field check when paired with an explicit Start Date question
        const startQ = allQuestions.find(
          q => q.id !== question.id && q.type === 'date' && /\b(start|begin|opening|intake)\s*date\b/i.test(q.label)
        );
        if (startQ && isAnswerPresent(allAnswers[startQ.id])) {
          const startParsed = Date.parse(String(allAnswers[startQ.id]));
          if (!Number.isNaN(startParsed) && parsed < startParsed) {
            errors.push(`"${question.label}" cannot be earlier than "${startQ.label}".`);
          }
        }
      }

      if (rules.mustBeOnOrBeforeQuestionId) {
        const refVal = allAnswers[rules.mustBeOnOrBeforeQuestionId];
        if (isAnswerPresent(refVal)) {
          const refDate = Date.parse(String(refVal));
          if (!Number.isNaN(refDate) && parsed > refDate) {
            const refLabel =
              allQuestions.find(q => q.id === rules.mustBeOnOrBeforeQuestionId)?.label || 'reference date';
            errors.push(`"${question.label}" cannot be later than "${refLabel}".`);
          }
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings
  };
};

export const validateSectionAnswers = (
  section: QuestionnaireSection,
  answers: Record<string, any>,
  schema?: QuestionnaireSchema
): SubmissionValidationSummary => {
  const errorsByQuestionId: Record<string, string[]> = {};
  const warningsByQuestionId: Record<string, string[]> = {};
  const visibleQuestions = getVisibleQuestionsForSection(section, answers);

  let valid = true;
  for (const q of visibleQuestions) {
    const res = validateQuestionAnswer(q, answers[q.id], answers, schema);
    if (res.errors.length > 0) {
      errorsByQuestionId[q.id] = res.errors;
      valid = false;
    }
    if (res.warnings.length > 0) {
      warningsByQuestionId[q.id] = res.warnings;
    }
  }

  return { valid, errorsByQuestionId, warningsByQuestionId };
};

export const validateFullSubmission = (
  schema: QuestionnaireSchema,
  answers: Record<string, any>
): SubmissionValidationSummary => {
  const errorsByQuestionId: Record<string, string[]> = {};
  const warningsByQuestionId: Record<string, string[]> = {};
  let valid = true;

  for (const section of getVisibleSections(schema, answers)) {
    const secRes = validateSectionAnswers(section, answers, schema);
    if (!secRes.valid) valid = false;
    Object.assign(errorsByQuestionId, secRes.errorsByQuestionId);
    Object.assign(warningsByQuestionId, secRes.warningsByQuestionId);
  }

  return { valid, errorsByQuestionId, warningsByQuestionId };
};

// -------------------- QUALITY & FRAUD FLAGGING ENGINE --------------------

export const haversineDistanceMeters = (
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number => {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

const computeMedian = (values: number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export const evaluateSubmissionQualityFlags = (params: {
  submission: StudioFormSubmission;
  questionnaire: Questionnaire;
  existingSubmissions?: StudioFormSubmission[];
}): Array<Omit<SubmissionFlag, 'id' | 'submissionId' | 'createdAt'>> => {
  const { submission, questionnaire, existingSubmissions = [] } = params;
  const settings = questionnaire.settings;
  const flags: Array<Omit<SubmissionFlag, 'id' | 'submissionId' | 'createdAt'>> = [];

  const visibleQuestions = getAllVisibleQuestions(questionnaire.schema, submission.answers || {});
  const questionCount = Math.max(1, visibleQuestions.length);

  // 1. TOO_FAST: Compare against configured minimum AND historical median
  const minExpectedTotal = questionCount * (settings.min_expected_seconds_per_question || 4);
  const thresholdExpected = minExpectedTotal * 0.4;
  const peerDurations = existingSubmissions
    .filter(s => s.id !== submission.id && Number(s.durationSeconds) > 0)
    .map(s => Number(s.durationSeconds));
  const medianDuration = peerDurations.length >= 3 ? computeMedian(peerDurations) : 0;
  const thresholdMedian = medianDuration > 0 ? medianDuration * 0.35 : 0;

  if (
    Number.isFinite(submission.durationSeconds) &&
    ((thresholdExpected > 0 && submission.durationSeconds < thresholdExpected) ||
      (thresholdMedian > 0 && submission.durationSeconds < thresholdMedian))
  ) {
    const reasons: string[] = [];
    if (submission.durationSeconds < thresholdExpected) {
      reasons.push(`under 40% of expected ${Math.round(minExpectedTotal)}s (${questionCount} questions)`);
    }
    if (thresholdMedian > 0 && submission.durationSeconds < thresholdMedian) {
      reasons.push(`under 35% of peer median (${Math.round(medianDuration)}s)`);
    }
    flags.push({
      flagType: 'TOO_FAST',
      severity: submission.durationSeconds <= Math.max(5, minExpectedTotal * 0.2) ? 'critical' : 'warning',
      message: `Completed in ${submission.durationSeconds}s (${reasons.join(' & ')}).`,
      resolved: false
    });
  }

  // 2. GPS_MISSING & GPS_LOW_ACCURACY
  const hasGps =
    submission.gpsLat !== null &&
    submission.gpsLat !== undefined &&
    submission.gpsLng !== null &&
    submission.gpsLng !== undefined;

  if (settings.capture_gps && !hasGps) {
    flags.push({
      flagType: 'GPS_MISSING',
      severity: 'warning',
      message: 'GPS coordinates were not captured despite GPS capture being required for this form.',
      resolved: false
    });
  } else if (hasGps) {
    const maxAcc = settings.gps_low_accuracy_threshold_meters ?? 50;
    if (
      submission.gpsAccuracyMeters !== null &&
      submission.gpsAccuracyMeters !== undefined &&
      submission.gpsAccuracyMeters > maxAcc
    ) {
      flags.push({
        flagType: 'GPS_LOW_ACCURACY',
        severity: 'warning',
        message: `GPS accuracy is ±${Math.round(submission.gpsAccuracyMeters)}m (exceeds ${maxAcc}m threshold).`,
        resolved: false
      });
    }

    // 3. GPS_DUPLICATE_CLUSTER
    if (!settings.allow_duplicate_gps) {
      const clusterRadius = settings.gps_cluster_radius_meters ?? 15;
      const clusterWindowMin = settings.gps_cluster_window_minutes ?? 10;
      const subTs = Date.parse(submission.submittedAt || '');

      const clusteredPeers = existingSubmissions.filter(peer => {
        if (peer.id === submission.id) return false;
        if (peer.gpsLat === null || peer.gpsLat === undefined || peer.gpsLng === null || peer.gpsLng === undefined) {
          return false;
        }
        const dist = haversineDistanceMeters(
          Number(submission.gpsLat),
          Number(submission.gpsLng),
          Number(peer.gpsLat),
          Number(peer.gpsLng)
        );
        if (dist > clusterRadius) return false;
        if (!Number.isNaN(subTs)) {
          const peerTs = Date.parse(peer.submittedAt || '');
          if (!Number.isNaN(peerTs)) {
            const diffMinutes = Math.abs(subTs - peerTs) / 60000;
            return diffMinutes <= clusterWindowMin;
          }
        }
        return true;
      });

      if (clusteredPeers.length > 0) {
        flags.push({
          flagType: 'GPS_DUPLICATE_CLUSTER',
          severity: 'critical',
          message: `Submitted within ${clusterRadius}m and ${clusterWindowMin} min of ${clusteredPeers.length} other submission(s) (${clusteredPeers[0].collectorName}).`,
          resolved: false
        });
      }
    }
  }

  // 4. ODD_HOURS
  if (settings.flag_odd_hours && submission.submittedAt) {
    const dt = new Date(submission.submittedAt);
    if (!Number.isNaN(dt.getTime())) {
      const hour = dt.getHours();
      const startHour = settings.odd_hours_start ?? 23;
      const endHour = settings.odd_hours_end ?? 5;
      const isOdd =
        startHour > endHour ? hour >= startHour || hour < endHour : hour >= startHour && hour < endHour;
      if (isOdd) {
        flags.push({
          flagType: 'ODD_HOURS',
          severity: 'warning',
          message: `Recorded at off-peak local hour (${dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}).`,
          resolved: false
        });
      }
    }
  }

  // 5. STRAIGHT_LINING (5+ consecutive single_choice / rating questions with identical value)
  const gridEligible = visibleQuestions.filter(
    q => q.type === 'single_choice' || q.type === 'rating'
  );
  let streakVal: string | null = null;
  let streakCount = 0;
  let maxStreak = 0;

  for (const q of gridEligible) {
    const val = submission.answers?.[q.id];
    if (!isAnswerPresent(val)) {
      streakVal = null;
      streakCount = 0;
      continue;
    }
    const serialized = String(val).trim().toLowerCase();
    if (streakVal !== null && serialized === streakVal) {
      streakCount += 1;
    } else {
      streakVal = serialized;
      streakCount = 1;
    }
    if (streakCount > maxStreak) maxStreak = streakCount;
  }

  if (maxStreak >= 5) {
    flags.push({
      flagType: 'STRAIGHT_LINING',
      severity: 'warning',
      message: `Straight-lining detected: ${maxStreak} consecutive choice/rating responses have the exact same value.`,
      resolved: false
    });
  }

  return flags;
};

// -------------------- FLATTENED CSV EXPORT --------------------

const escapeCsvCell = (raw: unknown): string => {
  let str = '';
  if (raw === null || raw === undefined) {
    str = '';
  } else if (Array.isArray(raw)) {
    str = raw.join('; ');
  } else if (typeof raw === 'object') {
    const obj = raw as Record<string, any>;
    if ('lat' in obj && 'lng' in obj) {
      str = `${obj.lat}, ${obj.lng}`;
    } else {
      str = JSON.stringify(obj);
    }
  } else {
    str = String(raw);
  }
  // Guard against spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

export const flattenSubmissionsToCsv = (
  questionnaire: Questionnaire,
  submissions: StudioFormSubmission[]
): string => {
  const questions = (questionnaire.schema?.sections || []).flatMap(s => s.questions || []);
  const headers = [
    'Submission ID',
    'Collector',
    'Review Status',
    'Started At',
    'Submitted At',
    'Duration (Seconds)',
    'Collected Offline',
    'GPS Latitude',
    'GPS Longitude',
    'GPS Accuracy (m)',
    'Open Flags',
    ...questions.map(q => q.label || q.key || q.id)
  ];

  const rows = submissions.map(sub => {
    const openFlags = (sub.flags || [])
      .filter(f => !f.resolved)
      .map(f => `${f.flagType}: ${f.message}`)
      .join(' | ');

    return [
      sub.id,
      sub.collectorName,
      sub.reviewStatus,
      sub.startedAt,
      sub.submittedAt,
      sub.durationSeconds,
      sub.collectedOffline ? 'Yes' : 'No',
      sub.gpsLat ?? '',
      sub.gpsLng ?? '',
      sub.gpsAccuracyMeters ?? '',
      openFlags,
      ...questions.map(q => sub.answers?.[q.id] ?? '')
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
};
