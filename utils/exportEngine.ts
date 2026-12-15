import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import Papa from 'papaparse';
import {
  DatasetColumnSchema,
  Questionnaire,
  QuestionnaireQuestion,
  StudioFormSubmission
} from '../types';
import {
  computeQuestionnaireFlow,
  formatGridCellValue,
  getQuestionDirectory,
  isAnswerPresent
} from './questionnaireEngine';

export type ExportScopeOption = 'filtered' | 'all' | 'approved';
export type QuestionnaireExportFormat = 'xlsx' | 'csv' | 'r' | 'spss';

export interface NormalizedValueCode {
  code: number;
  label: string;
}

export type NormalizedFieldKind =
  | 'meta_text'
  | 'meta_int'
  | 'meta_float'
  | 'meta_datetime'
  | 'meta_bool_code'
  | 'meta_review_status'
  | 'text'
  | 'long_text'
  | 'integer'
  | 'decimal'
  | 'date'
  | 'single_choice'
  | 'rating'
  | 'multiple_choice'
  | 'grid_single'
  | 'grid_multi'
  | 'gps'
  | 'media';

export interface NormalizedDummyColumn {
  varName: string;
  optionLabel: string;
  optionIndex: number; // 1-based
}

export interface NormalizedExportColumn {
  id: string;
  varName: string;
  label: string; // Full human-readable column label (used in Excel/CSV headers & SPSS/R comments)
  sectionTitle: string;
  questionId?: string;
  questionTypeLabel: string;
  required: boolean;
  skipLogicSummary: string;
  kind: NormalizedFieldKind;
  rowId?: string;
  rowKey?: string;
  valueCodes?: NormalizedValueCode[]; // 1-based codes for single_choice / rating / grid_single
  valueCodeLookup?: Map<string, number>; // lowercased trimmed label -> numeric code
  dummyColumns?: NormalizedDummyColumn[]; // Binary 0/1 columns for multiple_choice & grid_multi in R/SPSS
  isMetadata?: boolean;
}

export interface NormalizedSubmissionRecord {
  submission: StudioFormSubmission;
  excelValues: Record<string, string | number | Date | null>;
  csvValues: Record<string, string | number>;
  statValues: Record<string, string | number>;
}

export interface NormalizedQuestionnaireExportModel {
  questionnaire: Questionnaire;
  columns: NormalizedExportColumn[];
  statColumns: NormalizedExportColumn[]; // Columns expanded for R / SPSS (with binary 0/1 dummies)
  records: NormalizedSubmissionRecord[];
  stats: {
    totalExported: number;
    approvedCount: number;
    flaggedCount: number;
    pendingCount: number;
    rejectedCount: number;
    earlyTerminationCount: number;
    avgDurationSeconds: number;
    gpsCaptureRatePct: number;
  };
}

// Vite / Vitest compatible ExcelJS Workbook constructor lookup
const getExcelWorkbookConstructor = (): typeof ExcelJS.Workbook => {
  const mod = ExcelJS as unknown as {
    Workbook?: typeof ExcelJS.Workbook;
    default?: { Workbook?: typeof ExcelJS.Workbook };
  };
  const ctor = mod.Workbook || mod.default?.Workbook;
  if (!ctor) {
    throw new Error('ExcelJS Workbook constructor is unavailable.');
  }
  return ctor;
};

/**
 * Generates clean, unique, valid identifiers for R & SPSS:
 * - lowercase alphanumeric + underscore
 * - starts with a letter [a-z] (prefixes `v_` if needed)
 * - max `maxLen` characters (default 32)
 * - deduplicated deterministically against `usedSet`
 */
export const sanitizeVarName = (
  rawLabel: string,
  usedSet?: Set<string>,
  maxLen = 32
): string => {
  const effectiveMax = Math.max(4, maxLen);
  let base = String(rawLabel || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');

  if (!base) {
    base = 'v_field';
  } else if (!/^[a-z]/.test(base)) {
    base = `v_${base}`;
  }

  let candidate = base.slice(0, effectiveMax).replace(/_+$/g, '') || 'v_field';
  if (!usedSet) return candidate;

  if (!usedSet.has(candidate)) {
    usedSet.add(candidate);
    return candidate;
  }

  let counter = 2;
  while (true) {
    const suffix = `_${counter++}`;
    const trimmedBase = base.slice(0, Math.max(1, effectiveMax - suffix.length)).replace(/_+$/g, '') || 'v';
    const nextCandidate = `${trimmedBase}${suffix}`;
    if (!usedSet.has(nextCandidate)) {
      usedSet.add(nextCandidate);
      return nextCandidate;
    }
  }
};

export const sanitizeSpreadsheetText = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
};

const parseStrictNumber = (val: unknown): number | null => {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'boolean') return null;
  const cleaned = String(val).trim().replace(/,/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
};

const parseStrictDateParts = (
  val: unknown
): { ymd: string; utcDate: Date } | null => {
  if (val instanceof Date) {
    if (!Number.isFinite(val.getTime())) return null;
    const y = val.getUTCFullYear();
    const m = val.getUTCMonth() + 1;
    const d = val.getUTCDate();
    return {
      ymd: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      utcDate: new Date(Date.UTC(y, m - 1, d))
    };
  }
  const str = String(val ?? '').trim();
  if (!str || /^-?\d+(\.\d+)?$/.test(str)) return null;

  const ymdMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (ymdMatch) {
    const y = Number(ymdMatch[1]);
    const m = Number(ymdMatch[2]);
    const d = Number(ymdMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const dt = new Date(Date.UTC(y, m - 1, d));
      if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
        return {
          ymd: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
          utcDate: dt
        };
      }
    }
    return null;
  }

  const parsedMs = Date.parse(str);
  if (!Number.isFinite(parsedMs)) return null;
  const dt = new Date(parsedMs);
  const y = dt.getUTCFullYear();
  const m = dt.getUTCMonth() + 1;
  const d = dt.getUTCDate();
  return {
    ymd: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    utcDate: new Date(Date.UTC(y, m - 1, d))
  };
};

const parseIsoTimestamp = (
  val: unknown
): { dateObj: Date | null; formattedUtc: string } => {
  const raw = String(val ?? '').trim();
  if (!raw) return { dateObj: null, formattedUtc: '' };
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return { dateObj: null, formattedUtc: raw };
  const dt = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  const formattedUtc = `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(
    dt.getUTCDate()
  )} ${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}:${pad(dt.getUTCSeconds())}`;
  return { dateObj: dt, formattedUtc };
};

const flattenToOptionArray = (raw: unknown): string[] => {
  if (raw === null || raw === undefined) return [];
  if (Array.isArray(raw)) {
    return raw.map(v => String(v ?? '').trim()).filter(Boolean);
  }
  const s = String(raw).trim();
  return s ? [s] : [];
};

const formatMediaValue = (raw: unknown): string => {
  if (raw === null || raw === undefined) return '';
  if (Array.isArray(raw)) {
    return raw.map(v => String(v ?? '').trim()).filter(Boolean).join('; ');
  }
  return String(raw).trim();
};

const formatGpsQuestionValue = (raw: unknown): string => {
  if (!raw) return '';
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if ('lat' in obj && 'lng' in obj && obj.lat !== undefined && obj.lng !== undefined) {
      const acc = obj.accuracy ? ` (±${Math.round(Number(obj.accuracy))}m)` : '';
      return `${obj.lat}, ${obj.lng}${acc}`;
    }
  }
  return String(raw).trim();
};

const describeSkipLogicSummary = (
  questionnaire: Questionnaire,
  sectionSkip: Questionnaire['schema']['sections'][number]['skipLogic'],
  question?: QuestionnaireQuestion
): string => {
  const dir = getQuestionDirectory(questionnaire.schema);
  const qNameById = new Map<string, string>();
  dir.forEach(item => {
    qNameById.set(item.question.id, `Q${item.questionNumber}`);
  });
  const secNameById = new Map<string, string>();
  (questionnaire.schema?.sections || []).forEach((s, idx) => {
    secNameById.set(s.id, s.title || `Section ${idx + 1}`);
  });

  const parts: string[] = [];

  const formatGroup = (prefix: string, group?: Questionnaire['schema']['sections'][number]['skipLogic']) => {
    if (!group || !group.enabled || !group.conditions || group.conditions.length === 0) return;
    const validConds = group.conditions.filter(c => Boolean(c.sourceQuestionId));
    if (validConds.length === 0) return;
    const joiner = group.matchType === 'any' ? ' OR ' : ' AND ';
    const exprs = validConds.map(c => {
      const src = qNameById.get(c.sourceQuestionId) || c.sourceQuestionId;
      const opLabel: Record<string, string> = {
        equals: '=',
        not_equals: '!=',
        contains: 'contains',
        greater_than: '>',
        less_than: '<',
        is_answered: 'is answered',
        is_empty: 'is empty'
      };
      const op = opLabel[c.operator] || c.operator;
      if (c.operator === 'is_answered' || c.operator === 'is_empty') {
        return `${src} ${op}`;
      }
      return `${src} ${op} "${String(c.value ?? '')}"`;
    });
    parts.push(`${prefix}: ${exprs.join(joiner)}`);
  };

  formatGroup('Section shown if', sectionSkip);
  if (question) {
    formatGroup('Show if', question.skipLogic);
    if (question.type === 'single_choice' && question.enableOptionRouting && question.optionRouting) {
      const routeParts: string[] = [];
      for (const [opt, rule] of Object.entries(question.optionRouting)) {
        if (!rule || rule.action === 'next') continue;
        if (rule.action === 'end_early') {
          routeParts.push(`"${opt}" -> End Interview Early`);
        } else if (rule.action === 'section' && rule.targetId) {
          routeParts.push(`"${opt}" -> Section: ${secNameById.get(rule.targetId) || rule.targetId}`);
        } else if (rule.action === 'question' && rule.targetId) {
          routeParts.push(`"${opt}" -> ${qNameById.get(rule.targetId) || rule.targetId}`);
        }
      }
      if (routeParts.length > 0) {
        parts.push(`Routing: ${routeParts.join(' | ')}`);
      }
    }
  }

  return parts.join(' ; ') || 'Always shown';
};

const QUESTION_TYPE_LABELS: Record<QuestionnaireQuestion['type'], string> = {
  short_text: 'Short Text',
  long_text: 'Long Text',
  number: 'Whole Number',
  decimal: 'Decimal',
  age: 'Age',
  year: 'Year',
  date: 'Date',
  email: 'Email',
  phone: 'Phone',
  single_choice: 'Single Choice',
  multiple_choice: 'Multiple Choice (Checkboxes)',
  multiple_choice_grid: 'Multiple Choice Grid',
  rating: 'Rating Scale',
  gps: 'GPS Point',
  image: 'Photo / Image',
  audio: 'Audio Recording'
};

/**
 * Builds deterministic normalized columns, value codes, binary dummies, and typed row records
 * from a Questionnaire and its submissions.
 */
export const buildNormalizedExportModel = (
  questionnaire: Questionnaire,
  submissions: StudioFormSubmission[]
): NormalizedQuestionnaireExportModel => {
  const usedVarNames = new Set<string>();
  const usedStatVarNames = new Set<string>();
  const columns: NormalizedExportColumn[] = [];
  const statColumns: NormalizedExportColumn[] = [];

  const registerCol = (
    col: Omit<NormalizedExportColumn, 'varName'>,
    desiredVarSeed: string,
    includeInStat = true
  ): NormalizedExportColumn => {
    const varName = sanitizeVarName(desiredVarSeed, usedVarNames, 32);
    const fullCol: NormalizedExportColumn = { ...col, varName };
    columns.push(fullCol);
    if (includeInStat) {
      usedStatVarNames.add(varName);
      statColumns.push(fullCol);
    }
    return fullCol;
  };

  // 1. Metadata columns
  registerCol(
    {
      id: 'meta_submission_id',
      label: 'Submission ID',
      sectionTitle: 'System Metadata',
      questionTypeLabel: 'Metadata (ID)',
      required: true,
      skipLogicSummary: 'System-captured',
      kind: 'meta_text',
      isMetadata: true
    },
    'submission_id'
  );
  registerCol(
    {
      id: 'meta_collector_name',
      label: 'Collector Name',
      sectionTitle: 'System Metadata',
      questionTypeLabel: 'Metadata (Text)',
      required: true,
      skipLogicSummary: 'System-captured',
      kind: 'meta_text',
      isMetadata: true
    },
    'collector_name'
  );
  registerCol(
    {
      id: 'meta_started_at',
      label: 'Started At (UTC)',
      sectionTitle: 'System Metadata',
      questionTypeLabel: 'Metadata (Timestamp)',
      required: true,
      skipLogicSummary: 'System-captured',
      kind: 'meta_datetime',
      isMetadata: true
    },
    'started_at'
  );
  registerCol(
    {
      id: 'meta_submitted_at',
      label: 'Submitted At (UTC)',
      sectionTitle: 'System Metadata',
      questionTypeLabel: 'Metadata (Timestamp)',
      required: true,
      skipLogicSummary: 'System-captured',
      kind: 'meta_datetime',
      isMetadata: true
    },
    'submitted_at'
  );
  registerCol(
    {
      id: 'meta_duration_seconds',
      label: 'Duration (Seconds)',
      sectionTitle: 'System Metadata',
      questionTypeLabel: 'Metadata (Numeric)',
      required: true,
      skipLogicSummary: 'System-captured',
      kind: 'meta_int',
      isMetadata: true
    },
    'duration_seconds'
  );
  registerCol(
    {
      id: 'meta_terminated_early',
      label: 'Terminated Early',
      sectionTitle: 'System Metadata',
      questionTypeLabel: 'Metadata (Coded 0/1)',
      required: true,
      skipLogicSummary: 'System-captured',
      kind: 'meta_bool_code',
      isMetadata: true,
      valueCodes: [
        { code: 0, label: 'No' },
        { code: 1, label: 'Yes' }
      ]
    },
    'terminated_early'
  );
  registerCol(
    {
      id: 'meta_termination_reason',
      label: 'Termination Reason',
      sectionTitle: 'System Metadata',
      questionTypeLabel: 'Metadata (Text)',
      required: false,
      skipLogicSummary: 'Populated when terminated early',
      kind: 'meta_text',
      isMetadata: true
    },
    'termination_reason'
  );
  registerCol(
    {
      id: 'meta_gps_lat',
      label: 'GPS Latitude',
      sectionTitle: 'System Metadata',
      questionTypeLabel: 'Metadata (Coordinate)',
      required: false,
      skipLogicSummary: 'System-captured',
      kind: 'meta_float',
      isMetadata: true
    },
    'gps_lat'
  );
  registerCol(
    {
      id: 'meta_gps_lng',
      label: 'GPS Longitude',
      sectionTitle: 'System Metadata',
      questionTypeLabel: 'Metadata (Coordinate)',
      required: false,
      skipLogicSummary: 'System-captured',
      kind: 'meta_float',
      isMetadata: true
    },
    'gps_lng'
  );
  registerCol(
    {
      id: 'meta_gps_accuracy_meters',
      label: 'GPS Accuracy (m)',
      sectionTitle: 'System Metadata',
      questionTypeLabel: 'Metadata (Numeric)',
      required: false,
      skipLogicSummary: 'System-captured',
      kind: 'meta_float',
      isMetadata: true
    },
    'gps_accuracy_meters'
  );
  registerCol(
    {
      id: 'meta_review_status',
      label: 'Review Status',
      sectionTitle: 'System Metadata',
      questionTypeLabel: 'Metadata (Coded)',
      required: true,
      skipLogicSummary: 'System-captured',
      kind: 'meta_review_status',
      isMetadata: true,
      valueCodes: [
        { code: 1, label: 'pending' },
        { code: 2, label: 'approved' },
        { code: 3, label: 'flagged' },
        { code: 4, label: 'rejected' }
      ]
    },
    'review_status'
  );
  registerCol(
    {
      id: 'meta_flag_summary',
      label: 'Flag Summary',
      sectionTitle: 'System Metadata',
      questionTypeLabel: 'Metadata (Text)',
      required: false,
      skipLogicSummary: 'Automated quality checks',
      kind: 'meta_text',
      isMetadata: true
    },
    'flag_summary'
  );

  // 2. Questionnaire Schema Columns
  const buildValueCodes = (
    declaredOptions: string[],
    observedValues: string[]
  ): { valueCodes: NormalizedValueCode[]; valueCodeLookup: Map<string, number> } => {
    const orderedLabels: string[] = [];
    const seenLower = new Set<string>();

    for (const opt of declaredOptions) {
      const clean = String(opt ?? '').trim();
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (!seenLower.has(lower)) {
        seenLower.add(lower);
        orderedLabels.push(clean);
      }
    }
    for (const obs of observedValues) {
      const clean = String(obs ?? '').trim();
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (!seenLower.has(lower)) {
        seenLower.add(lower);
        orderedLabels.push(clean);
      }
    }

    const valueCodes: NormalizedValueCode[] = orderedLabels.map((label, idx) => ({
      code: idx + 1,
      label
    }));
    const valueCodeLookup = new Map<string, number>();
    valueCodes.forEach(vc => valueCodeLookup.set(vc.label.toLowerCase(), vc.code));
    return { valueCodes, valueCodeLookup };
  };

  for (const section of questionnaire.schema?.sections || []) {
    const secTitle = section.title || 'Section';
    for (const q of section.questions || []) {
      const baseTitle = q.label || q.key || q.id;
      const baseSeed = q.key || q.label || q.id;
      const skipSummary = describeSkipLogicSummary(questionnaire, section.skipLogic, q);

      if (q.type === 'multiple_choice_grid') {
        const gridRows = q.gridRows || [];
        const declaredCols = q.gridColumns || [];

        for (let rIdx = 0; rIdx < gridRows.length; rIdx++) {
          const row = gridRows[rIdx];
          const rowLabel = row.label || row.key || row.id;
          const colLabel = `${baseTitle} [${rowLabel}]`;
          const rowVarSeed = `${baseSeed}_${row.key || rowLabel || rIdx + 1}`;

          // Collect observed choices for this grid row
          const observedForRow: string[] = [];
          for (const sub of submissions) {
            const ans = sub.answers?.[q.id];
            if (ans && typeof ans === 'object' && !Array.isArray(ans)) {
              const gridMap = ans as Record<string, unknown>;
              const cellVal = gridMap[row.id] ?? (row.key ? gridMap[row.key] : undefined);
              observedForRow.push(...flattenToOptionArray(cellVal));
            }
          }

          if (q.allowMultiplePerRow) {
            const { valueCodes, valueCodeLookup } = buildValueCodes(declaredCols, observedForRow);
            // Reserve a prefix in stat vars so {prefix}___1 stays <= 32 chars
            const basePrefix = sanitizeVarName(rowVarSeed, usedStatVarNames, 25);
            const dummyColumns: NormalizedDummyColumn[] = valueCodes.map(vc => {
              const dummyVar = `${basePrefix}___${vc.code}`.slice(0, 32);
              usedStatVarNames.add(dummyVar);
              return {
                varName: dummyVar,
                optionLabel: vc.label,
                optionIndex: vc.code
              };
            });

            // Excel/CSV gets a single flattened text column per row
            const excelVarName = sanitizeVarName(rowVarSeed, usedVarNames, 32);
            const gridColDef: NormalizedExportColumn = {
              id: `${q.id}__${row.id}`,
              varName: excelVarName,
              label: colLabel,
              sectionTitle: secTitle,
              questionId: q.id,
              questionTypeLabel: 'Checkbox Grid Row (Multi-select)',
              required: Boolean(q.required || q.requireResponsePerRow),
              skipLogicSummary: skipSummary,
              kind: 'grid_multi',
              rowId: row.id,
              rowKey: row.key,
              valueCodes,
              valueCodeLookup,
              dummyColumns
            };
            columns.push(gridColDef);

            // R/SPSS gets one binary 0/1 dummy column per option
            dummyColumns.forEach(dc => {
              statColumns.push({
                id: `${q.id}__${row.id}__opt_${dc.optionIndex}`,
                varName: dc.varName,
                label: `${colLabel}: ${dc.optionLabel}`,
                sectionTitle: secTitle,
                questionId: q.id,
                questionTypeLabel: 'Checkbox Grid Dummy (0/1)',
                required: Boolean(q.required || q.requireResponsePerRow),
                skipLogicSummary: skipSummary,
                kind: 'grid_multi',
                rowId: row.id,
                rowKey: row.key,
                valueCodes: [
                  { code: 0, label: 'Unchecked' },
                  { code: 1, label: 'Checked' }
                ],
                dummyColumns: [dc]
              });
            });
          } else {
            const { valueCodes, valueCodeLookup } = buildValueCodes(declaredCols, observedForRow);
            registerCol(
              {
                id: `${q.id}__${row.id}`,
                label: colLabel,
                sectionTitle: secTitle,
                questionId: q.id,
                questionTypeLabel: 'Grid Row (Single Choice)',
                required: Boolean(q.required || q.requireResponsePerRow),
                skipLogicSummary: skipSummary,
                kind: 'grid_single',
                rowId: row.id,
                rowKey: row.key,
                valueCodes,
                valueCodeLookup
              },
              rowVarSeed
            );
          }
        }
        continue;
      }

      if (q.type === 'multiple_choice') {
        const observed: string[] = [];
        for (const sub of submissions) {
          observed.push(...flattenToOptionArray(sub.answers?.[q.id]));
        }
        const { valueCodes, valueCodeLookup } = buildValueCodes(q.options || [], observed);
        const basePrefix = sanitizeVarName(baseSeed, usedStatVarNames, 25);
        const dummyColumns: NormalizedDummyColumn[] = valueCodes.map(vc => {
          const dummyVar = `${basePrefix}___${vc.code}`.slice(0, 32);
          usedStatVarNames.add(dummyVar);
          return {
            varName: dummyVar,
            optionLabel: vc.label,
            optionIndex: vc.code
          };
        });

        const excelVarName = sanitizeVarName(baseSeed, usedVarNames, 32);
        const multiCol: NormalizedExportColumn = {
          id: q.id,
          varName: excelVarName,
          label: baseTitle,
          sectionTitle: secTitle,
          questionId: q.id,
          questionTypeLabel: QUESTION_TYPE_LABELS[q.type],
          required: Boolean(q.required),
          skipLogicSummary: skipSummary,
          kind: 'multiple_choice',
          valueCodes,
          valueCodeLookup,
          dummyColumns
        };
        columns.push(multiCol);

        dummyColumns.forEach(dc => {
          statColumns.push({
            id: `${q.id}__opt_${dc.optionIndex}`,
            varName: dc.varName,
            label: `${baseTitle} — ${dc.optionLabel}`,
            sectionTitle: secTitle,
            questionId: q.id,
            questionTypeLabel: 'Multi-Select Binary (0/1)',
            required: Boolean(q.required),
            skipLogicSummary: skipSummary,
            kind: 'multiple_choice',
            valueCodes: [
              { code: 0, label: 'Unchecked' },
              { code: 1, label: 'Checked' }
            ],
            dummyColumns: [dc]
          });
        });
        continue;
      }

      if (q.type === 'single_choice') {
        const observed: string[] = [];
        for (const sub of submissions) {
          const raw = sub.answers?.[q.id];
          if (typeof raw === 'string' && raw.trim()) observed.push(raw.trim());
        }
        const { valueCodes, valueCodeLookup } = buildValueCodes(q.options || [], observed);
        registerCol(
          {
            id: q.id,
            label: baseTitle,
            sectionTitle: secTitle,
            questionId: q.id,
            questionTypeLabel:
              q.displayVariant === 'dropdown' ? 'Dropdown (Single Choice)' : 'Single Choice',
            required: Boolean(q.required),
            skipLogicSummary: skipSummary,
            kind: 'single_choice',
            valueCodes,
            valueCodeLookup
          },
          baseSeed
        );
        continue;
      }

      if (q.type === 'rating') {
        const maxR = Math.max(2, q.ratingMax || 5);
        const ratingOpts = Array.from({ length: maxR }, (_, i) => String(i + 1));
        const { valueCodes, valueCodeLookup } = buildValueCodes(ratingOpts, []);
        registerCol(
          {
            id: q.id,
            label: baseTitle,
            sectionTitle: secTitle,
            questionId: q.id,
            questionTypeLabel: `Rating (1–${maxR})`,
            required: Boolean(q.required),
            skipLogicSummary: skipSummary,
            kind: 'rating',
            valueCodes,
            valueCodeLookup
          },
          baseSeed
        );
        continue;
      }

      let kind: NormalizedFieldKind = 'text';
      if (q.type === 'long_text') kind = 'long_text';
      else if (q.type === 'number' || q.type === 'age' || q.type === 'year') kind = 'integer';
      else if (q.type === 'decimal') kind = 'decimal';
      else if (q.type === 'date') kind = 'date';
      else if (q.type === 'gps') kind = 'gps';
      else if (q.type === 'image' || q.type === 'audio') kind = 'media';

      registerCol(
        {
          id: q.id,
          label: baseTitle,
          sectionTitle: secTitle,
          questionId: q.id,
          questionTypeLabel: QUESTION_TYPE_LABELS[q.type] || q.type,
          required: Boolean(q.required),
          skipLogicSummary: skipSummary,
          kind
        },
        baseSeed
      );
    }
  }

  // 3. Normalize Submission Records
  let approvedCount = 0;
  let flaggedCount = 0;
  let pendingCount = 0;
  let rejectedCount = 0;
  let earlyTerminationCount = 0;
  let durationSum = 0;
  let durationCount = 0;
  let gpsCapturedCount = 0;

  const reviewCodeMap: Record<string, number> = {
    pending: 1,
    approved: 2,
    flagged: 3,
    rejected: 4
  };

  const records: NormalizedSubmissionRecord[] = submissions.map(sub => {
    const flow = computeQuestionnaireFlow(questionnaire.schema, sub.answers || {});
    const isTerminatedEarly = Boolean(sub.terminatedEarly || flow.earlyTermination?.triggered);
    const terminationReason = sub.terminationReason || flow.earlyTermination?.reason || '';
    const hasOpenFlags = (sub.flags || []).some(f => !f.resolved);

    if (sub.reviewStatus === 'approved') approvedCount++;
    else if (sub.reviewStatus === 'rejected') rejectedCount++;
    else pendingCount++;
    if (sub.reviewStatus === 'flagged' || hasOpenFlags) flaggedCount++;
    if (isTerminatedEarly) earlyTerminationCount++;
    if (Number.isFinite(sub.durationSeconds) && sub.durationSeconds > 0) {
      durationSum += Number(sub.durationSeconds);
      durationCount++;
    }
    if (
      sub.gpsLat !== null &&
      sub.gpsLat !== undefined &&
      sub.gpsLng !== null &&
      sub.gpsLng !== undefined
    ) {
      gpsCapturedCount++;
    }

    const flagSummary = (sub.flags || [])
      .filter(f => !f.resolved)
      .map(f => `${f.flagType}: ${f.message}`)
      .join(' | ');

    const startedTs = parseIsoTimestamp(sub.startedAt);
    const submittedTs = parseIsoTimestamp(sub.submittedAt);

    const excelValues: Record<string, string | number | Date | null> = {};
    const csvValues: Record<string, string | number> = {};
    const statValues: Record<string, string | number> = {};

    // Fill Excel & CSV values (one entry per `columns`)
    for (const col of columns) {
      if (col.isMetadata) {
        switch (col.id) {
          case 'meta_submission_id':
            excelValues[col.varName] = sub.id;
            csvValues[col.varName] = sub.id;
            statValues[col.varName] = sub.id;
            break;
          case 'meta_collector_name':
            excelValues[col.varName] = sanitizeSpreadsheetText(sub.collectorName || '');
            csvValues[col.varName] = sanitizeSpreadsheetText(sub.collectorName || '');
            statValues[col.varName] = sub.collectorName || '';
            break;
          case 'meta_started_at':
            excelValues[col.varName] = startedTs.dateObj ?? startedTs.formattedUtc;
            csvValues[col.varName] = sub.startedAt || '';
            statValues[col.varName] = startedTs.formattedUtc;
            break;
          case 'meta_submitted_at':
            excelValues[col.varName] = submittedTs.dateObj ?? submittedTs.formattedUtc;
            csvValues[col.varName] = sub.submittedAt || '';
            statValues[col.varName] = submittedTs.formattedUtc;
            break;
          case 'meta_duration_seconds': {
            const num = parseStrictNumber(sub.durationSeconds);
            excelValues[col.varName] = num;
            csvValues[col.varName] = num ?? '';
            statValues[col.varName] = num ?? '';
            break;
          }
          case 'meta_terminated_early':
            excelValues[col.varName] = isTerminatedEarly ? 'Yes' : 'No';
            csvValues[col.varName] = isTerminatedEarly ? 'Yes' : 'No';
            statValues[col.varName] = isTerminatedEarly ? 1 : 0;
            break;
          case 'meta_termination_reason':
            excelValues[col.varName] = sanitizeSpreadsheetText(terminationReason);
            csvValues[col.varName] = sanitizeSpreadsheetText(terminationReason);
            statValues[col.varName] = terminationReason;
            break;
          case 'meta_gps_lat': {
            const lat = parseStrictNumber(sub.gpsLat);
            excelValues[col.varName] = lat;
            csvValues[col.varName] = lat ?? '';
            statValues[col.varName] = lat ?? '';
            break;
          }
          case 'meta_gps_lng': {
            const lng = parseStrictNumber(sub.gpsLng);
            excelValues[col.varName] = lng;
            csvValues[col.varName] = lng ?? '';
            statValues[col.varName] = lng ?? '';
            break;
          }
          case 'meta_gps_accuracy_meters': {
            const acc = parseStrictNumber(sub.gpsAccuracyMeters);
            excelValues[col.varName] = acc;
            csvValues[col.varName] = acc ?? '';
            statValues[col.varName] = acc ?? '';
            break;
          }
          case 'meta_review_status':
            excelValues[col.varName] = sub.reviewStatus;
            csvValues[col.varName] = sub.reviewStatus;
            statValues[col.varName] = reviewCodeMap[sub.reviewStatus] ?? 1;
            break;
          case 'meta_flag_summary':
            excelValues[col.varName] = sanitizeSpreadsheetText(flagSummary);
            csvValues[col.varName] = sanitizeSpreadsheetText(flagSummary);
            statValues[col.varName] = flagSummary;
            break;
        }
        continue;
      }

      // Skip logic / early termination enforcement:
      const qId = col.questionId!;
      const wasShown = flow.visibleQuestionIds.has(qId);
      if (!wasShown) {
        excelValues[col.varName] = null;
        csvValues[col.varName] = '';
        if (col.dummyColumns && col.dummyColumns.length > 0) {
          col.dummyColumns.forEach(dc => {
            statValues[dc.varName] = '';
          });
        } else {
          statValues[col.varName] = '';
        }
        continue;
      }

      const raw = sub.answers?.[qId];

      if (col.kind === 'grid_single' || col.kind === 'grid_multi') {
        const gridObj =
          raw && typeof raw === 'object' && !Array.isArray(raw)
            ? (raw as Record<string, unknown>)
            : null;
        const cellVal =
          gridObj && col.rowId
            ? gridObj[col.rowId] ?? (col.rowKey ? gridObj[col.rowKey] : undefined)
            : undefined;
        const formatted = formatGridCellValue(cellVal);
        excelValues[col.varName] = formatted ? sanitizeSpreadsheetText(formatted) : null;
        csvValues[col.varName] = sanitizeSpreadsheetText(formatted);

        if (col.kind === 'grid_single') {
          const picked = String(cellVal ?? '').trim();
          const code = picked ? col.valueCodeLookup?.get(picked.toLowerCase()) ?? '' : '';
          statValues[col.varName] = code;
        } else if (col.dummyColumns) {
          const pickedSet = new Set(flattenToOptionArray(cellVal).map(s => s.toLowerCase()));
          col.dummyColumns.forEach(dc => {
            statValues[dc.varName] = pickedSet.has(dc.optionLabel.toLowerCase()) ? 1 : 0;
          });
        }
        continue;
      }

      if (col.kind === 'multiple_choice') {
        const picks = flattenToOptionArray(raw);
        const joined = picks.join('; ');
        excelValues[col.varName] = joined ? sanitizeSpreadsheetText(joined) : null;
        csvValues[col.varName] = sanitizeSpreadsheetText(joined);
        if (col.dummyColumns) {
          const pickedSet = new Set(picks.map(s => s.toLowerCase()));
          col.dummyColumns.forEach(dc => {
            statValues[dc.varName] = pickedSet.has(dc.optionLabel.toLowerCase()) ? 1 : 0;
          });
        }
        continue;
      }

      if (col.kind === 'single_choice') {
        const str = isAnswerPresent(raw) ? String(raw).trim() : '';
        excelValues[col.varName] = str ? sanitizeSpreadsheetText(str) : null;
        csvValues[col.varName] = sanitizeSpreadsheetText(str);
        statValues[col.varName] = str ? col.valueCodeLookup?.get(str.toLowerCase()) ?? '' : '';
        continue;
      }

      if (col.kind === 'rating' || col.kind === 'integer' || col.kind === 'decimal') {
        const num = parseStrictNumber(raw);
        excelValues[col.varName] = num;
        csvValues[col.varName] = num ?? '';
        statValues[col.varName] = num ?? '';
        continue;
      }

      if (col.kind === 'date') {
        const parsed = parseStrictDateParts(raw);
        if (parsed) {
          excelValues[col.varName] = parsed.utcDate;
          csvValues[col.varName] = parsed.ymd;
          statValues[col.varName] = parsed.ymd;
        } else {
          const fallbackStr = isAnswerPresent(raw) ? String(raw).trim() : '';
          excelValues[col.varName] = fallbackStr ? sanitizeSpreadsheetText(fallbackStr) : null;
          csvValues[col.varName] = sanitizeSpreadsheetText(fallbackStr);
          statValues[col.varName] = '';
        }
        continue;
      }

      if (col.kind === 'gps') {
        const gpsStr = formatGpsQuestionValue(raw);
        excelValues[col.varName] = gpsStr ? sanitizeSpreadsheetText(gpsStr) : null;
        csvValues[col.varName] = sanitizeSpreadsheetText(gpsStr);
        statValues[col.varName] = gpsStr;
        continue;
      }

      if (col.kind === 'media') {
        const mediaStr = formatMediaValue(raw);
        excelValues[col.varName] = mediaStr ? sanitizeSpreadsheetText(mediaStr) : null;
        csvValues[col.varName] = sanitizeSpreadsheetText(mediaStr);
        statValues[col.varName] = mediaStr;
        continue;
      }

      const textStr = isAnswerPresent(raw) ? String(raw) : '';
      excelValues[col.varName] = textStr ? sanitizeSpreadsheetText(textStr) : null;
      csvValues[col.varName] = sanitizeSpreadsheetText(textStr);
      statValues[col.varName] = textStr;
    }

    return {
      submission: sub,
      excelValues,
      csvValues,
      statValues
    };
  });

  const totalExported = submissions.length;
  return {
    questionnaire,
    columns,
    statColumns,
    records,
    stats: {
      totalExported,
      approvedCount,
      flaggedCount,
      pendingCount,
      rejectedCount,
      earlyTerminationCount,
      avgDurationSeconds: durationCount > 0 ? Math.round(durationSum / durationCount) : 0,
      gpsCaptureRatePct: totalExported > 0 ? Math.round((gpsCapturedCount / totalExported) * 100) : 0
    }
  };
};

// -------------------- FORMAT 1: MULTI-SHEET EXCEL (.xlsx) --------------------

const styleHeaderRow = (row: ExcelJS.Row) => {
  row.font = { bold: true, color: { argb: 'FF0F172A' }, size: 11 };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE2E8F0' }
  };
  row.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  row.height = 26;
  row.eachCell(cell => {
    cell.border = {
      bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } }
    };
  });
};

const computeColumnWidth = (header: string, sampleValues: unknown[]): number => {
  let maxLen = String(header || '').length;
  for (const val of sampleValues.slice(0, 150)) {
    if (val === null || val === undefined) continue;
    const strLen =
      val instanceof Date ? 16 : String(val).split('\n')[0]?.length || 0;
    if (strLen > maxLen) maxLen = strLen;
  }
  return Math.min(45, Math.max(12, maxLen + 4));
};

export const generateQuestionnaireExcelBuffer = async (
  questionnaire: Questionnaire,
  submissions: StudioFormSubmission[],
  scopeLabel = 'Filtered View'
): Promise<Uint8Array> => {
  const model = buildNormalizedExportModel(questionnaire, submissions);
  const WorkbookCtor = getExcelWorkbookConstructor();
  const workbook = new WorkbookCtor();
  workbook.creator = 'Mealos Analytica';
  workbook.created = new Date();

  // Sheet 1: Submissions Data
  const dataSheet = workbook.addWorksheet('Submissions Data', {
    views: [{ state: 'frozen', ySplit: 1 }]
  });
  const headerLabels = model.columns.map(c => c.label);
  const headerRow = dataSheet.addRow(headerLabels);
  styleHeaderRow(headerRow);

  model.records.forEach(rec => {
    const rowValues = model.columns.map(col => rec.excelValues[col.varName] ?? null);
    const addedRow = dataSheet.addRow(rowValues);
    model.columns.forEach((col, idx) => {
      const cell = addedRow.getCell(idx + 1);
      if (col.kind === 'date' && cell.value instanceof Date) {
        cell.numFmt = 'yyyy-mm-dd';
      } else if (col.kind === 'meta_datetime' && cell.value instanceof Date) {
        cell.numFmt = 'yyyy-mm-dd hh:mm';
      } else if (col.kind === 'long_text' || col.kind === 'meta_text') {
        cell.alignment = { vertical: 'top', wrapText: true };
      }
    });
  });

  model.columns.forEach((col, idx) => {
    const samples = model.records.map(r => r.excelValues[col.varName]);
    dataSheet.getColumn(idx + 1).width = computeColumnWidth(col.label, samples);
  });

  // Sheet 2: Codebook
  const codebookSheet = workbook.addWorksheet('Codebook', {
    views: [{ state: 'frozen', ySplit: 1 }]
  });
  const cbHeaders = [
    'Variable_Name',
    'Full_Question_Label',
    'Section',
    'Question_Type',
    'Required',
    'Skip_Logic_Summary',
    'Choices_and_Codes'
  ];
  const cbHeaderRow = codebookSheet.addRow(cbHeaders);
  styleHeaderRow(cbHeaderRow);

  const cbRowsData: string[][] = [];
  for (const col of model.columns) {
    let choicesStr = '—';
    if (col.valueCodes && col.valueCodes.length > 0) {
      const baseCodes = col.valueCodes.map(vc => `${vc.code} = ${vc.label}`).join(' | ');
      if (col.dummyColumns && col.dummyColumns.length > 0) {
        const dummyNote = col.dummyColumns
          .map(d => `${d.varName} (${d.optionLabel}: 0=Unchecked, 1=Checked)`)
          .join('; ');
        choicesStr = `${baseCodes}  [R/SPSS Binary Dummies: ${dummyNote}]`;
      } else {
        choicesStr = baseCodes;
      }
    }
    const rowArr = [
      col.varName,
      col.label,
      col.sectionTitle,
      col.questionTypeLabel,
      col.required ? 'Yes' : 'No',
      col.skipLogicSummary,
      choicesStr
    ];
    cbRowsData.push(rowArr);
    const r = codebookSheet.addRow(rowArr);
    r.alignment = { vertical: 'top', wrapText: true };
  }

  cbHeaders.forEach((h, idx) => {
    codebookSheet.getColumn(idx + 1).width = computeColumnWidth(
      h,
      cbRowsData.map(r => r[idx])
    );
  });

  // Sheet 3: Summary
  const summarySheet = workbook.addWorksheet('Summary');
  const sumHeader = summarySheet.addRow(['Metric', 'Value']);
  styleHeaderRow(sumHeader);

  const summaryRows: Array<[string, string | number]> = [
    ['Questionnaire Title', questionnaire.title],
    ['Questionnaire Status', questionnaire.status],
    ['Export Scope', scopeLabel],
    ['Exported At (UTC)', new Date().toISOString().replace('T', ' ').slice(0, 19)],
    ['Total Exported Submissions', model.stats.totalExported],
    ['Approved Submissions', model.stats.approvedCount],
    ['Flagged Submissions', model.stats.flaggedCount],
    ['Pending Review Submissions', model.stats.pendingCount],
    ['Rejected Submissions', model.stats.rejectedCount],
    ['Early Terminations', model.stats.earlyTerminationCount],
    ['Average Duration (Seconds)', model.stats.avgDurationSeconds],
    ['GPS Capture Rate (%)', model.stats.gpsCaptureRatePct]
  ];
  summaryRows.forEach(([metric, val]) => {
    const r = summarySheet.addRow([metric, val]);
    r.getCell(1).font = { bold: true, color: { argb: 'FF334155' } };
  });
  summarySheet.getColumn(1).width = 32;
  summarySheet.getColumn(2).width = 45;

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
};

// -------------------- FORMAT 2: CLEAN FLAT CSV --------------------

export const generateQuestionnaireCsvString = (
  questionnaire: Questionnaire,
  submissions: StudioFormSubmission[]
): string => {
  const model = buildNormalizedExportModel(questionnaire, submissions);
  const headers = model.columns.map(c => c.label);
  const matrixRows = model.records.map(rec =>
    model.columns.map(col => rec.csvValues[col.varName] ?? '')
  );
  return Papa.unparse({
    fields: headers,
    data: matrixRows
  });
};

// -------------------- FORMAT 3: R ANALYTICS BUNDLE (.zip) --------------------

const escapeRString = (val: string): string =>
  String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ');

export const generateQuestionnaireRBundle = async (
  questionnaire: Questionnaire,
  submissions: StudioFormSubmission[]
): Promise<{
  filename: string;
  dataCsv: string;
  rScript: string;
  zipUint8Array: Uint8Array;
  zipBlob: Blob;
}> => {
  const model = buildNormalizedExportModel(questionnaire, submissions);
  const statHeaders = model.statColumns.map(c => c.varName);
  const statRows = model.records.map(rec =>
    model.statColumns.map(col => rec.statValues[col.varName] ?? '')
  );

  // Clean UTF-8 CSV without BOM so R read.csv preserves exact column names
  const dataCsv = Papa.unparse({
    fields: statHeaders,
    data: statRows
  });

  const scriptLines: string[] = [
    '# ============================================================================',
    `# Mealos Analytica — R Import & Factor Coding Script`,
    `# Form: ${escapeRString(questionnaire.title)}`,
    `# Exported Rows: ${model.stats.totalExported}`,
    '# ============================================================================',
    '',
    'survey_data <- read.csv(',
    '  "data.csv",',
    '  fileEncoding = "UTF-8",',
    '  na.strings = c("", "NA"),',
    '  stringsAsFactors = FALSE',
    ')',
    ''
  ];

  for (const col of model.statColumns) {
    const v = col.varName;
    scriptLines.push(`# ${escapeRString(col.label)} [${col.questionTypeLabel}]`);
    scriptLines.push(`attr(survey_data$${v}, "label") <- "${escapeRString(col.label)}"`);

    if (
      col.kind === 'integer' ||
      col.kind === 'decimal' ||
      col.kind === 'meta_int' ||
      col.kind === 'meta_float'
    ) {
      scriptLines.push(`survey_data$${v} <- as.numeric(survey_data$${v})`);
    } else if (col.kind === 'date') {
      scriptLines.push(`survey_data$${v} <- as.Date(survey_data$${v}, format = "%Y-%m-%d")`);
    } else if (col.kind === 'meta_datetime') {
      scriptLines.push(
        `survey_data$${v} <- as.POSIXct(survey_data$${v}, format = "%Y-%m-%d %H:%M:%S", tz = "UTC")`
      );
    } else if (
      col.kind === 'single_choice' ||
      col.kind === 'rating' ||
      col.kind === 'grid_single' ||
      col.kind === 'meta_bool_code' ||
      col.kind === 'meta_review_status' ||
      col.kind === 'multiple_choice' ||
      col.kind === 'grid_multi'
    ) {
      if (col.valueCodes && col.valueCodes.length > 0) {
        const levelsStr = col.valueCodes.map(vc => vc.code).join(', ');
        const labelsStr = col.valueCodes.map(vc => `"${escapeRString(vc.label)}"`).join(', ');
        scriptLines.push(
          `survey_data$${v} <- factor(survey_data$${v}, levels = c(${levelsStr}), labels = c(${labelsStr}))`
        );
      }
    }
    scriptLines.push('');
  }

  scriptLines.push('# Inspect imported dataset structure & summary');
  scriptLines.push('str(survey_data)');
  scriptLines.push('summary(survey_data)');
  scriptLines.push('');

  const rScript = scriptLines.join('\n');

  const zip = new JSZip();
  zip.file('data.csv', dataCsv);
  zip.file('import_to_R.R', rScript);

  const zipUint8Array = await zip.generateAsync({ type: 'uint8array' });
  const zipBlob = new Blob([zipUint8Array as unknown as BlobPart], { type: 'application/zip' });
  const slug = questionnaire.title.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'questionnaire';

  return {
    filename: `${slug}_R_export.zip`,
    dataCsv,
    rScript,
    zipUint8Array,
    zipBlob
  };
};

// -------------------- FORMAT 4: SPSS ANALYTICS BUNDLE (.zip) --------------------

const escapeSpssString = (val: string, maxBytes = 255): string =>
  String(val || '')
    .replace(/\r?\n/g, ' ')
    .replace(/'/g, "''")
    .slice(0, maxBytes);

export const generateQuestionnaireSpssBundle = async (
  questionnaire: Questionnaire,
  submissions: StudioFormSubmission[]
): Promise<{
  filename: string;
  spssDataCsv: string;
  spssSyntax: string;
  zipUint8Array: Uint8Array;
  zipBlob: Blob;
}> => {
  const model = buildNormalizedExportModel(questionnaire, submissions);
  const statHeaders = model.statColumns.map(c => c.varName);

  // Flatten internal newlines in text fields so SPSS /DELCASE=LINE never splits a case row
  const statRows = model.records.map(rec =>
    model.statColumns.map(col => {
      const raw = rec.statValues[col.varName] ?? '';
      if (typeof raw === 'string') {
        return raw.replace(/\r?\n/g, ' ');
      }
      return raw;
    })
  );

  // Clean UTF-8 CSV without BOM
  const spssDataCsv = Papa.unparse({
    fields: statHeaders,
    data: statRows
  });

  // Determine exact SPSS column format specs
  const varSpecs = model.statColumns.map(col => {
    let format = 'A255';
    if (
      col.kind === 'meta_int' ||
      col.kind === 'integer' ||
      col.kind === 'single_choice' ||
      col.kind === 'rating' ||
      col.kind === 'grid_single' ||
      col.kind === 'meta_bool_code' ||
      col.kind === 'meta_review_status' ||
      col.kind === 'multiple_choice' ||
      col.kind === 'grid_multi'
    ) {
      format = 'F8.0';
    } else if (col.kind === 'meta_float' || col.kind === 'decimal') {
      format = 'F12.4';
    } else if (col.kind === 'date') {
      format = 'SDATE10';
    } else if (col.kind === 'meta_datetime') {
      format = 'A24';
    } else {
      let maxObserved = 0;
      for (const rec of model.records) {
        const s = String(rec.statValues[col.varName] ?? '');
        if (s.length > maxObserved) maxObserved = s.length;
      }
      if (col.kind === 'long_text' || col.kind === 'media' || col.id === 'meta_flag_summary') {
        format = `A${Math.max(255, Math.min(4000, maxObserved + 32))}`;
      } else {
        format = `A${Math.max(64, Math.min(1024, maxObserved + 16))}`;
      }
    }
    return { col, format };
  });

  const syntaxLines: string[] = [
    '* ===========================================================================.',
    `* Mealos Analytica — IBM SPSS Statistics Import Syntax.`,
    `* Form: ${escapeSpssString(questionnaire.title, 180)}.`,
    `* Place import_to_spss.sps and spss_data.csv in the same folder, then Run -> All.`,
    '* ===========================================================================.',
    '',
    'GET DATA',
    '  /TYPE=TXT',
    "  /FILE='spss_data.csv'",
    "  /ENCODING='UTF8'",
    '  /DELCASE=LINE',
    '  /DELIMITERS=","',
    '  /QUALIFIER=\'"\'',
    '  /ARRANGEMENT=DELIMITED',
    '  /FIRSTCASE=2',
    '  /VARIABLES='
  ];

  varSpecs.forEach((spec, idx) => {
    const suffix = idx === varSpecs.length - 1 ? '.' : '';
    syntaxLines.push(`  ${spec.col.varName} ${spec.format}${suffix}`);
  });

  syntaxLines.push('');
  syntaxLines.push('VARIABLE LABELS');
  varSpecs.forEach((spec, idx) => {
    const suffix = idx === varSpecs.length - 1 ? '.' : '';
    syntaxLines.push(
      `  ${spec.col.varName} '${escapeSpssString(spec.col.label, 250)}'${suffix}`
    );
  });

  const codedCols = model.statColumns.filter(c => c.valueCodes && c.valueCodes.length > 0);
  if (codedCols.length > 0) {
    syntaxLines.push('');
    syntaxLines.push('VALUE LABELS');
    codedCols.forEach((col, idx) => {
      const pairs = col
        .valueCodes!.map(vc => `${vc.code} '${escapeSpssString(vc.label, 115)}'`)
        .join(' ');
      const prefix = idx > 0 ? '  / ' : '  ';
      const suffix = idx === codedCols.length - 1 ? '.' : '';
      syntaxLines.push(`${prefix}${col.varName} ${pairs}${suffix}`);
    });
  }

  syntaxLines.push('');
  syntaxLines.push('EXECUTE.');
  syntaxLines.push('');

  const spssSyntax = syntaxLines.join('\n');

  const zip = new JSZip();
  zip.file('spss_data.csv', spssDataCsv);
  zip.file('import_to_spss.sps', spssSyntax);

  const zipUint8Array = await zip.generateAsync({ type: 'uint8array' });
  const zipBlob = new Blob([zipUint8Array as unknown as BlobPart], { type: 'application/zip' });
  const slug = questionnaire.title.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'questionnaire';

  return {
    filename: `${slug}_SPSS_export.zip`,
    spssDataCsv,
    spssSyntax,
    zipUint8Array,
    zipBlob
  };
};

// -------------------- DATA SHEETS EXCEL HELPER (exceljs) --------------------

export const generateDataSheetExcelBuffer = async (
  sheetName: string,
  rows: Record<string, unknown>[],
  columnsSchema?: DatasetColumnSchema[]
): Promise<Uint8Array> => {
  const WorkbookCtor = getExcelWorkbookConstructor();
  const workbook = new WorkbookCtor();
  workbook.creator = 'Mealos Analytica';
  workbook.created = new Date();

  const cleanSheetName =
    (sheetName || 'MEAL Export').replace(/[\\/*?:[\]]/g, '_').slice(0, 31) || 'MEAL Export';
  const ws = workbook.addWorksheet(cleanSheetName, {
    views: [{ state: 'frozen', ySplit: 1 }]
  });

  const headers =
    columnsSchema && columnsSchema.length > 0
      ? columnsSchema.map(c => c.label || c.key)
      : rows.length > 0
        ? Object.keys(rows[0])
        : [];

  if (headers.length === 0) {
    const emptyHeader = ws.addRow(['No Data']);
    styleHeaderRow(emptyHeader);
    const buffer = await workbook.xlsx.writeBuffer();
    return new Uint8Array(buffer as ArrayBuffer);
  }

  const schemaByLabel = new Map<string, DatasetColumnSchema>();
  (columnsSchema || []).forEach(c => {
    schemaByLabel.set(c.label || c.key, c);
    schemaByLabel.set(c.key, c);
  });

  const headerRow = ws.addRow(headers);
  styleHeaderRow(headerRow);

  const typedMatrix: Array<Array<string | number | Date | null>> = [];

  for (const row of rows) {
    const rowCells = headers.map(h => {
      const colSchema = schemaByLabel.get(h);
      const rawVal = row[h] !== undefined ? row[h] : colSchema ? row[colSchema.key] : '';
      if (rawVal === null || rawVal === undefined || rawVal === '') {
        return null;
      }

      if (colSchema?.type === 'number') {
        const n = parseStrictNumber(rawVal);
        return n !== null ? n : sanitizeSpreadsheetText(rawVal);
      }

      if (colSchema?.type === 'date') {
        const dt = parseStrictDateParts(rawVal);
        return dt ? dt.utcDate : sanitizeSpreadsheetText(rawVal);
      }

      if (colSchema?.type === 'formula') {
        const n = parseStrictNumber(rawVal);
        if (n !== null) return n;
        return sanitizeSpreadsheetText(rawVal);
      }

      if (!colSchema && typeof rawVal === 'number' && Number.isFinite(rawVal)) {
        return rawVal;
      }
      if (!colSchema && rawVal instanceof Date && Number.isFinite(rawVal.getTime())) {
        return rawVal;
      }
      return sanitizeSpreadsheetText(rawVal);
    });

    typedMatrix.push(rowCells);
    const addedRow = ws.addRow(rowCells);
    headers.forEach((h, idx) => {
      const cell = addedRow.getCell(idx + 1);
      if (cell.value instanceof Date) {
        cell.numFmt = 'yyyy-mm-dd';
      }
    });
  }

  headers.forEach((h, idx) => {
    ws.getColumn(idx + 1).width = computeColumnWidth(
      h,
      typedMatrix.map(r => r[idx])
    );
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
};

// -------------------- BROWSER DOWNLOAD HELPER --------------------

export const triggerBlobDownload = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const exportQuestionnaireData = async (
  format: QuestionnaireExportFormat,
  questionnaire: Questionnaire,
  submissions: StudioFormSubmission[],
  scopeLabel = 'Filtered View'
): Promise<void> => {
  const slug =
    questionnaire.title.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'questionnaire';

  if (format === 'csv') {
    const csv = generateQuestionnaireCsvString(questionnaire, submissions);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    triggerBlobDownload(blob, `${slug}_submissions.csv`);
    return;
  }

  if (format === 'xlsx') {
    const bytes = await generateQuestionnaireExcelBuffer(questionnaire, submissions, scopeLabel);
    const blob = new Blob([bytes as unknown as BlobPart], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    triggerBlobDownload(blob, `${slug}_submissions.xlsx`);
    return;
  }

  if (format === 'r') {
    const bundle = await generateQuestionnaireRBundle(questionnaire, submissions);
    triggerBlobDownload(bundle.zipBlob, bundle.filename);
    return;
  }

  if (format === 'spss') {
    const bundle = await generateQuestionnaireSpssBundle(questionnaire, submissions);
    triggerBlobDownload(bundle.zipBlob, bundle.filename);
  }
};
