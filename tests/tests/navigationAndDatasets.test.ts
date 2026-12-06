import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import fs from 'node:fs';
import path from 'node:path';
import { FeatureViewType, RibbonTabConfig, RibbonTabId } from '../types';
import {
  FEATURE_VIEW_LABELS,
  VIEW_TO_RIBBON_TAB_MAP,
  getDefaultViewForRibbonTab,
  getRibbonTabForView
} from '../utils/navigationUtils';
import {
  inferDatasetSchema,
  parseCsvDatasetText,
  parseExcelBufferToDataset
} from '../utils/datasetAnalytics';

const MOCK_HOME_TABS: RibbonTabConfig[] = [
  { id: 'home', title: 'Home', groups: [] },
  { id: 'meal_workspace', title: 'MEAL Workspace', groups: [] },
  { id: 'frameworks', title: 'M&E Frameworks', groups: [] },
  { id: 'data_management', title: 'Data & Datasets', groups: [] },
  { id: 'analysis_reporting', title: 'Analysis & Reports', groups: [] },
  { id: 'learning_collaboration', title: 'Learning & Team', groups: [] },
  { id: 'task_project_management', title: 'Tasks & Workflow', groups: [] },
  { id: 'admin', title: 'System Admin', groups: [] }
];

const MOCK_PROJECT_TABS_NO_ADMIN: RibbonTabConfig[] = [
  { id: 'project_home', title: 'Project Space', groups: [] },
  { id: 'meal_workspace', title: 'MEAL Workspace', groups: [] },
  { id: 'frameworks', title: 'M&E Frameworks', groups: [] },
  { id: 'data_management', title: 'Data & Datasets', groups: [] },
  { id: 'analysis_reporting', title: 'Analysis & Reports', groups: [] },
  { id: 'learning_collaboration', title: 'Learning & Team', groups: [] },
  { id: 'task_project_management', title: 'Tasks & Workflow', groups: [] }
];

describe('Navigation & Ribbon Tab Integrity', () => {
  it('maps every FeatureViewType to a valid RibbonTabId and human label', () => {
    const validTabs = new Set<RibbonTabId>([
      'home',
      'meal_workspace',
      'project_home',
      'frameworks',
      'data_management',
      'analysis_reporting',
      'learning_collaboration',
      'task_project_management',
      'admin'
    ]);

    const mappedViews = Object.keys(VIEW_TO_RIBBON_TAB_MAP) as FeatureViewType[];
    const labeledViews = Object.keys(FEATURE_VIEW_LABELS) as FeatureViewType[];

    expect(mappedViews.length).toBeGreaterThanOrEqual(55);
    expect(new Set(mappedViews)).toEqual(new Set(labeledViews));

    for (const view of mappedViews) {
      expect(validTabs.has(VIEW_TO_RIBBON_TAB_MAP[view])).toBe(true);
      expect(FEATURE_VIEW_LABELS[view].trim().length).toBeGreaterThan(0);
    }
  });

  it('resolves sensible default views when clicking top ribbon tabs directly', () => {
    expect(getDefaultViewForRibbonTab('home')).toBeNull();
    expect(getDefaultViewForRibbonTab('project_home')).toBeNull();
    expect(getDefaultViewForRibbonTab('meal_workspace')).toBe('meal_workspace');
    expect(getDefaultViewForRibbonTab('frameworks')).toBe('logframe_designer');
    expect(getDefaultViewForRibbonTab('data_management')).toBe('data_period_tracking');
    expect(getDefaultViewForRibbonTab('analysis_reporting')).toBe('analysis_stats');
    expect(getDefaultViewForRibbonTab('learning_collaboration')).toBe('success_stories_repo');
    expect(getDefaultViewForRibbonTab('task_project_management')).toBe('meal_activity_tracker');
    expect(getDefaultViewForRibbonTab('admin')).toBe('manage_users');
  });

  it('keeps ribbon tab synchronized with active view and falls back safely when tab is unavailable', () => {
    expect(getRibbonTabForView('data_period_tracking', MOCK_HOME_TABS)).toBe('data_management');
    expect(getRibbonTabForView('datasets_workspace', MOCK_PROJECT_TABS_NO_ADMIN)).toBe('data_management');
    expect(getRibbonTabForView('analysis_stats', MOCK_PROJECT_TABS_NO_ADMIN)).toBe('analysis_reporting');
    expect(getRibbonTabForView(null, MOCK_HOME_TABS)).toBe('home');
    expect(getRibbonTabForView(null, MOCK_PROJECT_TABS_NO_ADMIN)).toBe('project_home');

    // If a non-admin user views an admin route or tab is absent, never return an orphaned tab ID
    expect(getRibbonTabForView('manage_users', MOCK_PROJECT_TABS_NO_ADMIN)).toBe('project_home');
  });

  it('has removed all PlaceholderFeatureView stubs from App.tsx', () => {
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'App.tsx'), 'utf8');
    expect(appSource).not.toContain('PlaceholderFeatureView');
    expect(appSource).not.toContain('under development');
  });
});

describe('Datasets CSV & Excel Faithful Ingestion', () => {
  it('strips UTF-8 BOM, preserves exact numeric/string column order, leading zeros, quoted commas, blank and duplicate headers', () => {
    const bomCsv =
      '\uFEFFParticipant_ID,2024,2025,Full Name,,Score,Score\r\n' +
      '0012,14,8,"Doe, Jane",North Clinic,18,18\r\n' +
      '0013,16,,Smith John,South Clinic,15,12,ExtraCell\r\n';

    const { schema, rows } = parseCsvDatasetText(bomCsv);

    // Exact column order preserved (JS Object.keys would have moved 2024 & 2025 before Participant_ID!)
    expect(schema.map((c) => c.key)).toEqual([
      'Participant_ID',
      '2024',
      '2025',
      'Full Name',
      'Column 5',
      'Score',
      'Score (2)',
      'Column 8'
    ]);

    expect(rows).toHaveLength(2);
    // First column (previously broken by BOM) is preserved cleanly, including leading zeros
    expect(rows[0]['Participant_ID']).toBe('0012');
    expect(rows[0]['2024']).toBe('14');
    expect(rows[0]['2025']).toBe('8');
    expect(rows[0]['Full Name']).toBe('Doe, Jane');
    expect(rows[0]['Column 5']).toBe('North Clinic');
    expect(rows[0]['Score']).toBe('18');
    expect(rows[0]['Score (2)']).toBe('18');
    expect(rows[0]['Column 8']).toBe('');

    expect(rows[1]['Participant_ID']).toBe('0013');
    expect(rows[1]['2025']).toBe('');
    expect(rows[1]['Column 8']).toBe('ExtraCell');

    const byKey = Object.fromEntries(schema.map((c) => [c.key, c.type]));
    expect(byKey['2024']).toBe('number');
    expect(byKey['Score']).toBe('number');
  });

  it('parses Excel workbooks preserving column header sequence and cell values', () => {
    const aoa = [
      ['ID', '2025', '2026', 'District', 'GAD7_Exit'],
      ['P001', '12', '7', 'Kampala', '7'],
      ['P002', '15', '11', 'Gulu', '11']
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Cohort');
    const arrayBuffer = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const { schema, rows } = parseExcelBufferToDataset(arrayBuffer);

    expect(schema.map((s) => s.label)).toEqual(['ID', '2025', '2026', 'District', 'GAD7_Exit']);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      ID: 'P001',
      '2025': '12',
      '2026': '7',
      District: 'Kampala',
      GAD7_Exit: '7'
    });
  });

  it('respects orderedColumns in inferDatasetSchema even for empty datasets', () => {
    const schema = inferDatasetSchema([], [
      { key: '2024', label: '2024' },
      { key: 'Participant_ID', label: 'Participant_ID' }
    ]);
    expect(schema.map((s) => s.key)).toEqual(['2024', 'Participant_ID']);
  });
});
