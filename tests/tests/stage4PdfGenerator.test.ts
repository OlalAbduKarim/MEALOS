import { describe, it, expect } from 'vitest';
import {
  generateProfessionalPdf,
  PdfGenerationBundle
} from '../services/pdfGeneratorService';
import {
  IndicatorDataType,
  PdfExportOptionType
} from '../types';

async function readPdfPrefix(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf.slice(0, 8));
  return Array.from(bytes)
    .map(b => String.fromCharCode(b))
    .join('');
}

describe('Stage 4: Professional Vector PDF Document Generation', () => {
  const sampleBundle: PdfGenerationBundle = {
    organisation: {
      id: 'org_pdf_1',
      name: 'East Africa Relief Alliance',
      code: 'EARA',
      sector: 'WASH & Health',
      country: 'Kenya',
      currency: 'USD',
      dateFormat: 'YYYY-MM-DD',
      createdAt: '2026-01-01T00:00:00Z'
    },
    project: {
      id: 'proj_pdf_1',
      name: 'Turkana Maternal & Water Programme',
      description: 'Integrated water supply and antenatal clinic support across 12 wards.',
      startDate: '2026-01-01',
      endDate: '2027-12-31',
      organisationId: 'org_pdf_1',
      sector: 'Health & WASH',
      location: 'Turkana',
      budget: 1200000,
      currency: 'USD',
      status: 'Active',
      managerName: 'Grace Nabwire'
    },
    overviewMetrics: {
      activeProjects: 1,
      totalProjects: 1,
      totalIndicators: 25,
      totalForms: 2,
      totalSubmissions: 40,
      totalEvaluations: 1,
      totalReports: 1,
      pendingApprovals: 3,
      overdueActivities: 1
    },
    orgProjects: [
      {
        id: 'proj_pdf_1',
        name: 'Turkana Maternal & Water Programme',
        description: 'Integrated WASH',
        startDate: '2026-01-01',
        endDate: '2027-12-31',
        organisationId: 'org_pdf_1',
        status: 'Active'
      }
    ],
    objectives: [
      {
        id: 'obj_1',
        projectId: 'proj_pdf_1',
        level: 'outcome',
        code: 'OC1',
        title: 'Expanded access to clean maternity water points',
        description: 'All targeted clinics equipped with solarized boreholes.',
        responsibleUser: 'Eng. Peter',
        orderIndex: 1
      }
    ],
    theoryOfChange: {
      id: 'toc_1',
      projectId: 'proj_pdf_1',
      inputs: 'Engineering grants, solar pumps, training curriculum',
      activities: 'Borehole rehabilitation and midwife training',
      outputs: '12 functional clinic water systems',
      outcomes: '90% clinics maintain safe hygiene protocols',
      impact: 'Reduced neonatal sepsis incidence',
      assumptions: 'Stable supply chains across Turkana roads',
      lastUpdated: '2026-06-01T00:00:00Z'
    },
    logFrame: {
      id: 'lf_1',
      projectId: 'proj_pdf_1',
      goal: 'Improve maternal health outcomes',
      outcomes: 'Safe water at clinics',
      outputs: '12 boreholes operational',
      activities: 'Drill and equip boreholes',
      goalIndicators: 'MMR reduction %',
      outcomeIndicators: '% clinics with daily running water',
      outputIndicators: '# boreholes commissioned',
      goalMov: 'DHIS2 annual report',
      outcomeMov: 'Quarterly clinic spot-check',
      outputMov: 'Handover certificates',
      goalAssumptions: 'Regional security stability',
      outcomeAssumptions: 'Maintenance committees active',
      outputAssumptions: 'Drilling contractor availability',
      lastUpdated: '2026-06-01T00:00:00Z'
    },
    resultsChain: {
      id: 'rc_1',
      projectId: 'proj_pdf_1',
      inputs: 'Funding & Technical Staff',
      activities: 'Solar Borehole Installation',
      outputs: '12 Clinic Water Points',
      shortTermOutcomes: 'Daily clinic water availability',
      mediumTermOutcomes: 'Improved infection prevention',
      longTermImpact: 'Sustained maternal survival gains',
      lastUpdated: '2026-06-01T00:00:00Z'
    },
    indicators: Array.from({ length: 24 }, (_, idx) => ({
      id: `ind_${idx + 1}`,
      projectId: 'proj_pdf_1',
      code: `IND-${idx + 1}`,
      name: `Key MEAL Performance Indicator #${idx + 1} with Descriptive Clinical Scope`,
      description: 'Measures service delivery continuity and coverage.',
      unitOfMeasure: '%',
      dataType: IndicatorDataType.Percentage,
      baselineValue: 25,
      targetValue: 90,
      collectionMethod: 'Monthly Clinic Register',
      statusThresholds: { offTrackLessThan: 60, atRiskLessThan: 85 }
    })),
    dataPoints: [
      {
        id: 'dp_1',
        indicatorId: 'ind_1',
        projectId: 'proj_pdf_1',
        actualValue: 86,
        collectionDate: '2026-06-15',
        verificationStatus: 'verified'
      },
      {
        id: 'dp_2',
        indicatorId: 'ind_2',
        projectId: 'proj_pdf_1',
        actualValue: 48,
        collectionDate: '2026-06-15',
        verificationStatus: 'verified'
      }
    ],
    forms: [
      {
        id: 'form_1',
        projectId: 'proj_pdf_1',
        title: 'Clinic Water Spot-Check Form',
        description: 'Monthly inspection tool',
        version: 2,
        status: 'published',
        createdAt: '2026-02-01',
        fields: [
          {
            id: 'f1',
            label: 'Water operational today?',
            fieldType: 'number',
            required: true,
            mappedIndicatorId: 'ind_1'
          }
        ]
      }
    ],
    questionLinks: [],
    submissions: [],
    dqaRecords: [
      {
        id: 'dqa_1',
        projectId: 'proj_pdf_1',
        indicatorId: 'ind_1',
        checkType: 'range',
        severity: 'warning',
        status: 'corrected',
        findings: 'Out-of-bounds value corrected against register.',
        resolutionNotes: 'Verified with clinic focal point',
        reviewedBy: 'Samuel Ochieng'
      }
    ],
    evaluations: [
      {
        id: 'eval_1',
        projectId: 'proj_pdf_1',
        title: 'Midterm Outcome Assessment',
        type: 'midterm',
        status: 'completed',
        leadEvaluator: 'Dr. Miriam Atieno',
        criteria: ['Relevance', 'Effectiveness', 'Sustainability'],
        keyFindings: 'Water reliability rose from 30% to 86% across pilot wards.',
        recommendations: ['Establish county spare-parts depot'],
        startDate: '2026-05-01',
        endDate: '2026-06-01'
      }
    ],
    risks: [
      {
        id: 'risk_1',
        projectId: 'proj_pdf_1',
        title: 'Flash flooding disrupting borehole access',
        category: 'Environmental',
        likelihood: 3,
        impact: 4,
        rating: 12,
        mitigation: 'Raise wellheads 60cm above flood plain',
        owner: 'Eng. Peter',
        status: 'active',
        reviewDate: '2026-07-01'
      }
    ],
    successStories: [
      {
        id: 'st_1',
        projectId: 'proj_pdf_1',
        title: 'Zero water outages in Lokichar Ward',
        narrative: 'Solar pumping eliminated diesel stockout delays.',
        dateAdded: '2026-06-01'
      }
    ],
    lessonsLearned: [
      {
        id: 'ls_1',
        projectId: 'proj_pdf_1',
        title: 'Pre-train female pump mechanics',
        description: 'Improves 48-hour mean time to repair.',
        category: 'Positive',
        dateDocumented: '2026-06-02'
      }
    ],
    reports: [
      {
        id: 'rep_1',
        projectId: 'proj_pdf_1',
        title: 'Q2 Donor Compliance Report',
        reportType: 'quarterly',
        reportingPeriod: '2026-Q2',
        executiveSummary: 'All core milestones on schedule.',
        indicatorSnapshots: [],
        findings: 'Verified field progress.',
        status: 'approved',
        createdAt: '2026-06-20',
        confidentialityLabel: 'CONFIDENTIAL — DONOR & PARTNER'
      }
    ],
    activities: [
      {
        id: 'act_1',
        organisationId: 'org_pdf_1',
        projectId: 'proj_pdf_1',
        title: 'Conduct Q3 Spot Check',
        description: 'Visit 12 health centres',
        activityType: 'monitoring',
        assignedToName: 'Grace Nabwire',
        startDate: '2026-07-01',
        dueDate: '2026-07-15',
        priority: 'High',
        status: 'Not started'
      }
    ]
  };

  it('generates valid multi-page PDF documents across all 10 required export types', async () => {
    const allTypes: PdfExportOptionType[] = [
      'complete_project_dossier',
      'selected_project_documents',
      'theory_of_change',
      'logical_framework',
      'results_chain',
      'indicator_reference_sheets',
      'evaluation_reports',
      'data_quality_reports',
      'performance_reports',
      'organisation_meal_overview'
    ];

    for (const exportType of allTypes) {
      const res = await generateProfessionalPdf(
        {
          exportType,
          organisationId: 'org_pdf_1',
          projectId: exportType === 'organisation_meal_overview' ? undefined : 'proj_pdf_1',
          selectedSections: ['overview', 'logframe', 'indicators_pirs', 'programme_flow'],
          orientation: 'auto',
          confidentialityLabel: 'CONFIDENTIAL — DONOR & PARTNER',
          includeCharts: true,
          includeFlowDiagram: true
        },
        sampleBundle
      );

      expect(res.blob.size).toBeGreaterThan(1500);
      expect(res.pageCount).toBeGreaterThanOrEqual(1);
      expect(res.filename.endsWith('.pdf')).toBe(true);
      const header = await readPdfPrefix(res.blob);
      expect(header.startsWith('%PDF-')).toBe(true);

      if (exportType === 'complete_project_dossier') {
        expect(res.pageCount).toBeGreaterThan(2);
      }
      if (exportType === 'logical_framework') {
        expect(res.orientation).toBe('landscape');
      }
    }
  });
});
