import React, { useState, useEffect } from 'react';
import {
  Organisation,
  Project,
  PdfExportConfig,
  PdfExportOptionType
} from '../../types';
import {
  generateProfessionalPdf,
  GeneratedPdfResult,
  PDF_EXPORT_LABELS
} from '../../services/pdfGeneratorService';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { DocumentReportIcon, DownloadIcon } from '../../constants';

interface PdfExportStudioViewProps {
  organisation: Organisation | null;
  projects: Project[];
  activeProject: Project | null;
}

const SECTION_CHOICES: Array<{
  id: NonNullable<PdfExportConfig['selectedSections']>[number];
  label: string;
}> = [
  { id: 'overview', label: 'Project Overview' },
  { id: 'objectives', label: 'Project Objectives' },
  { id: 'toc', label: 'Theory of Change' },
  { id: 'logframe', label: 'Logical Framework' },
  { id: 'results_chain', label: 'Results Chain' },
  { id: 'programme_flow', label: 'Programme Flow Map' },
  { id: 'indicators_pirs', label: 'Indicators & PIRS' },
  { id: 'baselines_targets', label: 'Baselines & Targets' },
  { id: 'forms_submissions', label: 'Forms & Submissions' },
  { id: 'dqa', label: 'Data Quality Assessment' },
  { id: 'evaluations', label: 'Evaluations' },
  { id: 'risks', label: 'Risk Register' },
  { id: 'stories_lessons', label: 'Stories & Lessons Learned' },
  { id: 'reports', label: 'Archived MEAL Reports' },
  { id: 'activities', label: 'MEAL Activity Tracker' }
];

export const PdfExportStudioView: React.FC<PdfExportStudioViewProps> = ({
  organisation,
  projects,
  activeProject
}) => {
  const [exportType, setExportType] = useState<PdfExportOptionType>(
    activeProject ? 'complete_project_dossier' : 'organisation_meal_overview'
  );
  const [projectId, setProjectId] = useState<string>(activeProject?.id || projects[0]?.id || '');
  const [selectedSections, setSelectedSections] = useState<
    NonNullable<PdfExportConfig['selectedSections']>
  >(['overview', 'objectives', 'logframe', 'indicators_pirs', 'baselines_targets', 'evaluations']);
  const [orientation, setOrientation] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [confidentialityLabel, setConfidentialityLabel] = useState<
    PdfExportConfig['confidentialityLabel']
  >('INTERNAL USE ONLY');
  const [includeCharts, setIncludeCharts] = useState(true);
  const [includeFlowDiagram, setIncludeFlowDiagram] = useState(true);

  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<GeneratedPdfResult | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (activeProject?.id) {
      setProjectId(activeProject.id);
    } else if (!projectId && projects.length > 0) {
      setProjectId(projects[0].id);
    }
  }, [activeProject?.id, projects, projectId]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const toggleSection = (sec: NonNullable<PdfExportConfig['selectedSections']>[number]) => {
    setSelectedSections(prev =>
      prev.includes(sec) ? prev.filter(s => s !== sec) : [...prev, sec]
    );
  };

  const handleGenerate = async (autoDownload = false) => {
    if (!organisation?.id) {
      setError('Organisation context missing. Ensure you are signed in.');
      return;
    }
    if (exportType !== 'organisation_meal_overview' && !projectId) {
      setError('Please select a project for this document export.');
      return;
    }
    if (exportType === 'selected_project_documents' && selectedSections.length === 0) {
      setError('Select at least one project section to include.');
      return;
    }

    setError(null);
    setIsGenerating(true);
    try {
      const result = await generateProfessionalPdf({
        exportType,
        organisationId: organisation.id,
        projectId: exportType === 'organisation_meal_overview' ? undefined : projectId,
        selectedSections,
        orientation,
        confidentialityLabel,
        includeCharts,
        includeFlowDiagram
      });

      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
      const nextUrl = URL.createObjectURL(result.blob);
      setPreviewResult(result);
      setPreviewUrl(nextUrl);

      if (autoDownload) {
        const a = document.createElement('a');
        a.href = nextUrl;
        a.download = result.filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
    } catch (e: any) {
      setError(e?.message || 'Failed to generate live PDF document.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadCurrent = () => {
    if (!previewResult || !previewUrl) return;
    const a = document.createElement('a');
    a.href = previewUrl;
    a.download = previewResult.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="p-4 sm:p-6 space-y-5">
      {/* Header */}
      <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <DocumentReportIcon className="w-5 h-5 text-indigo-700" />
            <h1 className="text-lg font-bold text-neutral-900">Professional PDF Export Studio</h1>
          </div>
          <p className="text-xs text-neutral-500 mt-0.5">
            Live vector PDF generation directly from Supabase records with multi-page tables, charts, flow diagrams, and preview before download.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => handleGenerate(false)}
            disabled={isGenerating}
          >
            {isGenerating ? 'Compiling Live PDF...' : 'Generate Preview'}
          </Button>
          <Button
            size="sm"
            onClick={() => (previewResult ? handleDownloadCurrent() : handleGenerate(true))}
            disabled={isGenerating}
            leftIcon={<DownloadIcon className="w-4 h-4" />}
          >
            {previewResult ? 'Download PDF' : 'Generate & Download PDF'}
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Configuration Panel */}
        <div className="lg:col-span-4 space-y-4">
          <Card className="p-4 space-y-4">
            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1">
                1. Document Export Type
              </label>
              <select
                value={exportType}
                onChange={(e) => setExportType(e.target.value as PdfExportOptionType)}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs bg-white font-medium"
              >
                {(Object.keys(PDF_EXPORT_LABELS) as PdfExportOptionType[]).map(key => (
                  <option key={key} value={key}>
                    {PDF_EXPORT_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>

            {exportType !== 'organisation_meal_overview' && (
              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1">
                  2. Source Project
                </label>
                <select
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-xs bg-white"
                >
                  {projects.length === 0 && <option value="">No projects available</option>}
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {exportType === 'selected_project_documents' && (
              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1.5">
                  Select Dossier Components ({selectedSections.length} selected)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5 max-h-56 overflow-y-auto p-2 border border-neutral-200 rounded bg-neutral-50">
                  {SECTION_CHOICES.map(sec => (
                    <label key={sec.id} className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedSections.includes(sec.id)}
                        onChange={() => toggleSection(sec.id)}
                        className="rounded text-primary"
                      />
                      <span>{sec.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1">Page Layout</label>
                <select
                  value={orientation}
                  onChange={(e) => setOrientation(e.target.value as any)}
                  className="w-full px-2.5 py-2 border border-neutral-300 rounded text-xs bg-white"
                >
                  <option value="auto">Auto (Recommended)</option>
                  <option value="portrait">Portrait (A4)</option>
                  <option value="landscape">Landscape (A4 Wide)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1">Confidentiality</label>
                <select
                  value={confidentialityLabel}
                  onChange={(e) => setConfidentialityLabel(e.target.value as any)}
                  className="w-full px-2.5 py-2 border border-neutral-300 rounded text-xs bg-white"
                >
                  <option value="INTERNAL USE ONLY">INTERNAL USE ONLY</option>
                  <option value="CONFIDENTIAL — DONOR & PARTNER">CONFIDENTIAL — DONOR &amp; PARTNER</option>
                  <option value="PUBLIC / EXTERNAL BRIEF">PUBLIC / EXTERNAL BRIEF</option>
                  <option value="RESTRICTED — SAFEGUARDING">RESTRICTED — SAFEGUARDING</option>
                </select>
              </div>
            </div>

            {exportType !== 'organisation_meal_overview' && (
              <div className="space-y-2 pt-2 border-t border-neutral-100 text-xs text-neutral-700">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeCharts}
                    onChange={(e) => setIncludeCharts(e.target.checked)}
                    className="rounded text-primary"
                  />
                  <span>Include Indicator Achievement RAG Bar Chart</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeFlowDiagram}
                    onChange={(e) => setIncludeFlowDiagram(e.target.checked)}
                    className="rounded text-primary"
                  />
                  <span>Include Programme Flow Architecture Diagram</span>
                </label>
              </div>
            )}

            <div className="pt-2 border-t border-neutral-100 text-[11px] text-neutral-500 space-y-1">
              <div>Organisation: <strong className="text-neutral-800">{organisation?.name || '—'}</strong></div>
              <div>Org Logo: <strong className="text-neutral-800">{organisation?.logoUrl ? 'Configured (auto-embedded)' : 'Not uploaded'}</strong></div>
            </div>
          </Card>
        </div>

        {/* Live PDF Preview Pane */}
        <div className="lg:col-span-8">
          <div className="bg-white border border-neutral-200 rounded-md overflow-hidden flex flex-col h-[720px]">
            <div className="px-4 py-2.5 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-semibold text-neutral-800">
                {previewResult ? previewResult.filename : 'PDF Document Preview'}
              </div>
              {previewResult && (
                <div className="flex items-center gap-3 text-neutral-500 font-mono text-[11px]">
                  <span>{previewResult.pageCount} pages</span>
                  <span className="uppercase">{previewResult.orientation}</span>
                  <span>{(previewResult.blob.size / 1024).toFixed(1)} KB</span>
                </div>
              )}
            </div>

            {previewUrl ? (
              <iframe
                src={previewUrl}
                title="Generated PDF Preview"
                className="w-full flex-1 border-0 bg-neutral-100"
              />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-neutral-500">
                <DocumentReportIcon className="w-12 h-12 text-neutral-300 mb-3" />
                <div className="text-sm font-semibold text-neutral-700">
                  Ready to Build Live MEAL PDF Document
                </div>
                <p className="text-xs text-neutral-500 max-w-md mt-1">
                  Choose any dossier or report type on the left and click &ldquo;Generate Preview&rdquo; to compile real Supabase records into a formatted multi-page PDF before downloading.
                </p>
                <div className="mt-4">
                  <Button size="sm" onClick={() => handleGenerate(false)} disabled={isGenerating}>
                    {isGenerating ? 'Generating...' : 'Generate Preview Now'}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default PdfExportStudioView;
