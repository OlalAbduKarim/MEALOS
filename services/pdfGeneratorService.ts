import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  Organisation,
  Project,
  ProjectObjective,
  TheoryOfChangeFramework,
  LogFrameFramework,
  ResultsChainFramework,
  Indicator,
  DataPoint,
  CollectionForm,
  FormQuestionIndicatorLink,
  FormSubmission,
  Evaluation,
  RiskItem,
  SuccessStory,
  LessonLearned,
  MealReport,
  MealActivity,
  DataQualityAssessmentRecord,
  PdfExportConfig,
  PdfExportOptionType,
  IndicatorStatus,
  WorkspaceOverviewMetrics
} from '../types';
import { mealApiClient } from './apiClient';
import { calculateIndicatorMetrics } from '../utils/mneUtils';
import { buildProgrammeFlowGraph } from '../utils/programmeFlowEngine';

export interface PdfGenerationBundle {
  organisation: Organisation | null;
  project?: Project | null;
  overviewMetrics?: WorkspaceOverviewMetrics;
  orgProjects?: Project[];
  objectives?: ProjectObjective[];
  theoryOfChange?: TheoryOfChangeFramework | null;
  logFrame?: LogFrameFramework | null;
  resultsChain?: ResultsChainFramework | null;
  indicators?: Indicator[];
  dataPoints?: DataPoint[];
  forms?: CollectionForm[];
  questionLinks?: FormQuestionIndicatorLink[];
  submissions?: FormSubmission[];
  dqaRecords?: DataQualityAssessmentRecord[];
  evaluations?: Evaluation[];
  risks?: RiskItem[];
  successStories?: SuccessStory[];
  lessonsLearned?: LessonLearned[];
  reports?: MealReport[];
  activities?: MealActivity[];
}

export interface GeneratedPdfResult {
  blob: Blob;
  filename: string;
  title: string;
  pageCount: number;
  orientation: 'portrait' | 'landscape';
  generatedAt: string;
}

export const PDF_EXPORT_LABELS: Record<PdfExportOptionType, string> = {
  complete_project_dossier: 'Complete Project Dossier',
  selected_project_documents: 'Selected Project Documents',
  theory_of_change: 'Theory of Change',
  logical_framework: 'Logical Framework (LogFrame)',
  results_chain: 'Results Chain',
  indicator_reference_sheets: 'Indicator Reference Sheets (PIRS)',
  evaluation_reports: 'Evaluation Reports',
  data_quality_reports: 'Data Quality Assessment (DQA) Reports',
  performance_reports: 'Indicator Performance & ITT Reports',
  organisation_meal_overview: 'Organisation MEAL Overview'
};

const BRAND_TEAL: [number, number, number] = [15, 118, 110];
const SLATE_DARK: [number, number, number] = [23, 37, 51];
const SLATE_MUTED: [number, number, number] = [100, 116, 139];
const BORDER_GRAY: [number, number, number] = [203, 213, 225];
const ROW_ALT: [number, number, number] = [248, 250, 252];

function resolveOrientation(config: PdfExportConfig): 'portrait' | 'landscape' {
  if (config.orientation === 'portrait' || config.orientation === 'landscape') {
    return config.orientation;
  }
  switch (config.exportType) {
    case 'logical_framework':
    case 'results_chain':
    case 'performance_reports':
    case 'organisation_meal_overview':
      return 'landscape';
    default:
      return 'portrait';
  }
}

async function fetchImageAsDataUrl(url?: string): Promise<{ dataUrl: string; format: 'PNG' | 'JPEG' } | null> {
  if (!url) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(url, { signal: controller.signal, mode: 'cors' });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    const format: 'PNG' | 'JPEG' = blob.type.includes('png') ? 'PNG' : 'JPEG';
    return await new Promise(resolve => {
      const reader = new FileReader();
      reader.onloadend = () => resolve({ dataUrl: String(reader.result || ''), format });
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function safeText(val: any): string {
  if (val === null || val === undefined || val === '') return '—';
  return String(val).replace(/\r\n/g, '\n').trim() || '—';
}

function getLatestPointsByIndicator(dataPoints: DataPoint[]): Map<string, DataPoint[]> {
  const map = new Map<string, DataPoint[]>();
  for (const dp of dataPoints) {
    const arr = map.get(dp.indicatorId) || [];
    arr.push(dp);
    map.set(dp.indicatorId, arr);
  }
  for (const [k, arr] of map.entries()) {
    arr.sort((a, b) => new Date(b.collectionDate).getTime() - new Date(a.collectionDate).getTime());
    map.set(k, arr);
  }
  return map;
}

class PdfDocumentHelper {
  doc: jsPDF;
  pageWidth: number;
  pageHeight: number;
  marginX = 14;
  topMargin = 28;
  bottomMargin = 18;
  y = 28;
  config: PdfExportConfig;
  orgName: string;
  projectName: string;
  docTitle: string;
  generatedDateStr: string;
  logo: { dataUrl: string; format: 'PNG' | 'JPEG' } | null;

  constructor(params: {
    orientation: 'portrait' | 'landscape';
    config: PdfExportConfig;
    orgName: string;
    projectName: string;
    docTitle: string;
    generatedDateStr: string;
    logo: { dataUrl: string; format: 'PNG' | 'JPEG' } | null;
  }) {
    this.doc = new jsPDF({
      orientation: params.orientation,
      unit: 'mm',
      format: 'a4'
    });
    this.pageWidth = this.doc.internal.pageSize.getWidth();
    this.pageHeight = this.doc.internal.pageSize.getHeight();
    this.config = params.config;
    this.orgName = params.orgName;
    this.projectName = params.projectName;
    this.docTitle = params.docTitle;
    this.generatedDateStr = params.generatedDateStr;
    this.logo = params.logo;
    this.y = this.topMargin;
  }

  ensureSpace(requiredHeight: number) {
    if (this.y + requiredHeight > this.pageHeight - this.bottomMargin) {
      this.doc.addPage();
      this.y = this.topMargin;
    }
  }

  addSectionHeading(numberLabel: string, title: string) {
    this.ensureSpace(16);
    this.doc.setFillColor(...ROW_ALT);
    this.doc.setDrawColor(...BORDER_GRAY);
    this.doc.rect(this.marginX, this.y, this.pageWidth - this.marginX * 2, 8.5, 'FD');
    this.doc.setFillColor(...BRAND_TEAL);
    this.doc.rect(this.marginX, this.y, 2.2, 8.5, 'F');

    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(10.5);
    this.doc.setTextColor(...SLATE_DARK);
    this.doc.text(`${numberLabel ? `${numberLabel}. ` : ''}${title}`, this.marginX + 5, this.y + 5.7);
    this.y += 12;
  }

  addParagraph(label: string | null, text: string) {
    const clean = safeText(text);
    const maxW = this.pageWidth - this.marginX * 2;
    this.doc.setFont('helvetica', 'normal');
    this.doc.setFontSize(9);

    if (label) {
      this.ensureSpace(12);
      this.doc.setFont('helvetica', 'bold');
      this.doc.setTextColor(...SLATE_DARK);
      this.doc.text(label, this.marginX, this.y);
      this.y += 4.5;
    }

    this.doc.setFont('helvetica', 'normal');
    this.doc.setTextColor(45, 55, 72);
    const lines: string[] = this.doc.splitTextToSize(clean, maxW);
    for (const line of lines) {
      this.ensureSpace(5);
      this.doc.text(line, this.marginX, this.y);
      this.y += 4.3;
    }
    this.y += 2;
  }

  addTable(head: string[][], body: (string | number)[][], colStyles?: Record<number, any>) {
    if (body.length === 0) {
      this.addParagraph(null, 'No records recorded in Supabase for this section.');
      return;
    }
    this.ensureSpace(22);
    autoTable(this.doc, {
      startY: this.y,
      head,
      body: body.map(row => row.map(c => safeText(c))),
      theme: 'grid',
      margin: {
        top: this.topMargin,
        bottom: this.bottomMargin + 2,
        left: this.marginX,
        right: this.marginX
      },
      styles: {
        font: 'helvetica',
        fontSize: 8,
        cellPadding: 2.3,
        overflow: 'linebreak',
        textColor: [30, 41, 59],
        lineColor: BORDER_GRAY,
        lineWidth: 0.2
      },
      headStyles: {
        fillColor: BRAND_TEAL,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8
      },
      alternateRowStyles: {
        fillColor: ROW_ALT
      },
      columnStyles: colStyles,
      showHead: 'everyPage'
    });
    const finalY = (this.doc as any).lastAutoTable?.finalY || this.y + 15;
    this.y = finalY + 6;
  }

  drawRagBarChart(indicators: Indicator[], dataPoints: DataPoint[]) {
    if (indicators.length === 0) return;
    const pointsMap = getLatestPointsByIndicator(dataPoints);
    const items = indicators.slice(0, 12).map(ind => {
      const pts = pointsMap.get(ind.id) || [];
      const m = calculateIndicatorMetrics(ind, pts[0]);
      return {
        label: ind.name.length > 42 ? `${ind.name.slice(0, 40)}...` : ind.name,
        pct: Math.min(130, Math.max(0, Math.round(m.achievementPercentage || 0))),
        status: m.status
      };
    });

    const rowHeight = 7.5;
    const needed = 18 + items.length * rowHeight + 8;
    this.ensureSpace(needed);

    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(9);
    this.doc.setTextColor(...SLATE_DARK);
    this.doc.text('Indicator Target Achievement Snapshot (%)', this.marginX, this.y);
    this.y += 5;

    const labelWidth = Math.min(82, (this.pageWidth - this.marginX * 2) * 0.42);
    const barMaxW = this.pageWidth - this.marginX * 2 - labelWidth - 22;

    for (const item of items) {
      this.doc.setFont('helvetica', 'normal');
      this.doc.setFontSize(7.5);
      this.doc.setTextColor(51, 65, 85);
      this.doc.text(item.label, this.marginX, this.y + 4);

      const barX = this.marginX + labelWidth + 3;
      this.doc.setFillColor(241, 245, 249);
      this.doc.rect(barX, this.y + 1, barMaxW, 4.2, 'F');

      const fillW = Math.min(barMaxW, (Math.min(100, item.pct) / 100) * barMaxW);
      if (item.status === IndicatorStatus.ON_TRACK) {
        this.doc.setFillColor(16, 185, 129);
      } else if (item.status === IndicatorStatus.AT_RISK) {
        this.doc.setFillColor(245, 158, 11);
      } else if (item.status === IndicatorStatus.OFF_TRACK) {
        this.doc.setFillColor(225, 29, 72);
      } else {
        this.doc.setFillColor(148, 163, 184);
      }
      if (fillW > 0) {
        this.doc.rect(barX, this.y + 1, fillW, 4.2, 'F');
      }

      this.doc.setFont('courier', 'bold');
      this.doc.setTextColor(...SLATE_DARK);
      this.doc.text(`${item.pct}%`, barX + barMaxW + 3, this.y + 4);

      this.y += rowHeight;
    }
    this.y += 4;
  }

  drawProgrammeFlowDiagram(bundle: PdfGenerationBundle) {
    if (!bundle.project) return;
    const graph = buildProgrammeFlowGraph({
      project: bundle.project,
      objectives: bundle.objectives || [],
      theoryOfChange: bundle.theoryOfChange || null,
      logFrame: bundle.logFrame || null,
      resultsChain: bundle.resultsChain || null,
      indicators: bundle.indicators || [],
      forms: bundle.forms || [],
      questionLinks: bundle.questionLinks || [],
      submissions: bundle.submissions || [],
      dataPoints: bundle.dataPoints || [],
      evaluations: bundle.evaluations || [],
      reports: bundle.reports || [],
      mealActivities: bundle.activities || []
    });

    const boxOrder: Array<{ id: string; label: string }> = [
      { id: 'project', label: 'Project' },
      { id: 'objectives', label: 'Objectives' },
      { id: 'impact', label: 'Impact' },
      { id: 'outcomes', label: 'Outcomes' },
      { id: 'outputs', label: 'Outputs' },
      { id: 'activities', label: 'Activities' },
      { id: 'indicators', label: 'Indicators' },
      { id: 'data_collection', label: 'Forms' },
      { id: 'results', label: 'Results' },
      { id: 'evaluations', label: 'Evals' },
      { id: 'reports', label: 'Reports' }
    ];

    this.ensureSpace(46);
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(9);
    this.doc.setTextColor(...SLATE_DARK);
    this.doc.text(
      `Programme Flow Architecture (${graph.summary.totalNodes} live components, ${graph.summary.totalEdges} relational links, ${graph.summary.totalGaps} gaps)`,
      this.marginX,
      this.y
    );
    this.y += 5;

    const usableW = this.pageWidth - this.marginX * 2;
    const colsPerRow = this.pageWidth > 230 ? 11 : 6;
    const gapX = 3;
    const boxW = (usableW - gapX * (colsPerRow - 1)) / colsPerRow;
    const boxH = 14;

    boxOrder.forEach((stage, idx) => {
      const row = Math.floor(idx / colsPerRow);
      const col = idx % colsPerRow;
      const x = this.marginX + col * (boxW + gapX);
      const y = this.y + row * (boxH + 5);
      const count = graph.nodes.filter(n => n.stage === stage.id).length;

      this.doc.setFillColor(count > 0 ? 240 : 248, count > 0 ? 253 : 250, count > 0 ? 250 : 252);
      this.doc.setDrawColor(...(count > 0 ? BRAND_TEAL : BORDER_GRAY));
      this.doc.roundedRect(x, y, boxW, boxH, 1.5, 1.5, 'FD');

      this.doc.setFont('helvetica', 'bold');
      this.doc.setFontSize(6.8);
      this.doc.setTextColor(...SLATE_DARK);
      this.doc.text(stage.label, x + boxW / 2, y + 5.2, { align: 'center' });

      this.doc.setFont('courier', 'bold');
      this.doc.setFontSize(9);
      this.doc.setTextColor(...BRAND_TEAL);
      this.doc.text(String(count), x + boxW / 2, y + 11.2, { align: 'center' });

      if (col < colsPerRow - 1 && idx < boxOrder.length - 1) {
        this.doc.setDrawColor(100, 116, 139);
        this.doc.line(x + boxW + 0.4, y + boxH / 2, x + boxW + gapX - 0.4, y + boxH / 2);
      }
    });

    const totalRows = Math.ceil(boxOrder.length / colsPerRow);
    this.y += totalRows * (boxH + 5) + 4;

    if (graph.gaps.length > 0) {
      this.addTable(
        [['Gap Category', 'Severity', 'Component & Finding']],
        graph.gaps.slice(0, 15).map(g => [
          g.category.replace(/_/g, ' '),
          g.severity.toUpperCase(),
          `${g.entityTitle}: ${g.message}`
        ])
      );
    }
  }

  stampHeadersAndFooters() {
    const totalPages = this.doc.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
      this.doc.setPage(i);

      // Top header band
      this.doc.setDrawColor(...BORDER_GRAY);
      this.doc.setFillColor(255, 255, 255);
      this.doc.line(this.marginX, 22, this.pageWidth - this.marginX, 22);

      let textStartX = this.marginX;
      if (this.logo?.dataUrl) {
        try {
          this.doc.addImage(this.logo.dataUrl, this.logo.format, this.marginX, 6.5, 11, 11);
          textStartX = this.marginX + 14;
        } catch {
          // ignore invalid image encoding
        }
      }

      this.doc.setFont('helvetica', 'bold');
      this.doc.setFontSize(9);
      this.doc.setTextColor(...SLATE_DARK);
      this.doc.text(this.orgName, textStartX, 11);

      this.doc.setFont('helvetica', 'normal');
      this.doc.setFontSize(7.5);
      this.doc.setTextColor(...SLATE_MUTED);
      const subHeader = this.projectName ? `${this.docTitle} — ${this.projectName}` : this.docTitle;
      this.doc.text(subHeader.slice(0, 95), textStartX, 16);

      // Confidentiality badge top right
      const confText = this.config.confidentialityLabel || 'INTERNAL USE ONLY';
      this.doc.setFont('helvetica', 'bold');
      this.doc.setFontSize(7);
      const badgeW = Math.min(72, this.doc.getTextWidth(confText) + 6);
      this.doc.setFillColor(241, 245, 249);
      this.doc.setDrawColor(...BORDER_GRAY);
      this.doc.rect(this.pageWidth - this.marginX - badgeW, 7.5, badgeW, 5.5, 'FD');
      this.doc.setTextColor(...SLATE_DARK);
      this.doc.text(confText, this.pageWidth - this.marginX - badgeW / 2, 11.2, { align: 'center' });

      this.doc.setFont('helvetica', 'normal');
      this.doc.setFontSize(7);
      this.doc.setTextColor(...SLATE_MUTED);
      this.doc.text(`Generated: ${this.generatedDateStr}`, this.pageWidth - this.marginX, 17, { align: 'right' });

      // Bottom footer
      const footerY = this.pageHeight - 10;
      this.doc.setDrawColor(...BORDER_GRAY);
      this.doc.line(this.marginX, footerY - 4, this.pageWidth - this.marginX, footerY - 4);
      this.doc.setFont('helvetica', 'normal');
      this.doc.setFontSize(7.5);
      this.doc.setTextColor(...SLATE_MUTED);
      this.doc.text(`${this.orgName} • Mealos Analytica (Analytica Technologies)`, this.marginX, footerY);
      this.doc.text(`Page ${i} of ${totalPages}`, this.pageWidth - this.marginX, footerY, { align: 'right' });
    }
  }
}

export async function fetchLivePdfBundle(config: PdfExportConfig): Promise<PdfGenerationBundle> {
  const orgRes = await mealApiClient.getOrganisations();
  const org = (orgRes.data || []).find(o => o.id === config.organisationId) || null;

  if (config.exportType === 'organisation_meal_overview') {
    const overviewRes = await mealApiClient.getOrganisationWorkspaceOverview(config.organisationId);
    const projects = overviewRes.data?.projects || [];
    const projectIds = projects.map(p => p.id);
    const [indsRes, actRes] = await Promise.all([
      mealApiClient.getIndicators(undefined, projectIds),
      mealApiClient.getMealActivities({ organisationId: config.organisationId })
    ]);
    return {
      organisation: org,
      overviewMetrics: overviewRes.data?.metrics,
      orgProjects: projects,
      indicators: indsRes.data || [],
      activities: actRes.data || []
    };
  }

  if (!config.projectId) {
    throw new Error('A target project must be selected to generate this PDF document.');
  }

  const pid = config.projectId;
  const [
    projRes,
    objRes,
    tocRes,
    lfRes,
    rcRes,
    indRes,
    dpRes,
    formRes,
    qLinkRes,
    subRes,
    dqaRes,
    evalRes,
    riskRes,
    storyRes,
    lessonRes,
    repRes,
    actRes
  ] = await Promise.all([
    mealApiClient.getProjects(config.organisationId),
    mealApiClient.getProjectObjectives(pid),
    mealApiClient.getTheoryOfChange(pid).catch(() => null),
    mealApiClient.getLogFrame(pid).catch(() => null),
    mealApiClient.getResultsChain(pid).catch(() => null),
    mealApiClient.getIndicators(pid),
    mealApiClient.getDataPointsPage({ projectId: pid, page: 1, pageSize: 1000 }),
    mealApiClient.getCollectionForms(pid),
    mealApiClient.getFormQuestionIndicatorLinks({ projectId: pid }),
    mealApiClient.getFormSubmissions(pid),
    mealApiClient.getDataQualityAssessments(pid),
    mealApiClient.getEvaluations(pid),
    mealApiClient.getRiskItems(pid),
    mealApiClient.getSuccessStories(pid),
    mealApiClient.getLessonsLearned(pid),
    mealApiClient.getMealReports(pid),
    mealApiClient.getMealActivities({ projectId: pid })
  ]);

  const project = (projRes.data || []).find(p => p.id === pid) || null;
  if (!project) {
    throw new Error('Requested project could not be retrieved from Supabase.');
  }

  return {
    organisation: org,
    project,
    objectives: objRes.data || [],
    theoryOfChange: tocRes,
    logFrame: lfRes,
    resultsChain: rcRes,
    indicators: indRes.data || [],
    dataPoints: dpRes.data?.items || [],
    forms: formRes.data || [],
    questionLinks: qLinkRes.data || [],
    submissions: subRes.data || [],
    dqaRecords: dqaRes.data || [],
    evaluations: evalRes.data || [],
    risks: riskRes.data || [],
    successStories: storyRes.data || [],
    lessonsLearned: lessonRes.data || [],
    reports: repRes.data || [],
    activities: actRes.data || []
  };
}

export async function generateProfessionalPdf(
  config: PdfExportConfig,
  preloadedBundle?: PdfGenerationBundle
): Promise<GeneratedPdfResult> {
  const bundle = preloadedBundle || (await fetchLivePdfBundle(config));
  const orientation = resolveOrientation(config);
  const generatedAt = new Date().toISOString();
  const generatedDateStr = new Date(generatedAt).toLocaleString();
  const orgName = bundle.organisation?.name || 'Organisation Workspace';
  const projectName = bundle.project?.name || '';
  const docTitle = PDF_EXPORT_LABELS[config.exportType] || 'MEAL Report';
  const logo = await fetchImageAsDataUrl(bundle.organisation?.logoUrl);

  const pdf = new PdfDocumentHelper({
    orientation,
    config,
    orgName,
    projectName,
    docTitle,
    generatedDateStr,
    logo
  });

  // Title Block on Page 1
  pdf.doc.setFont('helvetica', 'bold');
  pdf.doc.setFontSize(16);
  pdf.doc.setTextColor(...SLATE_DARK);
  pdf.doc.text(docTitle, pdf.marginX, pdf.y + 4);
  pdf.y += 10;

  if (bundle.project) {
    pdf.doc.setFont('helvetica', 'bold');
    pdf.doc.setFontSize(11);
    pdf.doc.setTextColor(...BRAND_TEAL);
    pdf.doc.text(bundle.project.name, pdf.marginX, pdf.y);
    pdf.y += 5;
    pdf.addParagraph(null, bundle.project.description || '');
    pdf.addTable(
      [['Project Status', 'Timeline', 'Sector / Location', 'Budget', 'Manager']],
      [[
        bundle.project.status || 'Active',
        `${bundle.project.startDate} to ${bundle.project.endDate}`,
        `${bundle.project.sector || '—'} / ${bundle.project.location || '—'}`,
        bundle.project.budget ? `${bundle.project.currency || 'USD'} ${bundle.project.budget.toLocaleString()}` : '—',
        bundle.project.managerName || '—'
      ]]
    );
  }

  const wantsSection = (key: NonNullable<PdfExportConfig['selectedSections']>[number]): boolean => {
    if (config.exportType === 'complete_project_dossier') return true;
    if (config.exportType === 'selected_project_documents') {
      return Boolean(config.selectedSections?.includes(key));
    }
    return false;
  };

  let secNum = 1;
  const nextSec = () => String(secNum++);

  // ORGANISATION OVERVIEW
  if (config.exportType === 'organisation_meal_overview') {
    pdf.addSectionHeading(nextSec(), 'Organisation Portfolio Summary');
    const m = bundle.overviewMetrics;
    if (m) {
      pdf.addTable(
        [['Active Projects', 'Total Indicators', 'Forms', 'Submissions', 'Evaluations', 'Reports', 'Pending Approvals', 'Overdue Activities']],
        [[m.activeProjects, m.totalIndicators, m.totalForms, m.totalSubmissions, m.totalEvaluations, m.totalReports, m.pendingApprovals, m.overdueActivities]]
      );
    }
    pdf.addSectionHeading(nextSec(), 'Projects Directory');
    pdf.addTable(
      [['Code', 'Project Name', 'Sector', 'Status', 'Timeline', 'Indicators']],
      (bundle.orgProjects || []).map(p => [
        p.code || '—',
        p.name,
        p.sector || '—',
        p.status || 'Active',
        `${p.startDate} – ${p.endDate}`,
        (bundle.indicators || []).filter(i => i.projectId === p.id).length
      ])
    );
    if ((bundle.activities || []).length > 0) {
      pdf.addSectionHeading(nextSec(), 'Tracked MEAL Activities');
      pdf.addTable(
        [['Title', 'Type', 'Assignee', 'Due Date', 'Priority', 'Status']],
        (bundle.activities || []).map(a => [a.title, a.activityType, a.assignedToName, a.dueDate, a.priority, a.status])
      );
    }
  }

  // THEORY OF CHANGE
  if (config.exportType === 'theory_of_change' || wantsSection('toc')) {
    pdf.addSectionHeading(nextSec(), 'Theory of Change');
    const toc = bundle.theoryOfChange;
    if (toc) {
      pdf.addTable(
        [['Domain', 'Narrative / Pathway Statements']],
        [
          ['Inputs & Resources', toc.inputs],
          ['Core Activities', toc.activities],
          ['Direct Outputs', toc.outputs],
          ['Medium-Term Outcomes', toc.outcomes],
          ['Long-Term Impact', toc.impact],
          ['Critical Assumptions', toc.assumptions || '—']
        ],
        { 0: { cellWidth: 42, fontStyle: 'bold' } }
      );
    } else {
      pdf.addParagraph(null, 'No Theory of Change record saved yet in Supabase for this project.');
    }
  }

  // LOGICAL FRAMEWORK
  if (config.exportType === 'logical_framework' || wantsSection('logframe')) {
    pdf.addSectionHeading(nextSec(), 'Logical Framework (LogFrame Matrix)');
    const lf = bundle.logFrame;
    if (lf) {
      pdf.addTable(
        [['Hierarchy Level', 'Narrative Summary', 'Objectively Verifiable Indicators', 'Means of Verification (MoV)', 'Critical Assumptions']],
        [
          ['Goal / Impact', lf.goal, lf.goalIndicators, lf.goalMov, lf.goalAssumptions],
          ['Outcomes', lf.outcomes, lf.outcomeIndicators, lf.outcomeMov, lf.outcomeAssumptions],
          ['Outputs', lf.outputs, lf.outputIndicators, lf.outputMov, lf.outputAssumptions],
          ['Activities', lf.activities, lf.activityIndicators || '—', lf.activityMov || '—', lf.activityAssumptions || '—']
        ],
        { 0: { cellWidth: 28, fontStyle: 'bold' } }
      );
    } else {
      pdf.addParagraph(null, 'No Logical Framework saved yet in Supabase for this project.');
    }
  }

  // RESULTS CHAIN
  if (config.exportType === 'results_chain' || wantsSection('results_chain')) {
    pdf.addSectionHeading(nextSec(), 'Results Chain');
    const rc = bundle.resultsChain;
    if (rc) {
      pdf.addTable(
        [['Inputs', 'Activities', 'Outputs', 'Short-Term Outcomes', 'Medium-Term Outcomes', 'Long-Term Impact']],
        [[rc.inputs, rc.activities, rc.outputs, rc.shortTermOutcomes, rc.mediumTermOutcomes, rc.longTermImpact]]
      );
    } else {
      pdf.addParagraph(null, 'No Results Chain saved yet in Supabase for this project.');
    }
  }

  // PROJECT OBJECTIVES
  if (wantsSection('objectives')) {
    pdf.addSectionHeading(nextSec(), 'Project Objectives & Responsibilities');
    pdf.addTable(
      [['Code', 'Level', 'Title', 'Responsible Officer', 'Description']],
      (bundle.objectives || []).map(o => [o.code || '—', o.level.toUpperCase(), o.title, o.responsibleUser || '—', o.description])
    );
  }

  // PROGRAMME FLOW DIAGRAM
  if (
    wantsSection('programme_flow') ||
    (config.includeFlowDiagram && config.exportType !== 'organisation_meal_overview')
  ) {
    pdf.addSectionHeading(nextSec(), 'Programme Flow Diagram & Link Integrity');
    pdf.drawProgrammeFlowDiagram(bundle);
  }

  // INDICATOR REFERENCE SHEETS (PIRS)
  if (config.exportType === 'indicator_reference_sheets' || wantsSection('indicators_pirs')) {
    pdf.addSectionHeading(nextSec(), 'Indicator Reference Sheets (PIRS)');
    const inds = bundle.indicators || [];
    pdf.addTable(
      [['Code', 'Indicator Name', 'Type', 'Baseline', 'Target', 'Unit', 'Collection Method', 'RAG Thresholds']],
      inds.map(ind => [
        ind.code || '—',
        ind.name,
        ind.dataType,
        ind.baselineValue ?? 0,
        ind.targetValue,
        ind.unitOfMeasure,
        ind.collectionMethod || '—',
        ind.statusThresholds
          ? `Red <${ind.statusThresholds.offTrackLessThan}% | Amber <${ind.statusThresholds.atRiskLessThan}%`
          : 'Default'
      ])
    );
  }

  // PERFORMANCE REPORTS & BASELINES / TARGETS
  if (
    config.exportType === 'performance_reports' ||
    wantsSection('baselines_targets') ||
    wantsSection('reports')
  ) {
    pdf.addSectionHeading(nextSec(), 'Indicator Performance & Baselines vs. Targets');
    const inds = bundle.indicators || [];
    const pts = bundle.dataPoints || [];
    if (config.includeCharts !== false && inds.length > 0) {
      pdf.drawRagBarChart(inds, pts);
    }
    const ptsMap = getLatestPointsByIndicator(pts);
    pdf.addTable(
      [['Indicator', 'Baseline', 'Target', 'Latest Actual', 'Date', 'Achievement %', 'RAG Status']],
      inds.map(ind => {
        const latest = (ptsMap.get(ind.id) || [])[0];
        const m = calculateIndicatorMetrics(ind, latest);
        return [
          ind.name,
          ind.baselineValue ?? 0,
          `${ind.targetValue} ${ind.unitOfMeasure}`,
          latest ? `${latest.actualValue} ${ind.unitOfMeasure}` : 'No Data',
          latest ? latest.collectionDate : '—',
          m.achievementPercentage !== undefined ? `${m.achievementPercentage}%` : '—',
          m.status
        ];
      })
    );

    if ((bundle.reports || []).length > 0 && (config.exportType === 'performance_reports' || wantsSection('reports'))) {
      pdf.addSectionHeading(nextSec(), 'Archived MEAL Report Snapshots');
      pdf.addTable(
        [['Title', 'Type', 'Period', 'Status', 'Confidentiality', 'Executive Summary']],
        (bundle.reports || []).map(r => [
          r.title,
          r.reportType.toUpperCase(),
          r.reportingPeriod,
          r.status.toUpperCase(),
          r.confidentialityLabel || 'INTERNAL USE ONLY',
          r.executiveSummary
        ])
      );
    }
  }

  // FORMS & SUBMISSIONS
  if (wantsSection('forms_submissions')) {
    pdf.addSectionHeading(nextSec(), 'Registered Data Collection Forms & Submissions');
    const subs = bundle.submissions || [];
    pdf.addTable(
      [['Form Title', 'Version', 'Status', 'Questions', 'Mapped Indicators', 'Total Submissions']],
      (bundle.forms || []).map(f => [
        f.title,
        `v${f.version}`,
        f.status,
        f.fields.length,
        f.fields.filter(fld => Boolean(fld.mappedIndicatorId)).length,
        subs.filter(s => s.formId === f.id).length
      ])
    );
  }

  // DATA QUALITY REPORTS
  if (config.exportType === 'data_quality_reports' || wantsSection('dqa')) {
    pdf.addSectionHeading(nextSec(), 'Data Quality Assessment (DQA) Report');
    const records = bundle.dqaRecords || [];
    pdf.addTable(
      [['Check Type', 'Severity', 'Status', 'Findings', 'Resolution Notes', 'Reviewed By']],
      records.map(d => [d.checkType, d.severity.toUpperCase(), d.status, d.findings, d.resolutionNotes || '—', d.reviewedBy || '—'])
    );
  }

  // EVALUATION REPORTS
  if (config.exportType === 'evaluation_reports' || wantsSection('evaluations')) {
    pdf.addSectionHeading(nextSec(), 'Evaluations & Findings');
    const evals = bundle.evaluations || [];
    pdf.addTable(
      [['Evaluation Title', 'Type', 'Status', 'Lead Evaluator', 'Timeline', 'OECD-DAC Criteria']],
      evals.map(ev => [
        ev.title,
        ev.type.toUpperCase(),
        ev.status,
        ev.leadEvaluator,
        `${ev.startDate} to ${ev.endDate}`,
        (ev.criteria || []).join(', ')
      ])
    );
    for (const ev of evals) {
      if (ev.keyFindings) {
        pdf.addParagraph(`${ev.title} — Key Findings`, ev.keyFindings);
      }
      if (ev.recommendations && ev.recommendations.length > 0) {
        pdf.addParagraph(`${ev.title} — Recommendations`, ev.recommendations.map((r, i) => `${i + 1}. ${r}`).join('\n'));
      }
    }
  }

  // RISKS
  if (wantsSection('risks')) {
    pdf.addSectionHeading(nextSec(), 'Risk Register');
    pdf.addTable(
      [['Risk Title', 'Category', 'Rating (L×I)', 'Status', 'Mitigation Strategy', 'Owner']],
      (bundle.risks || []).map(r => [r.title, r.category, `${r.rating} (${r.likelihood}×${r.impact})`, r.status, r.mitigation, r.owner])
    );
  }

  // STORIES & LESSONS
  if (wantsSection('stories_lessons')) {
    pdf.addSectionHeading(nextSec(), 'Success Stories & Lessons Learned');
    pdf.addTable(
      [['Type', 'Title', 'Date / Category', 'Summary Narrative']],
      [
        ...(bundle.successStories || []).map(s => ['Success Story', s.title, s.dateAdded, s.narrative]),
        ...(bundle.lessonsLearned || []).map(l => ['Lesson Learned', l.title, `${l.category} (${l.dateDocumented})`, l.description])
      ]
    );
  }

  // MEAL ACTIVITIES
  if (wantsSection('activities')) {
    pdf.addSectionHeading(nextSec(), 'MEAL Activity Tracker');
    pdf.addTable(
      [['Activity Title', 'Type', 'Assignee', 'Start → Due', 'Priority', 'Status']],
      (bundle.activities || []).map(a => [
        a.title,
        a.activityType,
        a.assignedToName,
        `${a.startDate} → ${a.dueDate}`,
        a.priority,
        a.status
      ])
    );
  }

  pdf.stampHeadersAndFooters();
  const blob = pdf.doc.output('blob');
  const slugBase = (bundle.project?.name || orgName).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const filename = `${slugBase}_${config.exportType}_${generatedAt.slice(0, 10)}.pdf`;

  return {
    blob,
    filename,
    title: docTitle,
    pageCount: pdf.doc.getNumberOfPages(),
    orientation,
    generatedAt
  };
}
