import React, { useCallback, useEffect, useState } from 'react';
import { MealReport, Project } from '../../types';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { DocumentDuplicateIcon, PlusIcon } from '../../constants';

export interface ReportTemplatePreset {
  id: string;
  name: string;
  reportType: MealReport['reportType'];
  defaultPeriod: string;
  confidentialityLabel: string;
  summaryTemplate: string;
  findingsTemplate: string;
  sectionsIncluded: string[];
  isBuiltIn?: boolean;
}

const BUILTIN_REPORT_TEMPLATES: ReportTemplatePreset[] = [
  {
    id: 'builtin_usaid_quarterly',
    name: 'Donor Quarterly Performance Progress Report (PPR)',
    reportType: 'quarterly',
    defaultPeriod: `${new Date().getFullYear()}-Q1`,
    confidentialityLabel: 'CONFIDENTIAL — DONOR & PARTNER',
    summaryTemplate:
      'Summarize quarterly cumulative indicator progress against annual targets, highlight key implementation milestones, and note variances >10%.',
    findingsTemplate:
      '1. Enablers of implementation progress\n2. Contextual bottlenecks & mitigation steps\n3. Data Quality Assurance (DQA) verification status\n4. Priorities for next quarter',
    sectionsIncluded: ['Executive Summary', 'Indicator Tracking Table', 'Variance Analysis', 'DQA Notes', 'Next Quarter Plan'],
    isBuiltIn: true
  },
  {
    id: 'builtin_annual_donor',
    name: 'Annual Donor Compliance & Impact Dossier',
    reportType: 'annual',
    defaultPeriod: `${new Date().getFullYear()} Annual`,
    confidentialityLabel: 'CONFIDENTIAL — DONOR & PARTNER',
    summaryTemplate:
      'Provide a comprehensive year-end synthesis of outcome achievement, beneficiary reach, accountability trends, and value-for-money insights.',
    findingsTemplate:
      '1. Outcome & Impact Synthesis\n2. Equity & Disaggregation Insights\n3. Risk Register & Adaptive Management\n4. Success Stories & Community Voices',
    sectionsIncluded: ['Annual Outcomes', 'Disaggregation Summary', 'Risk & Mitigation', 'Success Stories', 'Financial/Operational Alignment'],
    isBuiltIn: true
  },
  {
    id: 'builtin_eval_brief',
    name: 'Baseline / Endline Evaluation Executive Brief',
    reportType: 'donor',
    defaultPeriod: 'Evaluation Cycle',
    confidentialityLabel: 'PUBLIC / EXTERNAL BRIEF',
    summaryTemplate:
      'Present key evaluation benchmarks comparing baseline and endline indicators alongside statistical significance and OECD-DAC criteria.',
    findingsTemplate:
      '1. Relevance & Coherence\n2. Effectiveness & Statistical Gains\n3. Sustainability & Local Ownership\n4. Actionable Management Response',
    sectionsIncluded: ['Study Methodology', 'Baseline vs Endline Table', 'Key Findings', 'Recommendations'],
    isBuiltIn: true
  },
  {
    id: 'builtin_monthly_ops',
    name: 'Internal Monthly Field Supervision Brief',
    reportType: 'monthly',
    defaultPeriod: new Date().toISOString().slice(0, 7),
    confidentialityLabel: 'INTERNAL USE ONLY',
    summaryTemplate:
      'Internal operational digest covering monthly field data collection volume, quality flag resolution, and site supervision check-ins.',
    findingsTemplate:
      '1. Submission Volume & Coverage\n2. Field Quality Flags & Follow-up\n3. Urgent Operational Actions',
    sectionsIncluded: ['Monthly Targets', 'Field Quality Flags', 'Corrective Actions'],
    isBuiltIn: true
  }
];

interface ReportTemplatesViewProps {
  activeProject: Project | null;
  onUseTemplate: (preset: ReportTemplatePreset) => void;
}

export const ReportTemplatesView: React.FC<ReportTemplatesViewProps> = ({
  activeProject,
  onUseTemplate
}) => {
  const [customTemplates, setCustomTemplates] = useState<ReportTemplatePreset[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [tmplName, setTmplName] = useState('');
  const [tmplType, setTmplType] = useState<MealReport['reportType']>('quarterly');
  const [tmplPeriod, setTmplPeriod] = useState(`${new Date().getFullYear()}-Q1`);
  const [tmplConf, setTmplConf] = useState('INTERNAL USE ONLY');
  const [tmplSummary, setTmplSummary] = useState('');
  const [tmplFindings, setTmplFindings] = useState('');
  const [tmplSections, setTmplSections] = useState('Executive Summary, Indicator Table, Key Findings, Next Steps');
  const [isSaving, setIsSaving] = useState(false);

  const canManage = accessControl.canPublishReport();

  const loadCustomTemplates = useCallback(async () => {
    if (!activeProject?.id) {
      setCustomTemplates([]);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const res = await mealApiClient.getMealReports(activeProject.id);
      if (!res.success) {
        setError(res.error || 'Failed to load custom report templates.');
        return;
      }
      const list = (res.data || [])
        .filter(r => (r.reportType as string) === 'template' || r.id.startsWith('rtpl_'))
        .map(r => {
          const meta = Array.isArray(r.indicatorSnapshots) ? (r.indicatorSnapshots[0] as any) : null;
          return {
            id: r.id,
            name: r.title,
            reportType: (meta?.targetReportType || 'custom') as MealReport['reportType'],
            defaultPeriod: r.reportingPeriod || `${new Date().getFullYear()}-Q1`,
            confidentialityLabel: r.confidentialityLabel || 'INTERNAL USE ONLY',
            summaryTemplate: r.executiveSummary || '',
            findingsTemplate: r.findings || '',
            sectionsIncluded: Array.isArray(meta?.sectionsIncluded)
              ? meta.sectionsIncluded
              : ['Executive Summary', 'Indicator Table', 'Key Findings'],
            isBuiltIn: false
          } as ReportTemplatePreset;
        });
      setCustomTemplates(list);
    } finally {
      setIsLoading(false);
    }
  }, [activeProject?.id]);

  useEffect(() => {
    loadCustomTemplates();
  }, [loadCustomTemplates]);

  const openCreateModal = (seed?: ReportTemplatePreset) => {
    setEditingId(seed && !seed.isBuiltIn ? seed.id : null);
    setTmplName(seed ? (seed.isBuiltIn ? `${seed.name} (Copy)` : seed.name) : '');
    setTmplType(seed?.reportType || 'quarterly');
    setTmplPeriod(seed?.defaultPeriod || `${new Date().getFullYear()}-Q1`);
    setTmplConf(seed?.confidentialityLabel || 'INTERNAL USE ONLY');
    setTmplSummary(seed?.summaryTemplate || '');
    setTmplFindings(seed?.findingsTemplate || '');
    setTmplSections((seed?.sectionsIncluded || ['Executive Summary', 'Indicator Table']).join(', '));
    setIsModalOpen(true);
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !tmplName.trim()) return;
    setIsSaving(true);
    setError(null);

    const parsedSections = tmplSections
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

    const record: MealReport = {
      id: editingId || `rtpl_${Date.now()}`,
      projectId: activeProject.id,
      title: tmplName.trim(),
      reportType: 'template' as any,
      reportingPeriod: tmplPeriod.trim() || `${new Date().getFullYear()}-Q1`,
      executiveSummary: tmplSummary.trim(),
      findings: tmplFindings.trim(),
      confidentialityLabel: tmplConf,
      indicatorSnapshots: [
        {
          indicatorId: '__template_meta__',
          indicatorName: tmplName.trim(),
          targetValue: 0,
          actualValue: 0,
          achievementPct: 0,
          status: 'N/A' as any,
          targetReportType: tmplType,
          sectionsIncluded: parsedSections
        } as any
      ],
      status: 'draft',
      createdAt: new Date().toISOString()
    };

    try {
      const res = await mealApiClient.saveMealReport(record);
      if (!res.success) {
        setError(res.error || 'Failed to save report template to Supabase.');
        return;
      }
      await loadCustomTemplates();
      setIsModalOpen(false);
      setNotice(`Saved custom report template "${record.title}" to Supabase.`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    const res = await mealApiClient.deleteMealReport(id);
    if (!res.success) {
      setError(res.error || 'Failed to delete template.');
      return;
    }
    setCustomTemplates(prev => prev.filter(t => t.id !== id));
    setNotice('Deleted custom report template.');
  };

  if (!activeProject) {
    return (
      <div className="p-8 text-center bg-white rounded-lg border border-neutral-200">
        <p className="text-neutral-600">Select an active project to manage or apply report templates.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-white p-5 rounded-lg border border-neutral-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="p-2 bg-amber-50 text-amber-700 rounded-md">
            <DocumentDuplicateIcon className="w-6 h-6" />
          </span>
          <div>
            <h2 className="text-xl font-bold text-neutral-800">Report Templates Manager</h2>
            <p className="text-xs text-neutral-500">
              Standardize donor &amp; institutional reporting structures, create reusable project templates, and launch them directly in Report Builder.
            </p>
          </div>
        </div>

        {canManage && (
          <Button size="sm" onClick={() => openCreateModal()} leftIcon={<PlusIcon />}>
            Create Custom Template
          </Button>
        )}
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg text-xs flex justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Custom Project Templates */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-neutral-800 uppercase tracking-wider">
            Saved Custom Templates ({customTemplates.length})
          </h3>
          {isLoading && <span className="text-xs text-neutral-500">Loading from Supabase...</span>}
        </div>

        {customTemplates.length === 0 ? (
          <Card className="p-5 bg-neutral-50 border border-dashed border-neutral-300 text-center text-xs text-neutral-500">
            No custom templates saved for this project yet. Click &ldquo;Create Custom Template&rdquo; or clone any standard template below.
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {customTemplates.map(t => (
              <Card key={t.id} className="p-4 bg-white border border-neutral-200 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-primary">
                    <span className="uppercase font-bold">{t.reportType}</span>
                    <span className="text-neutral-500">{t.confidentialityLabel}</span>
                  </div>
                  <h4 className="text-base font-bold text-neutral-900">{t.name}</h4>
                  <p className="text-xs text-neutral-600 line-clamp-2">{t.summaryTemplate}</p>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {t.sectionsIncluded.map(sec => (
                      <span key={sec} className="px-2 py-0.5 text-[10px] rounded bg-neutral-100 text-neutral-700 font-medium">
                        {sec}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-neutral-100">
                  {canManage && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => openCreateModal(t)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => handleDeleteTemplate(t.id)}>
                        Delete
                      </Button>
                    </>
                  )}
                  <Button size="sm" variant="primary" onClick={() => onUseTemplate(t)}>
                    Use in Report Builder &rarr;
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Standard Built-In Templates */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-neutral-800 uppercase tracking-wider">
          Standard Institutional &amp; Donor Templates
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {BUILTIN_REPORT_TEMPLATES.map(t => (
            <Card key={t.id} className="p-4 bg-white border border-neutral-200 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-amber-700">
                  <span className="uppercase font-bold">{t.reportType}</span>
                  <span className="text-neutral-500">{t.confidentialityLabel}</span>
                </div>
                <h4 className="text-base font-bold text-neutral-900">{t.name}</h4>
                <p className="text-xs text-neutral-600">{t.summaryTemplate}</p>
                <div className="flex flex-wrap gap-1 pt-1">
                  {t.sectionsIncluded.map(sec => (
                    <span key={sec} className="px-2 py-0.5 text-[10px] rounded bg-amber-50 text-amber-900 font-medium">
                      {sec}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-neutral-100">
                {canManage && (
                  <Button size="sm" variant="secondary" onClick={() => openCreateModal(t)}>
                    Customize Copy
                  </Button>
                )}
                <Button size="sm" variant="primary" onClick={() => onUseTemplate(t)}>
                  Use in Report Builder &rarr;
                </Button>
              </div>
            </Card>
          ))}
        </div>
      </div>

      {/* Create / Edit Template Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveTemplate}
            className="bg-white rounded-xl shadow-2xl max-w-lg w-full p-6 space-y-3 max-h-[90vh] overflow-y-auto"
          >
            <h3 className="text-base font-bold text-neutral-800 border-b pb-2">
              {editingId ? 'Edit Report Template' : 'Create Custom Report Template'}
            </h3>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Template Name *</label>
              <input
                type="text"
                required
                value={tmplName}
                onChange={e => setTmplName(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm"
                placeholder="e.g., USAID Semi-Annual Performance Brief"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Report Type</label>
                <select
                  value={tmplType}
                  onChange={e => setTmplType(e.target.value as MealReport['reportType'])}
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-xs bg-white"
                >
                  <option value="quarterly">Quarterly</option>
                  <option value="annual">Annual</option>
                  <option value="monthly">Monthly</option>
                  <option value="donor">Donor Compliance</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Default Period Label</label>
                <input
                  type="text"
                  value={tmplPeriod}
                  onChange={e => setTmplPeriod(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Confidentiality Classification</label>
              <select
                value={tmplConf}
                onChange={e => setTmplConf(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs bg-white"
              >
                <option value="INTERNAL USE ONLY">INTERNAL USE ONLY</option>
                <option value="CONFIDENTIAL — DONOR & PARTNER">CONFIDENTIAL — DONOR &amp; PARTNER</option>
                <option value="PUBLIC / EXTERNAL BRIEF">PUBLIC / EXTERNAL BRIEF</option>
                <option value="RESTRICTED — SAFEGUARDING">RESTRICTED — SAFEGUARDING</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">
                Sections Included (comma-separated)
              </label>
              <input
                type="text"
                value={tmplSections}
                onChange={e => setTmplSections(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">
                Executive Summary Prompt / Boilerplate
              </label>
              <textarea
                rows={3}
                value={tmplSummary}
                onChange={e => setTmplSummary(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">
                Findings &amp; Recommendations Structure
              </label>
              <textarea
                rows={3}
                value={tmplFindings}
                onChange={e => setTmplFindings(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t">
              <Button type="button" size="sm" variant="secondary" onClick={() => setIsModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isSaving}>
                {isSaving ? 'Saving...' : 'Save Template'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default ReportTemplatesView;
