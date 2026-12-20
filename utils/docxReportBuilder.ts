import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType
} from 'docx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  LessonLearned,
  LogFrameFramework,
  LogframeItem,
  Project,
  SuccessStory,
  TheoryOfChangeFramework
} from '../types';

export interface LiveReportIndicatorRow {
  indicatorId: string;
  indicatorName: string;
  unit?: string;
  baselineValue: string | number;
  targetValue: string | number;
  actualValue: string | number;
  achievementPct: number | null;
  status: string;
}

export interface LiveReportPeriodComparison {
  periodNames: string[];
  rows: Array<{
    indicatorName: string;
    values: Record<string, string | number>;
  }>;
}

export interface LiveReportAnalyticsSummary {
  datasetCount: number;
  datasetTotalRows: number;
  questionnaireCount: number;
  submissionCount: number;
  gpsCoveragePct: number | null;
  flaggedSubmissionsCount: number;
}

export interface LiveReportImageAsset {
  bytes: Uint8Array;
  type: 'png' | 'jpg';
  width: number;
  height: number;
}

export interface LiveReportExportPayload {
  title: string;
  reportingPeriod: string;
  donorName?: string;
  organisationName?: string;
  confidentialityLabel?: string;
  preparedBy?: string;
  executiveSummary: string;
  findings: string;
  project: Project;
  includeFrameworks: boolean;
  includeIndicatorTable: boolean;
  includeSuccessStories: boolean;
  includeLessonsLearned: boolean;
  theoryOfChange?: TheoryOfChangeFramework | null;
  logFrame?: LogFrameFramework | null;
  logframeItems?: LogframeItem[];
  indicators: LiveReportIndicatorRow[];
  periodComparison?: LiveReportPeriodComparison | null;
  analyticsSummary?: LiveReportAnalyticsSummary | null;
  tocDiagramImage?: LiveReportImageAsset | null;
  storyImagesById?: Record<string, LiveReportImageAsset[]>;
  successStories: SuccessStory[];
  lessonsLearned: LessonLearned[];
}

export function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  try {
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export async function loadImageAssetForDocx(url: string, maxWidth = 460, maxHeight = 280): Promise<LiveReportImageAsset | null> {
  try {
    let bytes: Uint8Array | null = null;
    let type: 'png' | 'jpg' = 'png';
    if (url.startsWith('data:image/')) {
      type = url.includes('jpeg') || url.includes('jpg') ? 'jpg' : 'png';
      bytes = dataUrlToUint8Array(url);
    } else if (typeof fetch === 'function') {
      const resp = await fetch(url);
      if (!resp.ok) return null;
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      type = ct.includes('jpeg') || ct.includes('jpg') || url.toLowerCase().includes('.jpg') ? 'jpg' : 'png';
      const buf = await resp.arrayBuffer();
      bytes = new Uint8Array(buf);
    }
    if (!bytes || bytes.length === 0) return null;

    // Best-effort aspect ratio sizing in browser
    let width = maxWidth;
    let height = Math.round(maxWidth * 0.58);
    if (typeof Image !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
      try {
        const blob = new Blob([bytes.slice()], { type: type === 'jpg' ? 'image/jpeg' : 'image/png' });
        const objectUrl = URL.createObjectURL(blob);
        const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
          img.onerror = reject;
          img.src = objectUrl;
        });
        URL.revokeObjectURL(objectUrl);
        if (dims.w > 0 && dims.h > 0) {
          const scale = Math.min(maxWidth / dims.w, maxHeight / dims.h, 1);
          width = Math.max(80, Math.round(dims.w * scale));
          height = Math.max(60, Math.round(dims.h * scale));
        }
      } catch {
        // Keep safe defaults
      }
    }

    return { bytes, type, width, height };
  } catch {
    return null;
  }
}

function safeFileSlug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 48) || 'project_report'
  );
}

function buildFrameworkEntries(
  toc?: TheoryOfChangeFramework | null,
  lf?: LogFrameFramework | null
): Array<{ label: string; text: string }> {
  const entries: Array<{ label: string; text: string }> = [];
  if (toc) {
    if (toc.impact?.trim()) entries.push({ label: 'Theory of Change — Long-Term Impact', text: toc.impact.trim() });
    if (toc.outcomes?.trim()) entries.push({ label: 'Theory of Change — Outcomes', text: toc.outcomes.trim() });
    if (toc.outputs?.trim()) entries.push({ label: 'Theory of Change — Outputs', text: toc.outputs.trim() });
    if (toc.activities?.trim()) entries.push({ label: 'Theory of Change — Activities', text: toc.activities.trim() });
    if (toc.inputs?.trim()) entries.push({ label: 'Theory of Change — Inputs', text: toc.inputs.trim() });
    if (toc.assumptions?.trim()) entries.push({ label: 'Theory of Change — Key Assumptions', text: toc.assumptions.trim() });
  }
  if (lf) {
    if (lf.goal?.trim()) entries.push({ label: 'LogFrame — Goal / Impact', text: lf.goal.trim() });
    if (lf.outcomes?.trim()) entries.push({ label: 'LogFrame — Outcomes', text: lf.outcomes.trim() });
    if (lf.outputs?.trim()) entries.push({ label: 'LogFrame — Outputs', text: lf.outputs.trim() });
    if (lf.activities?.trim()) entries.push({ label: 'LogFrame — Activities', text: lf.activities.trim() });
  }
  return entries;
}

const cellBorders = {
  top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
  left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
  right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' }
};

function makeCell(
  text: string,
  options?: {
    bold?: boolean;
    header?: boolean;
    shade?: string;
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
  }
): TableCell {
  return new TableCell({
    borders: cellBorders,
    shading: options?.header
      ? { type: ShadingType.CLEAR, color: 'auto', fill: '0D47A1' }
      : options?.shade
        ? { type: ShadingType.CLEAR, color: 'auto', fill: options.shade }
        : undefined,
    margins: { top: 80, bottom: 80, left: 100, right: 100 },
    children: [
      new Paragraph({
        alignment: options?.align || AlignmentType.LEFT,
        children: [
          new TextRun({
            text,
            bold: Boolean(options?.bold || options?.header),
            color: options?.header ? 'FFFFFF' : '1E293B',
            size: options?.header ? 19 : 18,
            font: 'Calibri'
          })
        ]
      })
    ]
  });
}

function sectionHeading(text: string): Paragraph {
  return new Paragraph({
    heading: HeadingLevel.HEADING_1,
    spacing: { before: 180, after: 80 },
    children: [new TextRun({ text, bold: true, color: '0D47A1', size: 28, font: 'Calibri' })]
  });
}

function formatBudget(project: Project): string {
  const amt = project.fundingAmount ?? project.budget;
  if (amt === undefined || amt === null || Number.isNaN(Number(amt))) return 'Not specified';
  return `${Number(amt).toLocaleString()} ${project.currency || 'USD ($)'}`;
}

export async function generateProjectReportDocxBlob(payload: LiveReportExportPayload): Promise<Blob> {
  const children: Array<Paragraph | Table> = [];
  const p = payload.project;

  // Title banner
  children.push(
    new Paragraph({
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: (payload.confidentialityLabel || 'INTERNAL USE ONLY').toUpperCase(),
          bold: true,
          color: '0D47A1',
          size: 18,
          font: 'Calibri'
        })
      ]
    }),
    new Paragraph({
      heading: HeadingLevel.TITLE,
      spacing: { after: 100 },
      children: [
        new TextRun({
          text: payload.title || `${p.name} — Project Report`,
          bold: true,
          color: '0F172A',
          size: 40,
          font: 'Calibri'
        })
      ]
    }),
    new Paragraph({
      spacing: { after: 200 },
      border: { bottom: { color: '0D47A1', style: BorderStyle.SINGLE, size: 12, space: 6 } },
      children: [
        new TextRun({
          text: `Project: ${p.name}${p.grantCode || p.code ? ` (${p.grantCode || p.code})` : ''}`,
          bold: true,
          size: 22,
          color: '334155',
          font: 'Calibri'
        })
      ]
    })
  );

  // Cover & Donor Profile table
  const metaPairs: Array<[string, string]> = [
    ['Implementing Organisation', p.implementingOrg || payload.organisationName || 'Project Workspace'],
    ['Donor / Funder', payload.donorName || p.donorName || 'Internal / Stakeholders'],
    ['Grant / Award Code', p.grantCode || p.code || 'Not specified'],
    ['Funding Amount / Budget', formatBudget(p)],
    ['Project Timeline', [p.startDate, p.endDate].filter(Boolean).join(' to ') || 'Not specified'],
    ['Target Location', p.targetLocation || p.location || 'Not specified'],
    ['Sector', p.sector || 'Not specified'],
    ['Reporting Period', payload.reportingPeriod || 'Not specified'],
    ['Prepared By', payload.preparedBy || 'Project MEAL Team'],
    ['Generated On', new Date().toISOString().slice(0, 10)]
  ];

  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: metaPairs.map(([k, v], idx) =>
        new TableRow({
          children: [
            makeCell(k, { bold: true, shade: idx % 2 === 0 ? 'F1F5F9' : 'FFFFFF' }),
            makeCell(v, { shade: idx % 2 === 0 ? 'F1F5F9' : 'FFFFFF' })
          ]
        })
      )
    })
  );

  if (p.description?.trim()) {
    children.push(
      new Paragraph({
        spacing: { before: 120, after: 120 },
        children: [
          new TextRun({ text: 'Project Scope: ', bold: true, color: '0F172A', size: 20, font: 'Calibri' }),
          new TextRun({ text: p.description.trim(), color: '334155', size: 20, font: 'Calibri' })
        ]
      })
    );
  }

  // 1. Executive Summary
  children.push(
    sectionHeading('1. Executive Summary'),
    new Paragraph({
      spacing: { after: 140 },
      children: [
        new TextRun({
          text: payload.executiveSummary.trim() || 'No executive summary has been entered yet for this report.',
          color: '1E293B',
          size: 21,
          font: 'Calibri'
        })
      ]
    })
  );

  // 2. Theory of Change & Strategic Framework
  if (payload.includeFrameworks) {
    children.push(sectionHeading('2. Theory of Change & Strategic Framework'));

    if (payload.tocDiagramImage) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 60, after: 120 },
          children: [
            new ImageRun({
              type: payload.tocDiagramImage.type,
              data: payload.tocDiagramImage.bytes,
              transformation: {
                width: payload.tocDiagramImage.width,
                height: payload.tocDiagramImage.height
              }
            })
          ]
        })
      );
    }

    const fwEntries = buildFrameworkEntries(payload.theoryOfChange, payload.logFrame);
    if (fwEntries.length === 0 && (!payload.logframeItems || payload.logframeItems.length === 0)) {
      children.push(
        new Paragraph({
          spacing: { after: 120 },
          children: [new TextRun({ text: 'No Theory of Change or LogFrame content has been saved yet.', italics: true, color: '64748B', size: 20, font: 'Calibri' })]
        })
      );
    } else {
      for (const entry of fwEntries) {
        children.push(
          new Paragraph({
            spacing: { before: 60, after: 30 },
            children: [new TextRun({ text: entry.label, bold: true, color: '0F172A', size: 20, font: 'Calibri' })]
          }),
          new Paragraph({
            spacing: { after: 70 },
            children: [new TextRun({ text: entry.text, color: '334155', size: 20, font: 'Calibri' })]
          })
        );
      }
    }

    if (payload.logframeItems && payload.logframeItems.length > 0) {
      children.push(
        new Paragraph({
          spacing: { before: 100, after: 50 },
          children: [new TextRun({ text: 'Logical Framework Hierarchy Nodes', bold: true, color: '0F172A', size: 21, font: 'Calibri' })]
        }),
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              tableHeader: true,
              children: [
                makeCell('Level', { header: true }),
                makeCell('Statement / Title', { header: true }),
                makeCell('Description / MoV', { header: true }),
                makeCell('Assumptions', { header: true })
              ]
            }),
            ...payload.logframeItems.map((item, idx) => {
              const shade = idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF';
              return new TableRow({
                children: [
                  makeCell((item.levelType || '').toUpperCase(), { shade, bold: true }),
                  makeCell(item.title, { shade }),
                  makeCell(item.description || '—', { shade }),
                  makeCell(item.assumptions || '—', { shade })
                ]
              });
            })
          ]
        })
      );
    }
  }

  // 3. Indicator Performance Matrix
  if (payload.includeIndicatorTable) {
    children.push(sectionHeading('3. Indicator Performance Matrix'));
    if (payload.indicators.length === 0) {
      children.push(
        new Paragraph({
          spacing: { after: 120 },
          children: [new TextRun({ text: 'No indicators have been created for this project yet.', italics: true, color: '64748B', size: 20, font: 'Calibri' })]
        })
      );
    } else {
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              tableHeader: true,
              children: [
                makeCell('Indicator', { header: true }),
                makeCell('Baseline', { header: true, align: AlignmentType.RIGHT }),
                makeCell('Target', { header: true, align: AlignmentType.RIGHT }),
                makeCell('Latest Actual', { header: true, align: AlignmentType.RIGHT }),
                makeCell('Progress', { header: true, align: AlignmentType.RIGHT }),
                makeCell('Status', { header: true })
              ]
            }),
            ...payload.indicators.map((ind, idx) => {
              const shade = idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF';
              return new TableRow({
                children: [
                  makeCell(ind.indicatorName, { shade }),
                  makeCell(String(ind.baselineValue ?? '—'), { shade, align: AlignmentType.RIGHT }),
                  makeCell(String(ind.targetValue ?? '—'), { shade, align: AlignmentType.RIGHT }),
                  makeCell(String(ind.actualValue ?? 'No Data'), { shade, align: AlignmentType.RIGHT }),
                  makeCell(ind.achievementPct !== null ? `${ind.achievementPct.toFixed(1)}%` : '—', { shade, align: AlignmentType.RIGHT }),
                  makeCell(ind.status, { shade, bold: true })
                ]
              });
            })
          ]
        })
      );
    }
  }

  // 4. Period Comparison & Data Analytics
  if (payload.periodComparison?.periodNames.length || payload.analyticsSummary) {
    children.push(sectionHeading('4. Period Comparison & Data Analytics'));

    if (payload.analyticsSummary) {
      const a = payload.analyticsSummary;
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              tableHeader: true,
              children: [
                makeCell('Data Sheets', { header: true }),
                makeCell('Sheet Rows', { header: true }),
                makeCell('Questionnaires', { header: true }),
                makeCell('Submissions', { header: true }),
                makeCell('GPS Coverage', { header: true }),
                makeCell('Flagged Reviews', { header: true })
              ]
            }),
            new TableRow({
              children: [
                makeCell(String(a.datasetCount), { align: AlignmentType.RIGHT }),
                makeCell(String(a.datasetTotalRows), { align: AlignmentType.RIGHT }),
                makeCell(String(a.questionnaireCount), { align: AlignmentType.RIGHT }),
                makeCell(String(a.submissionCount), { align: AlignmentType.RIGHT }),
                makeCell(a.gpsCoveragePct !== null ? `${a.gpsCoveragePct.toFixed(1)}%` : '—', { align: AlignmentType.RIGHT }),
                makeCell(String(a.flaggedSubmissionsCount), { align: AlignmentType.RIGHT })
              ]
            })
          ]
        }),
        new Paragraph({ spacing: { after: 100 }, children: [] })
      );
    }

    if (payload.periodComparison && payload.periodComparison.periodNames.length > 0 && payload.periodComparison.rows.length > 0) {
      const pNames = payload.periodComparison.periodNames;
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              tableHeader: true,
              children: [
                makeCell('Indicator', { header: true }),
                ...pNames.map(n => makeCell(n, { header: true, align: AlignmentType.RIGHT }))
              ]
            }),
            ...payload.periodComparison.rows.map((r, idx) => {
              const shade = idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF';
              return new TableRow({
                children: [
                  makeCell(r.indicatorName, { shade }),
                  ...pNames.map(n => makeCell(String(r.values[n] ?? '—'), { shade, align: AlignmentType.RIGHT }))
                ]
              });
            })
          ]
        })
      );
    }
  }

  // 5. Success Stories & Field Evidence
  if (payload.includeSuccessStories) {
    children.push(sectionHeading('5. Success Stories & Field Evidence'));
    if (payload.successStories.length === 0) {
      children.push(
        new Paragraph({
          spacing: { after: 120 },
          children: [new TextRun({ text: 'No success stories recorded for this project yet.', italics: true, color: '64748B', size: 20, font: 'Calibri' })]
        })
      );
    } else {
      for (const s of payload.successStories) {
        const metaLine = [s.narratorName, s.locationName, s.dateAdded].filter(Boolean).join(' · ');
        children.push(
          new Paragraph({
            spacing: { before: 80, after: 20 },
            children: [
              new TextRun({ text: s.title, bold: true, size: 22, color: '0F172A', font: 'Calibri' }),
              metaLine ? new TextRun({ text: `  (${metaLine})`, size: 18, color: '64748B', font: 'Calibri' }) : new TextRun({ text: '' })
            ]
          }),
          new Paragraph({
            spacing: { after: 60 },
            children: [new TextRun({ text: s.narrative, size: 20, color: '334155', font: 'Calibri' })]
          })
        );

        const imgs = payload.storyImagesById?.[s.id] || [];
        for (const img of imgs) {
          children.push(
            new Paragraph({
              spacing: { before: 40, after: 80 },
              children: [
                new ImageRun({
                  type: img.type,
                  data: img.bytes,
                  transformation: { width: img.width, height: img.height }
                })
              ]
            })
          );
        }

        if (s.audioUrls && s.audioUrls.length > 0) {
          children.push(
            new Paragraph({
              spacing: { after: 80 },
              children: [
                new TextRun({
                  text: `Audio evidence attached: ${s.audioUrls.length} recording${s.audioUrls.length === 1 ? '' : 's'} (playable inside Mealos Analytica).`,
                  italics: true,
                  size: 18,
                  color: '475569',
                  font: 'Calibri'
                })
              ]
            })
          );
        }
      }
    }
  }

  // 6. Lessons Learned
  if (payload.includeLessonsLearned) {
    children.push(sectionHeading('6. Lessons Learned & Adaptive Management'));
    if (payload.lessonsLearned.length === 0) {
      children.push(
        new Paragraph({
          spacing: { after: 120 },
          children: [new TextRun({ text: 'No lessons learned recorded for this project yet.', italics: true, color: '64748B', size: 20, font: 'Calibri' })]
        })
      );
    } else {
      for (const l of payload.lessonsLearned) {
        children.push(
          new Paragraph({
            spacing: { before: 50, after: 20 },
            children: [
              new TextRun({ text: l.title, bold: true, size: 20, color: '0F172A', font: 'Calibri' }),
              new TextRun({ text: l.category ? ` [${l.category}]` : '', size: 18, color: '64748B', font: 'Calibri' })
            ]
          }),
          new Paragraph({
            spacing: { after: 80 },
            children: [new TextRun({ text: l.description, size: 20, color: '334155', font: 'Calibri' })]
          })
        );
      }
    }
  }

  // 7. Key Findings & Recommendations
  children.push(
    sectionHeading('7. Key Findings & Recommendations'),
    new Paragraph({
      spacing: { after: 140 },
      children: [
        new TextRun({
          text: payload.findings.trim() || 'No findings or recommendations have been added yet.',
          color: '1E293B',
          size: 21,
          font: 'Calibri'
        })
      ]
    })
  );

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 820, right: 820, bottom: 820, left: 820 }
          }
        },
        children
      }
    ]
  });

  return Packer.toBlob(doc);
}

export async function downloadProjectReportDocx(payload: LiveReportExportPayload): Promise<string> {
  const blob = await generateProjectReportDocxBlob(payload);
  const filename = `${safeFileSlug(payload.title || payload.project.name)}.docx`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return filename;
}

export function downloadProjectReportPdf(payload: LiveReportExportPayload): string {
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const margin = 42;
  let y = 46;
  const p = payload.project;

  // Header band
  pdf.setFillColor(13, 71, 161);
  pdf.rect(0, 0, pageWidth, 92, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFontSize(9);
  pdf.setFont('helvetica', 'bold');
  pdf.text((payload.confidentialityLabel || 'INTERNAL USE ONLY').toUpperCase(), margin, 26);
  pdf.setFontSize(16);
  pdf.text(payload.title || `${p.name} — Project Report`, margin, 50, { maxWidth: pageWidth - margin * 2 });
  pdf.setFontSize(9.5);
  pdf.setFont('helvetica', 'normal');
  pdf.text(
    `${p.implementingOrg || payload.organisationName || 'Mealos Analytica'}  |  Donor: ${payload.donorName || p.donorName || 'Internal'}  |  Period: ${payload.reportingPeriod || 'Current'}`,
    margin,
    72,
    { maxWidth: pageWidth - margin * 2 }
  );

  y = 112;
  pdf.setTextColor(15, 23, 42);

  const ensureSpace = (needed = 40) => {
    if (y + needed > pdf.internal.pageSize.getHeight() - 48) {
      pdf.addPage();
      y = 48;
    }
  };

  const writeSectionTitle = (heading: string) => {
    ensureSpace(34);
    pdf.setFontSize(12);
    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(13, 71, 161);
    pdf.text(heading, margin, y);
    y += 16;
    pdf.setTextColor(30, 41, 59);
  };

  const writeParagraph = (text: string) => {
    pdf.setFontSize(9.5);
    pdf.setFont('helvetica', 'normal');
    const lines = pdf.splitTextToSize(text, pageWidth - margin * 2);
    for (const line of lines) {
      ensureSpace(16);
      pdf.text(line, margin, y);
      y += 13;
    }
    y += 8;
  };

  // Donor Profile table
  autoTable(pdf, {
    startY: y,
    margin: { left: margin, right: margin },
    body: [
      ['Project Title', p.name, 'Grant Code', p.grantCode || p.code || '—'],
      ['Donor / Funder', payload.donorName || p.donorName || '—', 'Budget', formatBudget(p)],
      ['Timeline', [p.startDate, p.endDate].filter(Boolean).join(' to ') || '—', 'Location', p.targetLocation || p.location || '—']
    ],
    styles: { fontSize: 8.2, cellPadding: 4.5 },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [241, 245, 249] },
      2: { fontStyle: 'bold', fillColor: [241, 245, 249] }
    }
  });
  y = (pdf as any).lastAutoTable?.finalY ? (pdf as any).lastAutoTable.finalY + 18 : y + 40;

  writeSectionTitle('1. Executive Summary');
  writeParagraph(payload.executiveSummary.trim() || 'No executive summary has been entered yet.');

  if (payload.includeFrameworks) {
    writeSectionTitle('2. Theory of Change & Strategic Framework');
    const fwEntries = buildFrameworkEntries(payload.theoryOfChange, payload.logFrame);
    if (fwEntries.length === 0) {
      writeParagraph('No Theory of Change or LogFrame content saved for this project yet.');
    } else {
      for (const entry of fwEntries) {
        ensureSpace(24);
        pdf.setFontSize(9.5);
        pdf.setFont('helvetica', 'bold');
        pdf.text(entry.label, margin, y);
        y += 13;
        writeParagraph(entry.text);
      }
    }
  }

  if (payload.includeIndicatorTable) {
    writeSectionTitle('3. Indicator Performance Matrix');
    if (payload.indicators.length === 0) {
      writeParagraph('No indicators have been created for this project yet.');
    } else {
      autoTable(pdf, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [['Indicator', 'Baseline', 'Target', 'Actual', 'Progress', 'Status']],
        body: payload.indicators.map(ind => [
          ind.indicatorName,
          String(ind.baselineValue ?? '—'),
          String(ind.targetValue ?? '—'),
          String(ind.actualValue ?? 'No Data'),
          ind.achievementPct !== null ? `${ind.achievementPct.toFixed(1)}%` : '—',
          ind.status
        ]),
        headStyles: { fillColor: [13, 71, 161], fontSize: 8.5, textColor: 255 },
        styles: { fontSize: 8, cellPadding: 4.5, overflow: 'linebreak' },
        alternateRowStyles: { fillColor: [248, 250, 252] }
      });
      y = (pdf as any).lastAutoTable?.finalY ? (pdf as any).lastAutoTable.finalY + 18 : y + 30;
    }
  }

  if (payload.includeSuccessStories) {
    writeSectionTitle('4. Success Stories & Field Evidence');
    if (payload.successStories.length === 0) {
      writeParagraph('No success stories recorded for this project yet.');
    } else {
      for (const s of payload.successStories) {
        ensureSpace(22);
        pdf.setFontSize(9.5);
        pdf.setFont('helvetica', 'bold');
        pdf.text(`${s.title}${s.dateAdded ? ` (${s.dateAdded})` : ''}`, margin, y);
        y += 12;
        writeParagraph(s.narrative);
      }
    }
  }

  if (payload.includeLessonsLearned) {
    writeSectionTitle('5. Lessons Learned & Adaptive Management');
    if (payload.lessonsLearned.length === 0) {
      writeParagraph('No lessons learned recorded for this project yet.');
    } else {
      for (const l of payload.lessonsLearned) {
        ensureSpace(22);
        pdf.setFontSize(9.5);
        pdf.setFont('helvetica', 'bold');
        pdf.text(`${l.title}${l.category ? ` [${l.category}]` : ''}`, margin, y);
        y += 12;
        writeParagraph(l.description);
      }
    }
  }

  writeSectionTitle('6. Key Findings & Recommendations');
  writeParagraph(payload.findings.trim() || 'No findings or recommendations have been added yet.');

  const filename = `${safeFileSlug(payload.title || p.name)}.pdf`;
  pdf.save(filename);
  return filename;
}
