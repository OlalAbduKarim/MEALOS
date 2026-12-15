import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {
  buildNormalizedExportModel,
  generateDataSheetExcelBuffer,
  generateQuestionnaireCsvString,
  generateQuestionnaireExcelBuffer,
  generateQuestionnaireRBundle,
  generateQuestionnaireSpssBundle,
  sanitizeVarName
} from '../utils/exportEngine';
import { DatasetColumnSchema, Questionnaire, StudioFormSubmission } from '../types';

const getWorkbookCtor = (): typeof ExcelJS.Workbook => {
  const mod = ExcelJS as unknown as {
    Workbook?: typeof ExcelJS.Workbook;
    default?: { Workbook?: typeof ExcelJS.Workbook };
  };
  return (mod.Workbook || mod.default?.Workbook)!;
};

const buildSampleQuestionnaire = (): Questionnaire => ({
  id: 'q_export_suite',
  projectId: 'proj_export',
  title: 'Community Service & Facility Audit 2026',
  description: 'Multi-format export test questionnaire',
  status: 'active',
  schema: {
    sections: [
      {
        id: 'sec_1',
        title: 'Consent & Profile',
        questions: [
          {
            id: 'q_consent',
            key: 'consent',
            label: '1. Do you consent to participate?',
            type: 'single_choice',
            required: true,
            options: ['Yes', 'No'],
            enableOptionRouting: true,
            optionRouting: {
              No: { action: 'end_early' }
            }
          },
          {
            id: 'q_age',
            key: 'respondent_age',
            label: '2. Respondent Age (Years)',
            type: 'age',
            required: true
          },
          {
            id: 'q_score',
            key: 'distance_km',
            label: 'Distance to Clinic (km)',
            type: 'decimal',
            required: false
          },
          {
            id: 'q_visit_date',
            key: 'visit_date',
            label: 'Visit Date',
            type: 'date',
            required: true
          }
        ]
      },
      {
        id: 'sec_2',
        title: 'Services & Ratings',
        questions: [
          {
            id: 'q_services',
            key: 'services_used',
            label: 'Services Accessed (Check all that apply)',
            type: 'multiple_choice',
            required: false,
            options: ['Water Supply', 'Sanitation', 'Hygiene Kits', 'Nutrition']
          },
          {
            id: 'q_rating',
            key: 'overall_rating',
            label: 'Overall Satisfaction Rating',
            type: 'rating',
            required: false,
            ratingMax: 5
          },
          {
            id: 'q_grid',
            key: 'facility_matrix',
            label: 'Facility Quality Matrix',
            type: 'multiple_choice_grid',
            required: false,
            allowMultiplePerRow: false,
            gridRows: [
              { id: 'r_staff', key: 'staff', label: 'Staff Respect' },
              { id: 'r_clean', key: 'clean', label: 'Cleanliness' }
            ],
            gridColumns: ['Poor', 'Fair', 'Good']
          },
          {
            id: 'q_notes',
            key: 'field_notes',
            label: "Interviewer's Observations",
            type: 'long_text',
            required: false
          },
          {
            id: 'q_photo',
            key: 'site_photo',
            label: 'Site Evidence Photo',
            type: 'image',
            required: false
          }
        ]
      }
    ]
  },
  settings: {
    capture_gps: true,
    min_expected_seconds_per_question: 4,
    flag_odd_hours: false,
    allow_duplicate_gps: true
  }
});

const buildSampleSubmissions = (): StudioFormSubmission[] => [
  {
    id: 'sub_001',
    questionnaireId: 'q_export_suite',
    projectId: 'proj_export',
    collectorName: 'Amina K.',
    answers: {
      q_consent: 'Yes',
      q_age: '34',
      q_score: 12.75,
      q_visit_date: '2026-06-15',
      q_services: ['Water Supply', 'Hygiene Kits'],
      q_rating: 4,
      q_grid: {
        r_staff: 'Good',
        r_clean: 'Fair'
      },
      q_notes: "Facility was clean.\nStaff said 'welcome' to visitors.",
      q_photo: ['org_1/proj_export/sub_001/photo_a.jpg', 'org_1/proj_export/sub_001/photo_b.jpg']
    },
    startedAt: '2026-06-15T08:10:00Z',
    submittedAt: '2026-06-15T08:15:30Z',
    durationSeconds: 330,
    gpsLat: 0.3476,
    gpsLng: 32.5825,
    gpsAccuracyMeters: 8.5,
    collectedOffline: false,
    reviewStatus: 'approved',
    flags: []
  },
  {
    id: 'sub_002',
    questionnaireId: 'q_export_suite',
    projectId: 'proj_export',
    collectorName: '=HYPERLINK("http://bad")',
    answers: {
      q_consent: 'No',
      // Simulated leftover answers in skipped sections — must be blanked by export engine!
      q_age: 45,
      q_services: ['Water Supply'],
      q_grid: { r_staff: 'Poor', r_clean: 'Poor' }
    },
    startedAt: '2026-06-15T09:00:00Z',
    submittedAt: '2026-06-15T09:00:05Z',
    durationSeconds: 5,
    gpsLat: null,
    gpsLng: null,
    gpsAccuracyMeters: null,
    collectedOffline: true,
    reviewStatus: 'flagged',
    terminatedEarly: true,
    terminationReason: '1. Do you consent to participate?: No',
    flags: [
      {
        id: 'flag_1',
        submissionId: 'sub_002',
        flagType: 'GPS_MISSING',
        severity: 'warning',
        message: 'GPS coordinates were not captured.',
        resolved: false
      }
    ]
  }
];

describe('Export Engine — Variable Sanitization & Normalization', () => {
  it('generates unique lowercase <=32-char identifiers starting with a letter', () => {
    const used = new Set<string>();
    const v1 = sanitizeVarName('1. Total Household Income ($/mo) — Baseline & Endline Survey!', used);
    const v2 = sanitizeVarName('1. Total Household Income ($/mo) — Baseline & Endline Survey!', used);
    const v3 = sanitizeVarName('___', used);

    expect(v1.length).toBeLessThanOrEqual(32);
    expect(v2.length).toBeLessThanOrEqual(32);
    expect(v1).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(v2).toMatch(/^[a-z][a-z0-9_]*_2$/);
    expect(v1).not.toBe(v2);
    expect(v3).toBe('v_field');
  });

  it('expands multi-select dummies cleanly and leaves skipped questions blank rather than 0', () => {
    const q = buildSampleQuestionnaire();
    const subs = buildSampleSubmissions();
    const model = buildNormalizedExportModel(q, subs);

    // Check services_used expanded to 4 binary dummies in statColumns
    const serviceDummies = model.statColumns.filter(c => c.questionId === 'q_services');
    expect(serviceDummies.map(d => d.varName)).toEqual([
      'services_used___1',
      'services_used___2',
      'services_used___3',
      'services_used___4'
    ]);

    // Row 0 (consented): Water Supply (1) & Hygiene Kits (3) checked; Sanitation (2) & Nutrition (4) unchecked = 0
    expect(model.records[0].statValues.services_used___1).toBe(1);
    expect(model.records[0].statValues.services_used___2).toBe(0);
    expect(model.records[0].statValues.services_used___3).toBe(1);
    expect(model.records[0].statValues.services_used___4).toBe(0);

    // Row 1 (terminated early after Consent = No): skipped dummies are '' (NOT 0!)
    expect(model.records[1].statValues.services_used___1).toBe('');
    expect(model.records[1].statValues.services_used___2).toBe('');
    expect(model.records[1].excelValues.respondent_age).toBeNull();
    expect(model.records[1].csvValues.respondent_age).toBe('');
  });
});

describe('Export Engine — Excel (.xlsx), CSV, R (.zip), and SPSS (.zip)', () => {
  it('generates a multi-sheet ExcelJS workbook with strict native numbers, UTC dates, Codebook & Summary', async () => {
    const q = buildSampleQuestionnaire();
    const subs = buildSampleSubmissions();
    const buffer = await generateQuestionnaireExcelBuffer(q, subs, 'All Submissions');

    const Workbook = getWorkbookCtor();
    const wb = new Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);

    expect(wb.worksheets.map(w => w.name)).toEqual([
      'Submissions Data',
      'Codebook',
      'Summary'
    ]);

    const dataSheet = wb.getWorksheet('Submissions Data')!;
    expect(dataSheet.views[0]?.state).toBe('frozen');
    expect((dataSheet.views[0] as { ySplit?: number })?.ySplit).toBe(1);

    const headers: string[] = [];
    dataSheet.getRow(1).eachCell(c => headers.push(String(c.value)));
    expect(headers).toContain('2. Respondent Age (Years)');
    expect(headers).toContain('Facility Quality Matrix [Staff Respect]');
    expect(headers).toContain('Facility Quality Matrix [Cleanliness]');

    const ageColIdx = headers.indexOf('2. Respondent Age (Years)') + 1;
    const distColIdx = headers.indexOf('Distance to Clinic (km)') + 1;
    const dateColIdx = headers.indexOf('Visit Date') + 1;
    const collectorColIdx = headers.indexOf('Collector Name') + 1;
    const staffColIdx = headers.indexOf('Facility Quality Matrix [Staff Respect]') + 1;

    // Row 2 = first submission (native numbers & Dates!)
    expect(dataSheet.getRow(2).getCell(ageColIdx).value).toBe(34);
    expect(typeof dataSheet.getRow(2).getCell(ageColIdx).value).toBe('number');
    expect(dataSheet.getRow(2).getCell(distColIdx).value).toBe(12.75);
    const excelDate = dataSheet.getRow(2).getCell(dateColIdx).value;
    expect(excelDate).toBeInstanceOf(Date);
    expect((excelDate as Date).getUTCFullYear()).toBe(2026);
    expect((excelDate as Date).getUTCMonth()).toBe(5); // June (0-indexed)
    expect((excelDate as Date).getUTCDate()).toBe(15);
    expect(dataSheet.getRow(2).getCell(staffColIdx).value).toBe('Good');

    // Row 3 = early terminated submission (formula guarded collector name, null skipped age)
    expect(dataSheet.getRow(3).getCell(collectorColIdx).value).toBe("'=HYPERLINK(\"http://bad\")");
    expect(dataSheet.getRow(3).getCell(ageColIdx).value).toBeNull();

    // Verify Codebook sheet
    const codebook = wb.getWorksheet('Codebook')!;
    const codebookText = codebook
      .getSheetValues()
      .map(r => (Array.isArray(r) ? r.join(' | ') : ''))
      .join('\n');
    expect(codebookText).toContain('1 = Yes | 2 = No');
    expect(codebookText).toContain('services_used___1');
    expect(codebookText).toContain('End Interview Early');

    // Verify Summary sheet
    const summary = wb.getWorksheet('Summary')!;
    const summaryText = summary
      .getSheetValues()
      .map(r => (Array.isArray(r) ? r.join(': ') : ''))
      .join('\n');
    expect(summaryText).toContain('Total Exported Submissions: 2');
    expect(summaryText).toContain('Approved Submissions: 1');
    expect(summaryText).toContain('Early Terminations: 1');
    expect(summaryText).toContain('GPS Capture Rate (%): 50');
  });

  it('generates typed Data Sheet Excel workbooks honoring DatasetColumnSchema', async () => {
    const schema: DatasetColumnSchema[] = [
      { key: 'site', label: 'Facility Name', type: 'categorical' },
      { key: 'visits', label: 'Monthly Visits', type: 'number' },
      { key: 'report_date', label: 'Report Date', type: 'date' }
    ];
    const rows = [
      { 'Facility Name': '=SUM(A1)', 'Monthly Visits': '142', 'Report Date': '2026-07-04' },
      { 'Facility Name': 'Clinic B', 'Monthly Visits': '', 'Report Date': '2026-07-10' }
    ];
    const bytes = await generateDataSheetExcelBuffer('Facility Log', rows, schema);
    const Workbook = getWorkbookCtor();
    const wb = new Workbook();
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);

    const ws = wb.getWorksheet('Facility Log')!;
    expect(ws.getRow(2).getCell(1).value).toBe("'=SUM(A1)");
    expect(ws.getRow(2).getCell(2).value).toBe(142);
    expect(typeof ws.getRow(2).getCell(2).value).toBe('number');
    expect(ws.getRow(2).getCell(3).value).toBeInstanceOf(Date);
    expect(ws.getRow(3).getCell(2).value).toBeNull();
  });

  it('generates clean flat CSV with expanded grid columns and joined multi-select values', () => {
    const q = buildSampleQuestionnaire();
    const subs = buildSampleSubmissions();
    const csv = generateQuestionnaireCsvString(q, subs);

    expect(csv).toContain('Facility Quality Matrix [Staff Respect]');
    expect(csv).toContain('Water Supply; Hygiene Kits');
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toContain('[object Object]');
  });

  it('generates an R analytics bundle (.zip) containing BOM-free data.csv and runnable import_to_R.R', async () => {
    const q = buildSampleQuestionnaire();
    const subs = buildSampleSubmissions();
    const bundle = await generateQuestionnaireRBundle(q, subs);

    expect(bundle.filename).toMatch(/_R_export\.zip$/);
    expect(bundle.dataCsv.startsWith('\uFEFF')).toBe(false);

    const zip = await JSZip.loadAsync(bundle.zipUint8Array);
    const csvInZip = await zip.file('data.csv')!.async('string');
    const rScriptInZip = await zip.file('import_to_R.R')!.async('string');

    expect(csvInZip).toContain('services_used___1');
    expect(csvInZip.split(/\r?\n/)[0]).toContain('facility_matrix_staff');
    expect(rScriptInZip).toContain('survey_data <- read.csv(');
    expect(rScriptInZip).toContain('as.numeric(');
    expect(rScriptInZip).toContain('as.Date(');
    expect(rScriptInZip).toContain('factor(survey_data$facility_matrix_staff, levels = c(1, 2, 3), labels = c("Poor", "Fair", "Good"))');
    expect(rScriptInZip).toContain('summary(survey_data)');
  });

  it('generates an SPSS analytics bundle (.zip) with newline-safe spss_data.csv and valid .sps syntax', async () => {
    const q = buildSampleQuestionnaire();
    const subs = buildSampleSubmissions();
    const bundle = await generateQuestionnaireSpssBundle(q, subs);

    expect(bundle.filename).toMatch(/_SPSS_export\.zip$/);
    expect(bundle.spssDataCsv.startsWith('\uFEFF')).toBe(false);

    const zip = await JSZip.loadAsync(bundle.zipUint8Array);
    const csvInZip = await zip.file('spss_data.csv')!.async('string');
    const spsInZip = await zip.file('import_to_spss.sps')!.async('string');

    // Internal newline inside long_text must be flattened so SPSS DELCASE=LINE sees exactly 3 lines (1 header + 2 cases)
    const lines = csvInZip.trim().split(/\r?\n/);
    expect(lines).toHaveLength(3);
    expect(csvInZip).toContain('Facility was clean. Staff said');

    expect(spsInZip).toContain("GET DATA\n  /TYPE=TXT\n  /FILE='spss_data.csv'");
    expect(spsInZip).toContain('visit_date SDATE10');
    expect(spsInZip).toContain('VARIABLE LABELS');
    expect(spsInZip).toContain("Interviewer''s Observations"); // Escaped single quote!
    expect(spsInZip).toContain('VALUE LABELS');
    expect(spsInZip).toContain("1 'Poor' 2 'Fair' 3 'Good'");
    expect(spsInZip.trim().endsWith('EXECUTE.')).toBe(true);
  });
});
