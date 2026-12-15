import { describe, it, expect } from 'vitest';
import { buildProgrammeFlowGraph } from '../utils/programmeFlowEngine';
import {
  Project,
  ProjectObjective,
  Indicator,
  IndicatorDataType,
  CollectionForm,
  FormQuestionIndicatorLink,
  FormSubmission,
  DataPoint,
  Evaluation,
  MealReport,
  MealActivity
} from '../types';

describe('Stage 3: Programme Flow Engine & Relational Integrity', () => {
  const project: Project = {
    id: 'proj_flow_1',
    name: 'WASH Resilience Programme',
    description: 'Safe water and sanitation across rural clinics',
    startDate: '2026-01-01',
    endDate: '2027-12-31',
    organisationId: 'org_1',
    status: 'Active'
  };

  it('connects real database lineage and flags exact missing planning links without fabricating edges', () => {
    const objectives: ProjectObjective[] = [
      {
        id: 'obj_goal',
        projectId: project.id,
        level: 'goal',
        code: 'G1',
        title: 'Reduce waterborne illness',
        description: '',
        orderIndex: 0
      },
      {
        id: 'obj_out_linked',
        projectId: project.id,
        parentObjectiveId: 'obj_goal',
        level: 'outcome',
        code: 'OC1',
        title: 'Increased safe water access',
        description: '',
        orderIndex: 1
      },
      {
        id: 'obj_out_unlinked',
        projectId: project.id,
        parentObjectiveId: 'obj_goal',
        level: 'outcome',
        code: 'OC2',
        title: 'Improved hygiene governance',
        description: '',
        orderIndex: 2
      },
      {
        id: 'obj_act_assigned',
        projectId: project.id,
        parentObjectiveId: 'obj_out_linked',
        level: 'activity',
        code: 'A1',
        title: 'Drill 10 boreholes',
        description: '',
        responsibleUser: 'Eng. Peter',
        orderIndex: 3
      },
      {
        id: 'obj_act_unassigned',
        projectId: project.id,
        parentObjectiveId: 'obj_out_linked',
        level: 'activity',
        code: 'A2',
        title: 'Train water committee',
        description: '',
        orderIndex: 4
      }
    ];

    const indicators: Indicator[] = [
      {
        id: 'ind_water',
        projectId: project.id,
        objectiveId: 'obj_out_linked',
        frameworkLevel: 'outcome',
        name: 'Households with clean water',
        description: '',
        unitOfMeasure: 'households',
        dataType: IndicatorDataType.Numeric,
        targetValue: 500,
        collectionMethod: 'Household Survey'
      },
      {
        id: 'ind_no_method',
        projectId: project.id,
        objectiveId: 'obj_out_linked',
        name: 'Boreholes operational after 6m',
        description: '',
        unitOfMeasure: '%',
        dataType: IndicatorDataType.Percentage,
        targetValue: 90
      }
    ];

    const forms: CollectionForm[] = [
      {
        id: 'form_linked',
        projectId: project.id,
        title: 'Water Access Endline Survey',
        description: 'Survey tracking household water access',
        version: 1,
        fields: [
          { id: 'q1', label: 'HH Count', fieldType: 'number', required: true, mappedIndicatorId: 'ind_water' }
        ],
        createdAt: '2026-03-01',
        status: 'published'
      },
      {
        id: 'form_unlinked',
        projectId: project.id,
        title: 'Unmapped Feedback Card',
        description: 'Community comments card',
        version: 1,
        fields: [{ id: 'q2', label: 'Comments', fieldType: 'text', required: false }],
        createdAt: '2026-03-02',
        status: 'draft'
      }
    ];

    const questionLinks: FormQuestionIndicatorLink[] = [
      {
        id: 'fq_1',
        projectId: project.id,
        formId: 'form_linked',
        questionId: 'q1',
        questionName: 'hh_count',
        questionLabel: 'HH Count',
        indicatorId: 'ind_water'
      }
    ];

    const submissions: FormSubmission[] = [
      {
        id: 'sub_1',
        formId: 'form_linked',
        projectId: project.id,
        enumeratorId: 'u_enum',
        enumeratorName: 'Grace',
        submissionDate: '2026-04-01',
        status: 'approved',
        data: { q1: 320 }
      }
    ];

    const dataPoints: DataPoint[] = [
      {
        id: 'dp_1',
        indicatorId: 'ind_water',
        projectId: project.id,
        actualValue: 320,
        collectionDate: '2026-04-01',
        verificationStatus: 'verified',
        submissionId: 'sub_1'
      }
    ];

    const evaluations: Evaluation[] = [
      {
        id: 'eval_1',
        projectId: project.id,
        title: 'Midterm WASH Evaluation',
        type: 'midterm',
        status: 'completed',
        leadEvaluator: 'Dr. Alice',
        startDate: '2026-05-01',
        endDate: '2026-05-30',
        criteria: ['Effectiveness'],
        keyFindings: 'Water access improved significantly.',
        recommendations: ['Expand borehole maintenance training']
      }
    ];

    const reports: MealReport[] = [
      {
        id: 'rep_1',
        projectId: project.id,
        title: 'Q2 Donor Brief',
        reportType: 'quarterly',
        reportingPeriod: '2026-Q2',
        executiveSummary: 'Good progress',
        indicatorSnapshots: [
          {
            indicatorId: 'ind_water',
            indicatorName: 'Households with clean water',
            targetValue: 500,
            actualValue: 320,
            achievementPct: 64,
            status: 'At Risk' as any
          }
        ],
        findings: 'Compiled',
        status: 'approved',
        createdAt: '2026-06-01',
        evaluationIds: ['eval_1']
      }
    ];

    const mealActivities: MealActivity[] = [
      {
        id: 'act_1',
        organisationId: 'org_1',
        projectId: project.id,
        indicatorId: 'ind_water',
        title: 'Verify Q2 survey points',
        description: '',
        activityType: 'dqa',
        assignedToName: 'MEAL Lead',
        startDate: '2026-04-01',
        dueDate: '2026-04-05',
        priority: 'High',
        status: 'Completed'
      }
    ];

    const graph = buildProgrammeFlowGraph({
      project,
      objectives,
      theoryOfChange: null,
      logFrame: null,
      resultsChain: null,
      indicators,
      forms,
      questionLinks,
      submissions,
      dataPoints,
      evaluations,
      reports,
      mealActivities
    });

    // Verify real relational edges exist
    expect(graph.edges.some(e => e.fromNodeId === 'objective:obj_out_linked' && e.toNodeId === 'indicator:ind_water')).toBe(true);
    expect(graph.edges.some(e => e.fromNodeId === 'indicator:ind_water' && e.toNodeId === 'form:form_linked')).toBe(true);
    expect(graph.edges.some(e => e.fromNodeId === 'form:form_linked' && e.toNodeId === 'result:ind_water')).toBe(true);
    expect(graph.edges.some(e => e.fromNodeId === 'result:ind_water' && e.toNodeId === 'eval:eval_1')).toBe(true);
    expect(graph.edges.some(e => e.fromNodeId === 'eval:eval_1' && e.toNodeId === 'report:rep_1')).toBe(true);

    // Unlinked form MUST NOT have fabricated edge to ind_water
    expect(graph.edges.some(e => e.toNodeId === 'form:form_unlinked')).toBe(false);

    // Exact gaps detected
    expect(graph.summary.outcomesWithoutIndicator).toBe(1);
    expect(graph.summary.indicatorsWithoutMethod).toBe(1);
    expect(graph.summary.formsWithoutIndicator).toBe(1);
    expect(graph.summary.activitiesWithoutResponsibility).toBe(1);

    expect(graph.gaps.find(g => g.entityId === 'obj_out_unlinked')?.category).toBe('outcome_without_indicator');
    expect(graph.gaps.find(g => g.entityId === 'ind_no_method')?.category).toBe('indicator_without_collection_method');
    expect(graph.gaps.find(g => g.entityId === 'form_unlinked')?.category).toBe('form_without_indicator');
    expect(graph.gaps.find(g => g.entityId === 'obj_act_unassigned')?.category).toBe('activity_without_responsibility');
  });
});
