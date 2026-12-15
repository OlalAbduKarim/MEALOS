import React, { useState, useEffect, useCallback } from 'react';
import { Project, Indicator, DataPoint, MealReport, SuccessStory } from '../../types';
import Card from '../ui/Card';
import Button from '../ui/Button';
import { DocumentReportIcon, DownloadIcon, PlusIcon } from '../../constants';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import { calculateIndicatorMetrics } from '../../utils/mneUtils';
import { exportRowsToSpreadsheet } from '../../utils/datasetAnalytics';
import { recordDocumentVersion } from '../../services/versionService';
import DocumentVersionHistoryDrawer from '../ui/DocumentVersionHistoryDrawer';

import type { ReportTemplatePreset } from './ReportTemplatesView';

interface ReportGeneratorViewProps {
  activeProject: Project | null;
  projectIndicators: Indicator[];
  allDataPoints: DataPoint[];
  successStories?: SuccessStory[];
  initialTemplatePreset?: ReportTemplatePreset | null;
  onTemplatePresetConsumed?: () => void;
  onOpenPdfStudio?: () => void;
}

export const ReportGeneratorView: React.FC<ReportGeneratorViewProps> = ({
  activeProject,
  projectIndicators = [],
  allDataPoints = [],
  initialTemplatePreset = null,
  onTemplatePresetConsumed,
  onOpenPdfStudio
}) => {
  const [reports, setReports] = useState<MealReport[]>([]);
  const [activeReport, setActiveReport] = useState<MealReport | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // New report builder fields
  const [repTitle, setRepTitle] = useState('');
  const [repType, setRepType] = useState<MealReport['reportType']>('quarterly');
  const [periodStr, setPeriodStr] = useState(`${new Date().getFullYear()}-Q1`);
  const [execSummary, setExecSummary] = useState('');
  const [confidentialityLabel, setConfidentialityLabel] = useState<string>('INTERNAL USE ONLY');
  const [modalError, setModalError] = useState<string | null>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  const canPublish = accessControl.canPublishReport();

  useEffect(() => {
    if (!initialTemplatePreset || !activeProject) return;
    setRepTitle(`${initialTemplatePreset.name} — ${activeProject.name}`);
    setRepType(initialTemplatePreset.reportType);
    setPeriodStr(initialTemplatePreset.defaultPeriod);
    setConfidentialityLabel(initialTemplatePreset.confidentialityLabel);
    setExecSummary(initialTemplatePreset.summaryTemplate);
    setIsGenerating(true);
    onTemplatePresetConsumed?.();
  }, [initialTemplatePreset, activeProject, onTemplatePresetConsumed]);

  const loadReports = useCallback(async () => {
    if (!activeProject?.id) {
      setReports([]);
      setActiveReport(null);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const res = await mealApiClient.getMealReports(activeProject.id);
      if (!res.success) {
        setError(res.error || 'Failed to retrieve MEAL reports from Supabase.');
      } else {
        const list = (res.data || []).filter(
          r => (r.reportType as string) !== 'template' && !r.id.startsWith('rtpl_')
        );
        setReports(list);
        setActiveReport(prev => (prev && list.find(r => r.id === prev.id)) || list[0] || null);
      }
    } catch (e: any) {
      setError(e?.message || 'Error querying MEAL reports from Supabase.');
    } finally {
      setIsLoading(false);
    }
  }, [activeProject?.id]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const handleGenerateReport = async () => {
    if (!activeProject || !repTitle.trim()) {
      setModalError('Report title is required.');
      return;
    }
    setModalError(null);
    setIsSaving(true);

    // Freeze current indicator performance snapshots
    const snapshots = projectIndicators.map(ind => {
      const points = allDataPoints
        .filter(dp => dp.indicatorId === ind.id)
        .sort((a, b) => new Date(b.collectionDate).getTime() - new Date(a.collectionDate).getTime());
      const m = calculateIndicatorMetrics(ind, points[0]);

      return {
        indicatorId: ind.id,
        indicatorName: ind.name,
        targetValue: ind.targetValue,
        actualValue: points[0]?.actualValue !== undefined ? points[0].actualValue : 'N/A',
        achievementPct: m.achievementPercentage || 0,
        status: m.status
      };
    });

    const currentUser = accessControl.getCurrentUser();
    const newReport: MealReport = {
      id: `rep_${Date.now()}`,
      projectId: activeProject.id,
      title: repTitle.trim(),
      reportType: repType,
      reportingPeriod: periodStr.trim(),
      executiveSummary: execSummary.trim() || `Official ${repType} Monitoring, Evaluation, Accountability and Learning (MEAL) report for ${activeProject.name}.`,
      indicatorSnapshots: snapshots,
      findings: 'Compiled from verified project indicator tracking data in Supabase.',
      status: 'approved',
      approvedBy: currentUser.name || 'MEAL Lead',
      createdAt: new Date().toISOString(),
      confidentialityLabel
    };

    try {
      const res = await mealApiClient.saveMealReport(newReport);
      if (!res.success) {
        setModalError(res.error || 'Failed to save report snapshot to Supabase.');
        return;
      }

      await recordDocumentVersion({
        organisationId: activeProject.organisationId,
        projectId: activeProject.id,
        entityType: 'meal_report',
        entityId: newReport.id,
        changeSummary: `Generated report snapshot "${newReport.title}" (${newReport.reportingPeriod})`,
        snapshotData: newReport
      });

      await mealApiClient.logAudit({
        organisationId: activeProject.organisationId,
        projectId: activeProject.id,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        action: 'CREATE',
        entityType: 'meal_report',
        entityId: newReport.id,
        details: `Generated frozen MEAL report snapshot "${newReport.title}" (${newReport.reportingPeriod})`
      });

      await loadReports();
      setActiveReport(newReport);
      setIsGenerating(false);
      setRepTitle('');
      setExecSummary('');
    } catch (e: any) {
      setModalError(e?.message || 'Unexpected error saving report snapshot.');
    } finally {
      setIsSaving(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadCsv = () => {
    if (!activeReport) return;
    const rows = activeReport.indicatorSnapshots.map(s => ({
      'Indicator Name': s.indicatorName,
      'Target Value': s.targetValue,
      'Actual Value': s.actualValue,
      'Achievement %': `${s.achievementPct}%`,
      Status: s.status
    }));
    exportRowsToSpreadsheet(`${activeReport.title.replace(/\s+/g, '_')}_Report`, rows, 'csv');
  };

  if (!activeProject) {
    return (
      <div className="p-8 text-center bg-white rounded-lg border border-neutral-200">
        <p className="text-neutral-600">Please select an active project to generate MEAL reports.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center justify-between print:hidden">
          <div>
            <span className="font-bold">Database Error: </span>
            <span>{error}</span>
          </div>
          <button onClick={loadReports} className="underline font-semibold hover:text-red-900">
            Retry
          </button>
        </div>
      )}

      {/* Header */}
      <div className="bg-white p-5 rounded-lg border border-neutral-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4 print:hidden">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 bg-amber-50 text-amber-700 rounded-md">
              <DocumentReportIcon className="w-6 h-6" />
            </span>
            <div>
              <h2 className="text-xl font-bold text-neutral-800">MEAL Report Generation & Document Snapshots</h2>
              <p className="text-xs text-neutral-500">
                Official donor reports, quarterly progress reviews, frozen indicator snapshots, and print/PDF output.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {activeReport && (
            <>
              <Button size="sm" variant="secondary" onClick={() => setIsHistoryOpen(true)}>
                Version History
              </Button>
              <Button size="sm" variant="secondary" onClick={handleDownloadCsv} leftIcon={<DownloadIcon className="w-4 h-4" />}>
                Export CSV Data
              </Button>
              <Button size="sm" variant="secondary" onClick={handlePrint}>
                Print / Save PDF
              </Button>
            </>
          )}
          {onOpenPdfStudio && (
            <Button size="sm" variant="secondary" onClick={onOpenPdfStudio} leftIcon={<DocumentReportIcon className="w-4 h-4" />}>
              PDF Export Studio
            </Button>
          )}
          {canPublish && (
            <Button size="sm" onClick={() => { setModalError(null); setIsGenerating(true); }} leftIcon={<PlusIcon />}>
              Generate New Report Snapshot
            </Button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="p-10 text-center bg-white rounded-lg border border-neutral-200 text-xs text-neutral-500">
          <div className="animate-spin rounded-full h-7 w-7 border-b-2 border-primary mx-auto mb-2"></div>
          Loading archived MEAL reports from Supabase...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          {/* Reports Archive sidebar */}
          <div className="space-y-2 print:hidden">
            <h3 className="text-xs font-bold text-neutral-500 uppercase tracking-wider mb-2">
              Archived Reports ({reports.length})
            </h3>
            {reports.map(rep => {
              const isSelected = activeReport?.id === rep.id;
              return (
                <div
                  key={rep.id}
                  onClick={() => setActiveReport(rep)}
                  className={`p-3 rounded-lg border cursor-pointer transition text-xs ${
                    isSelected ? 'bg-amber-50 border-amber-300 font-bold' : 'bg-white border-neutral-200 hover:border-neutral-300'
                  }`}
                >
                  <div className="text-[10px] text-neutral-400 uppercase tracking-wider">{rep.reportType}</div>
                  <div className="text-neutral-800 truncate">{rep.title}</div>
                  <div className="text-[10px] text-neutral-500 font-mono mt-1">{rep.reportingPeriod}</div>
                </div>
              );
            })}
          </div>

          {/* Formatted Report Printable Dossier */}
          <div className="lg:col-span-3">
            {activeReport ? (
              <div className="bg-white p-8 rounded-xl border border-neutral-200 shadow-md space-y-6 print:shadow-none print:border-none print:p-0">
                {/* Document Header */}
                <div className="border-b-2 border-primary pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className="text-xs uppercase font-extrabold tracking-widest text-primary">
                      Monitoring, Evaluation, Accountability & Learning (MEAL)
                    </span>
                    <h1 className="text-2xl font-black text-neutral-900 mt-1">{activeReport.title}</h1>
                    <p className="text-xs text-neutral-500 font-medium">Project: {activeProject.name}</p>
                  </div>
                  <div className="text-right text-xs text-neutral-500">
                    <div>
                      <span className="inline-block px-2 py-0.5 mb-1 border border-neutral-300 bg-neutral-100 text-neutral-700 font-semibold text-[10px] uppercase tracking-wider">
                        {activeReport.confidentialityLabel || 'INTERNAL USE ONLY'}
                      </span>
                    </div>
                    <div><strong>Period:</strong> {activeReport.reportingPeriod}</div>
                    <div><strong>Status:</strong> <span className="uppercase text-emerald-700 font-bold">{activeReport.status}</span></div>
                    <div><strong>Approved By:</strong> {activeReport.approvedBy || 'Verified'}</div>
                  </div>
                </div>

                {/* Executive Summary */}
                <div className="bg-neutral-50 p-4 rounded-lg border border-neutral-200 text-xs leading-relaxed">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 mb-1.5">
                    1. Executive Performance Summary
                  </h3>
                  <p className="text-neutral-800">{activeReport.executiveSummary}</p>
                </div>

                {/* Frozen Indicator Tracking Table */}
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 mb-2">
                    2. Frozen Indicator Tracking Table (ITT) Snapshot
                  </h3>
                  <div className="overflow-x-auto border border-neutral-200 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-neutral-100 text-neutral-700 font-bold border-b">
                        <tr>
                          <th className="p-2.5">Indicator</th>
                          <th className="p-2.5">Target</th>
                          <th className="p-2.5">Actual Recorded</th>
                          <th className="p-2.5">Target Achieved</th>
                          <th className="p-2.5">Official Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100 font-medium">
                        {activeReport.indicatorSnapshots.map(snap => {
                          const statusColors: Record<string, string> = {
                            'On Track': 'bg-emerald-100 text-emerald-800',
                            'At Risk': 'bg-amber-100 text-amber-800',
                            'Off Track': 'bg-rose-100 text-rose-800',
                            'No Data': 'bg-neutral-100 text-neutral-600',
                            'N/A': 'bg-neutral-100 text-neutral-600'
                          };
                          return (
                            <tr key={snap.indicatorId} className="hover:bg-neutral-50">
                              <td className="p-2.5 text-neutral-900 font-semibold">{snap.indicatorName}</td>
                              <td className="p-2.5 font-mono">{String(snap.targetValue)}</td>
                              <td className="p-2.5 font-mono font-bold text-neutral-900">{String(snap.actualValue)}</td>
                              <td className="p-2.5 font-mono font-bold text-primary">{snap.achievementPct}%</td>
                              <td className="p-2.5">
                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${statusColors[snap.status] || 'bg-neutral-100'}`}>
                                  {snap.status}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Qualitative Observations & Findings */}
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700">
                    3. Key Enablers, Contextual Bottlenecks & Recommendations
                  </h3>
                  <p className="text-xs text-neutral-700 leading-relaxed bg-neutral-50 p-4 rounded-lg border border-neutral-200">
                    {activeReport.findings}
                  </p>
                </div>

                {/* Document Sign-off stamp */}
                <div className="pt-6 border-t border-neutral-200 flex justify-between items-end text-xs text-neutral-500">
                  <div>
                    <div className="font-mono text-[10px] text-neutral-400">SUPABASE VERIFIED MEAL SNAPSHOT</div>
                    <div>Report ID: {activeReport.id}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-neutral-800 mb-1">Approved for Institutional & Donor Distribution</div>
                    <div className="text-[11px] text-neutral-400">{new Date(activeReport.createdAt).toLocaleDateString()}</div>
                  </div>
                </div>
              </div>
            ) : (
              <Card className="text-center py-12">
                <p className="text-sm text-neutral-500">No archived reports yet. Generate a report snapshot to save it to Supabase.</p>
              </Card>
            )}
          </div>
        </div>
      )}

      {/* Generate Report Modal */}
      {isGenerating && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-neutral-800">Generate Official MEAL Report Snapshot</h3>
            {modalError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-md">
                {modalError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Report Title *</label>
              <input
                type="text"
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary"
                value={repTitle}
                onChange={(e) => setRepTitle(e.target.value)}
                placeholder="e.g., Semi-Annual Performance Progress Report"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Report Type</label>
                <select className="w-full px-3 py-2 border border-neutral-300 rounded text-xs bg-white" value={repType} onChange={(e) => setRepType(e.target.value as any)}>
                  <option value="quarterly">Quarterly Report</option>
                  <option value="annual">Annual Report</option>
                  <option value="monthly">Monthly Progress Report</option>
                  <option value="donor">Donor Compliance Report</option>
                  <option value="custom">Custom Evaluation Report</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Reporting Period</label>
                <input
                  type="text"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
                  value={periodStr}
                  onChange={(e) => setPeriodStr(e.target.value)}
                  placeholder="e.g., Q2 2026 (Apr - Jun)"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Confidentiality Classification</label>
              <select
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs bg-white"
                value={confidentialityLabel}
                onChange={(e) => setConfidentialityLabel(e.target.value)}
              >
                <option value="INTERNAL USE ONLY">INTERNAL USE ONLY</option>
                <option value="CONFIDENTIAL — DONOR & PARTNER">CONFIDENTIAL — DONOR & PARTNER</option>
                <option value="PUBLIC / EXTERNAL BRIEF">PUBLIC / EXTERNAL BRIEF</option>
                <option value="RESTRICTED — SAFEGUARDING">RESTRICTED — SAFEGUARDING</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Executive Summary Narrative</label>
              <textarea
                rows={3}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs focus:ring-2 focus:ring-primary"
                value={execSummary}
                onChange={(e) => setExecSummary(e.target.value)}
                placeholder="High-level narrative of key achievements, target overages/shortfalls, and operational context..."
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t">
              <Button size="sm" variant="secondary" onClick={() => setIsGenerating(false)} disabled={isSaving}>Cancel</Button>
              <Button size="sm" onClick={handleGenerateReport} disabled={isSaving}>
                {isSaving ? 'Saving to Supabase...' : 'Freeze Snapshot & Save'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {activeReport && (
        <DocumentVersionHistoryDrawer
          isOpen={isHistoryOpen}
          onClose={() => setIsHistoryOpen(false)}
          entityType="meal_report"
          entityId={activeReport.id}
          entityTitle={activeReport.title}
          currentLiveSnapshot={activeReport}
          canRestore={canPublish}
          onRestoreSnapshot={async (snap) => {
            const restored: MealReport = {
              ...snap,
              id: activeReport.id,
              projectId: activeProject.id
            } as MealReport;
            const res = await mealApiClient.saveMealReport(restored);
            if (res.success) {
              await loadReports();
              setActiveReport(restored);
            }
            return res.success;
          }}
        />
      )}
    </div>
  );
};

export default ReportGeneratorView;
