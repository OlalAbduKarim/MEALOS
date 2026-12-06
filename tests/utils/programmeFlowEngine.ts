import {
  Project,
  ProjectObjective,
  TheoryOfChangeFramework,
  LogFrameFramework,
  ResultsChainFramework,
  Indicator,
  CollectionForm,
  FormQuestionIndicatorLink,
  FormSubmission,
  DataPoint,
  Evaluation,
  MealReport,
  MealActivity
} from '../types';

export type FlowStageId =
  | 'project'
  | 'objectives'
  | 'impact'
  | 'outcomes'
  | 'outputs'
  | 'activities'
  | 'indicators'
  | 'data_collection'
  | 'results'
  | 'evaluations'
  | 'reports';

export interface FlowStageMeta {
  id: FlowStageId;
  label: string;
  order: number;
}

export const PROGRAMME_FLOW_STAGES: FlowStageMeta[] = [
  { id: 'project', label: 'Project', order: 0 },
  { id: 'objectives', label: 'Objectives', order: 1 },
  { id: 'impact', label: 'Impact', order: 2 },
  { id: 'outcomes', label: 'Outcomes', order: 3 },
  { id: 'outputs', label: 'Outputs', order: 4 },
  { id: 'activities', label: 'Activities', order: 5 },
  { id: 'indicators', label: 'Indicators', order: 6 },
  { id: 'data_collection', label: 'Data Collection', order: 7 },
  { id: 'results', label: 'Results', order: 8 },
  { id: 'evaluations', label: 'Evaluations', order: 9 },
  { id: 'reports', label: 'Reports', order: 10 }
];

export type FlowNodeStatus = 'complete' | 'warning' | 'gap';

export interface ProgrammeFlowNode {
  id: string;
  stage: FlowStageId;
  entityType:
    | 'project'
    | 'objective'
    | 'toc_impact'
    | 'logframe_goal'
    | 'results_node'
    | 'meal_activity'
    | 'indicator'
    | 'collection_form'
    | 'result_summary'
    | 'evaluation'
    | 'meal_report';
  entityId: string;
  title: string;
  subtitle?: string;
  badge?: string;
  status: FlowNodeStatus;
  rawRecord: any;
  targetView?: string;
}

export interface ProgrammeFlowEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  relationship: string;
}

export type PlanningGapCategory =
  | 'indicator_without_collection_method'
  | 'form_without_indicator'
  | 'outcome_without_indicator'
  | 'activity_without_responsibility';

export interface ProgrammeFlowGap {
  id: string;
  category: PlanningGapCategory;
  severity: 'error' | 'warning';
  entityType: string;
  entityId: string;
  entityTitle: string;
  message: string;
  recommendedAction: string;
  targetView: string;
}

export interface ProgrammeFlowGraph {
  projectId: string;
  nodes: ProgrammeFlowNode[];
  edges: ProgrammeFlowEdge[];
  gaps: ProgrammeFlowGap[];
  schemaRequirements: string[];
  summary: {
    totalNodes: number;
    totalEdges: number;
    totalGaps: number;
    indicatorsWithoutMethod: number;
    formsWithoutIndicator: number;
    outcomesWithoutIndicator: number;
    activitiesWithoutResponsibility: number;
  };
}

export interface ProgrammeFlowInput {
  project: Project;
  objectives: ProjectObjective[];
  theoryOfChange: TheoryOfChangeFramework | null;
  logFrame: LogFrameFramework | null;
  resultsChain: ResultsChainFramework | null;
  indicators: Indicator[];
  forms: CollectionForm[];
  questionLinks: FormQuestionIndicatorLink[];
  submissions: FormSubmission[];
  dataPoints: DataPoint[];
  evaluations: Evaluation[];
  reports: MealReport[];
  mealActivities: MealActivity[];
}

export function buildProgrammeFlowGraph(input: ProgrammeFlowInput): ProgrammeFlowGraph {
  const {
    project,
    objectives,
    theoryOfChange,
    logFrame,
    resultsChain,
    indicators,
    forms,
    questionLinks,
    submissions,
    dataPoints,
    evaluations,
    reports,
    mealActivities
  } = input;

  const nodes: ProgrammeFlowNode[] = [];
  const edges: ProgrammeFlowEdge[] = [];
  const gaps: ProgrammeFlowGap[] = [];
  const edgeKeys = new Set<string>();

  const addEdge = (fromNodeId: string, toNodeId: string, relationship: string) => {
    const key = `${fromNodeId}-->${toNodeId}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ id: `edge_${edges.length + 1}`, fromNodeId, toNodeId, relationship });
  };

  // Precompute real indicator -> form links from BOTH relational links and embedded fields.mappedIndicatorId
  const formIdsByIndicator = new Map<string, Set<string>>();
  const indicatorIdsByForm = new Map<string, Set<string>>();

  for (const link of questionLinks) {
    if (!formIdsByIndicator.has(link.indicatorId)) {
      formIdsByIndicator.set(link.indicatorId, new Set());
    }
    formIdsByIndicator.get(link.indicatorId)!.add(link.formId);

    if (!indicatorIdsByForm.has(link.formId)) {
      indicatorIdsByForm.set(link.formId, new Set());
    }
    indicatorIdsByForm.get(link.formId)!.add(link.indicatorId);
  }

  for (const form of forms) {
    for (const field of form.fields || []) {
      if (field.mappedIndicatorId) {
        if (!formIdsByIndicator.has(field.mappedIndicatorId)) {
          formIdsByIndicator.set(field.mappedIndicatorId, new Set());
        }
        formIdsByIndicator.get(field.mappedIndicatorId)!.add(form.id);

        if (!indicatorIdsByForm.has(form.id)) {
          indicatorIdsByForm.set(form.id, new Set());
        }
        indicatorIdsByForm.get(form.id)!.add(field.mappedIndicatorId);
      }
    }
  }

  // 1. Project node
  const projectNodeId = `project:${project.id}`;
  nodes.push({
    id: projectNodeId,
    stage: 'project',
    entityType: 'project',
    entityId: project.id,
    title: project.name,
    subtitle: `${project.startDate} → ${project.endDate}`,
    badge: project.status || 'Active',
    status: 'complete',
    rawRecord: project,
    targetView: 'meal_workspace'
  });

  // 2. Objectives & Results Hierarchy (strictly from real project_objectives + optional saved frameworks)
  const objectiveNodeIdMap = new Map<string, string>();
  const stageForObjectiveLevel = (level: ProjectObjective['level']): FlowStageId => {
    switch (level) {
      case 'goal':
        return 'objectives';
      case 'impact':
        return 'impact';
      case 'outcome':
        return 'outcomes';
      case 'output':
        return 'outputs';
      case 'activity':
        return 'activities';
      default:
        return 'objectives';
    }
  };

  for (const obj of objectives) {
    const nodeId = `objective:${obj.id}`;
    objectiveNodeIdMap.set(obj.id, nodeId);
    nodes.push({
      id: nodeId,
      stage: stageForObjectiveLevel(obj.level),
      entityType: 'objective',
      entityId: obj.id,
      title: obj.code ? `${obj.code}: ${obj.title}` : obj.title,
      subtitle: obj.responsibleUser ? `Owner: ${obj.responsibleUser}` : obj.level.toUpperCase(),
      badge: obj.level,
      status: 'complete',
      rawRecord: obj,
      targetView: 'meal_workspace'
    });
  }

  // Connect objectives strictly using parentObjectiveId or project root for top-level objectives
  for (const obj of objectives) {
    const nodeId = objectiveNodeIdMap.get(obj.id)!;
    if (obj.parentObjectiveId && objectiveNodeIdMap.has(obj.parentObjectiveId)) {
      addEdge(objectiveNodeIdMap.get(obj.parentObjectiveId)!, nodeId, 'parent_objective');
    } else if (obj.level === 'goal' || obj.level === 'impact' || !obj.parentObjectiveId) {
      addEdge(projectNodeId, nodeId, 'project_objective');
    }
  }

  // Include Theory of Change / LogFrame / Results Chain nodes strictly from persisted framework fields
  if (theoryOfChange?.impact?.trim()) {
    const tocImpactId = `toc_impact:${theoryOfChange.id || project.id}`;
    nodes.push({
      id: tocImpactId,
      stage: 'impact',
      entityType: 'toc_impact',
      entityId: theoryOfChange.id || `toc_${project.id}`,
      title: theoryOfChange.impact.trim(),
      subtitle: 'Theory of Change Impact',
      badge: 'ToC',
      status: 'complete',
      rawRecord: theoryOfChange,
      targetView: 'toc_designer'
    });
    addEdge(projectNodeId, tocImpactId, 'theory_of_change');
  }

  if (logFrame?.goal?.trim()) {
    const lfGoalId = `lf_goal:${logFrame.id || project.id}`;
    nodes.push({
      id: lfGoalId,
      stage: 'objectives',
      entityType: 'logframe_goal',
      entityId: logFrame.id || `lf_${project.id}`,
      title: logFrame.goal.trim(),
      subtitle: 'LogFrame Overall Goal',
      badge: 'LogFrame',
      status: 'complete',
      rawRecord: logFrame,
      targetView: 'logframe_designer'
    });
    addEdge(projectNodeId, lfGoalId, 'logframe_goal');
  }

  if (resultsChain) {
    const rcBuckets: Array<{ stage: FlowStageId; label: string; text: string }> = [
      { stage: 'impact', label: 'Long-Term Impact', text: resultsChain.longTermImpact },
      { stage: 'outcomes', label: 'Medium-Term Outcomes', text: resultsChain.mediumTermOutcomes },
      { stage: 'outcomes', label: 'Short-Term Outcomes', text: resultsChain.shortTermOutcomes },
      { stage: 'outputs', label: 'Outputs', text: resultsChain.outputs },
      { stage: 'activities', label: 'Activities', text: resultsChain.activities }
    ];

    let prevRcNodeId: string | null = null;
    for (const bucket of rcBuckets) {
      const cleanLines = (bucket.text || '')
        .split('\n')
        .map(s => s.trim())
        .filter(Boolean);
      if (cleanLines.length === 0) continue;

      const fid = `rc:${bucket.stage}:${bucket.label}`;
      nodes.push({
        id: fid,
        stage: bucket.stage,
        entityType: 'results_node',
        entityId: resultsChain.id || `rc_${project.id}`,
        title: cleanLines[0],
        subtitle:
          cleanLines.length > 1
            ? `${bucket.label} (+${cleanLines.length - 1} more items)`
            : `Results Chain • ${bucket.label}`,
        badge: 'Results Chain',
        status: 'complete',
        rawRecord: { resultsChain, label: bucket.label, items: cleanLines },
        targetView: 'results_framework_designer'
      });

      if (prevRcNodeId) {
        addEdge(prevRcNodeId, fid, 'results_chain_flow');
      } else {
        addEdge(projectNodeId, fid, 'results_chain_root');
      }
      prevRcNodeId = fid;
    }
  }

  // MEAL Activities in Activities lane
  const anyObjectiveActivityHasAssignee = objectives.some(
    o => o.level === 'activity' && Boolean(o.responsibleUser?.trim())
  );
  const anyMealActivityHasAssignee = mealActivities.some(a => Boolean(a.assignedToName?.trim()));
  const assignmentsExistInProject = anyObjectiveActivityHasAssignee || anyMealActivityHasAssignee;

  for (const act of mealActivities) {
    const actNodeId = `meal_activity:${act.id}`;
    const missingAssignee = assignmentsExistInProject && !act.assignedToName?.trim();
    nodes.push({
      id: actNodeId,
      stage: 'activities',
      entityType: 'meal_activity',
      entityId: act.id,
      title: act.title,
      subtitle: act.assignedToName ? `Assignee: ${act.assignedToName} (${act.status})` : `Unassigned (${act.status})`,
      badge: act.activityType,
      status: missingAssignee ? 'warning' : 'complete',
      rawRecord: act,
      targetView: 'meal_activity_tracker'
    });

    if (act.objectiveId && objectiveNodeIdMap.has(act.objectiveId)) {
      addEdge(objectiveNodeIdMap.get(act.objectiveId)!, actNodeId, 'activity_for_objective');
    } else {
      addEdge(projectNodeId, actNodeId, 'project_activity');
    }

    if (missingAssignee) {
      gaps.push({
        id: `gap_act_resp_${act.id}`,
        category: 'activity_without_responsibility',
        severity: 'warning',
        entityType: 'meal_activity',
        entityId: act.id,
        entityTitle: act.title,
        message: `Activity "${act.title}" has no assigned responsible person while other project activities use responsibility assignments.`,
        recommendedAction: 'Assign a responsible team member in MEAL Activity Tracker.',
        targetView: 'meal_activity_tracker'
      });
    }
  }

  // Check activity-level objectives for missing responsibleUser where assignments exist
  for (const obj of objectives.filter(o => o.level === 'activity')) {
    if (assignmentsExistInProject && !obj.responsibleUser?.trim()) {
      const node = nodes.find(n => n.id === `objective:${obj.id}`);
      if (node) node.status = 'warning';
      gaps.push({
        id: `gap_obj_act_resp_${obj.id}`,
        category: 'activity_without_responsibility',
        severity: 'warning',
        entityType: 'objective',
        entityId: obj.id,
        entityTitle: obj.title,
        message: `Planned activity "${obj.title}" has no assigned responsible owner.`,
        recommendedAction: 'Set a responsible officer on the activity in Project Objectives.',
        targetView: 'meal_workspace'
      });
    }
  }

  // 3. Indicators
  const indicatorsByObjective = new Map<string, Indicator[]>();
  for (const ind of indicators) {
    if (ind.objectiveId) {
      const arr = indicatorsByObjective.get(ind.objectiveId) || [];
      arr.push(ind);
      indicatorsByObjective.set(ind.objectiveId, arr);
    }
  }

  for (const ind of indicators) {
    const indNodeId = `indicator:${ind.id}`;
    const linkedForms = formIdsByIndicator.get(ind.id) || new Set<string>();
    const hasCollectionMethod = Boolean(ind.collectionMethod?.trim()) || linkedForms.size > 0;

    if (!hasCollectionMethod) {
      gaps.push({
        id: `gap_ind_method_${ind.id}`,
        category: 'indicator_without_collection_method',
        severity: 'warning',
        entityType: 'indicator',
        entityId: ind.id,
        entityTitle: ind.name,
        message: `Indicator "${ind.name}" has no defined data collection method and is not linked to any collection form.`,
        recommendedAction: 'Define a collection method on the indicator or link a form question in Form Builder.',
        targetView: 'form_builder'
      });
    }

    nodes.push({
      id: indNodeId,
      stage: 'indicators',
      entityType: 'indicator',
      entityId: ind.id,
      title: ind.code ? `${ind.code}: ${ind.name}` : ind.name,
      subtitle: `Target: ${ind.targetValue} ${ind.unitOfMeasure}`,
      badge: ind.frameworkLevel || ind.dataType,
      status: hasCollectionMethod ? 'complete' : 'warning',
      rawRecord: ind,
      targetView: 'indicator_tracking_table'
    });

    if (ind.objectiveId && objectiveNodeIdMap.has(ind.objectiveId)) {
      addEdge(objectiveNodeIdMap.get(ind.objectiveId)!, indNodeId, 'measures_objective');
    }

    // Link MEAL activities referencing this indicator
    for (const act of mealActivities) {
      if (act.indicatorId === ind.id) {
        addEdge(`meal_activity:${act.id}`, indNodeId, 'monitors_indicator');
      }
    }
  }

  // Outcome-level objectives without measurable indicators
  for (const outcomeObj of objectives.filter(o => o.level === 'outcome')) {
    const linkedInds = indicatorsByObjective.get(outcomeObj.id) || [];
    if (linkedInds.length === 0) {
      const node = nodes.find(n => n.id === `objective:${outcomeObj.id}`);
      if (node) node.status = 'gap';
      gaps.push({
        id: `gap_outcome_ind_${outcomeObj.id}`,
        category: 'outcome_without_indicator',
        severity: 'error',
        entityType: 'objective',
        entityId: outcomeObj.id,
        entityTitle: outcomeObj.title,
        message: `Outcome "${outcomeObj.title}" has zero measurable indicators linked to it.`,
        recommendedAction: 'Link at least one indicator to this outcome in Indicator Configuration.',
        targetView: 'meal_workspace'
      });
    }
  }

  // 4. Collection Forms
  for (const form of forms) {
    const formNodeId = `form:${form.id}`;
    const linkedInds = indicatorIdsByForm.get(form.id) || new Set<string>();
    const hasLinkedIndicator = linkedInds.size > 0;
    const formSubs = submissions.filter(s => s.formId === form.id);

    if (!hasLinkedIndicator) {
      gaps.push({
        id: `gap_form_ind_${form.id}`,
        category: 'form_without_indicator',
        severity: 'warning',
        entityType: 'collection_form',
        entityId: form.id,
        entityTitle: form.title,
        message: `Collection form "${form.title}" has no questions linked to any MEAL indicator.`,
        recommendedAction: 'Map form questions to project indicators inside Form Builder.',
        targetView: 'form_builder'
      });
    }

    nodes.push({
      id: formNodeId,
      stage: 'data_collection',
      entityType: 'collection_form',
      entityId: form.id,
      title: form.title,
      subtitle: `${(form.fields || []).length} questions • ${formSubs.length} submissions`,
      badge: form.status || 'active',
      status: hasLinkedIndicator ? 'complete' : 'warning',
      rawRecord: { form, submissionsCount: formSubs.length },
      targetView: 'form_builder'
    });

    for (const indId of linkedInds) {
      if (nodes.some(n => n.id === `indicator:${indId}`)) {
        addEdge(`indicator:${indId}`, formNodeId, 'collected_by_form');
      }
    }
  }

  // 5. Results (Verified & Recorded Data Points aggregated per Indicator)
  const pointsByIndicator = new Map<string, DataPoint[]>();
  for (const dp of dataPoints) {
    const arr = pointsByIndicator.get(dp.indicatorId) || [];
    arr.push(dp);
    pointsByIndicator.set(dp.indicatorId, arr);
  }

  const formBySubmissionId = new Map<string, string>();
  for (const sub of submissions) {
    formBySubmissionId.set(sub.id, sub.formId);
  }

  for (const ind of indicators) {
    const pts = pointsByIndicator.get(ind.id) || [];
    if (pts.length === 0) continue;

    const sortedPts = [...pts].sort(
      (a, b) => new Date(b.collectionDate).getTime() - new Date(a.collectionDate).getTime()
    );
    const latest = sortedPts[0];
    const verifiedCount = pts.filter(p => p.verificationStatus === 'verified').length;
    const resultNodeId = `result:${ind.id}`;

    nodes.push({
      id: resultNodeId,
      stage: 'results',
      entityType: 'result_summary',
      entityId: latest.id,
      title: `${ind.name}: ${latest.actualValue} ${ind.unitOfMeasure}`,
      subtitle: `${pts.length} records (${verifiedCount} verified) • Latest ${latest.collectionDate}`,
      badge: verifiedCount > 0 ? 'verified' : 'recorded',
      status: verifiedCount > 0 ? 'complete' : 'warning',
      rawRecord: { indicator: ind, latestDataPoint: latest, totalPoints: pts.length, verifiedCount },
      targetView: 'indicator_tracking_table'
    });

    addEdge(`indicator:${ind.id}`, resultNodeId, 'indicator_results');

    // Trace direct form -> submission -> datapoint edges where submissionId exists
    const linkedFormIdsForResult = new Set<string>();
    for (const pt of pts) {
      if (pt.submissionId && formBySubmissionId.has(pt.submissionId)) {
        linkedFormIdsForResult.add(formBySubmissionId.get(pt.submissionId)!);
      }
    }
    for (const fId of linkedFormIdsForResult) {
      if (nodes.some(n => n.id === `form:${fId}`)) {
        addEdge(`form:${fId}`, resultNodeId, 'submission_result');
      }
    }
  }

  // 6. Evaluations
  const resultNodeIds = nodes.filter(n => n.stage === 'results').map(n => n.id);
  for (const ev of evaluations) {
    const evNodeId = `eval:${ev.id}`;
    nodes.push({
      id: evNodeId,
      stage: 'evaluations',
      entityType: 'evaluation',
      entityId: ev.id,
      title: ev.title,
      subtitle: `${ev.type.toUpperCase()} • ${ev.status} • Lead: ${ev.leadEvaluator || 'TBD'}`,
      badge: ev.status,
      status: ev.status === 'completed' ? 'complete' : 'warning',
      rawRecord: ev,
      targetView: 'evaluation_management'
    });

    if (resultNodeIds.length > 0) {
      for (const rId of resultNodeIds.slice(0, 6)) {
        addEdge(rId, evNodeId, 'informs_evaluation');
      }
    } else {
      addEdge(projectNodeId, evNodeId, 'project_evaluation');
    }

    for (const act of mealActivities) {
      if (act.evaluationId === ev.id) {
        addEdge(`meal_activity:${act.id}`, evNodeId, 'evaluation_activity');
      }
    }
  }

  // 7. MEAL Reports
  for (const rep of reports) {
    const repNodeId = `report:${rep.id}`;
    nodes.push({
      id: repNodeId,
      stage: 'reports',
      entityType: 'meal_report',
      entityId: rep.id,
      title: rep.title,
      subtitle: `${rep.reportingPeriod} • ${rep.indicatorSnapshots.length} frozen indicators`,
      badge: rep.status,
      status: rep.status === 'approved' ? 'complete' : 'warning',
      rawRecord: rep,
      targetView: 'generate_report'
    });

    // Connect linked evaluations if evaluationIds exist
    if (rep.evaluationIds && rep.evaluationIds.length > 0) {
      for (const evId of rep.evaluationIds) {
        if (nodes.some(n => n.id === `eval:${evId}`)) {
          addEdge(`eval:${evId}`, repNodeId, 'report_cites_evaluation');
        }
      }
    } else if (evaluations.length > 0) {
      for (const ev of evaluations) {
        addEdge(`eval:${ev.id}`, repNodeId, 'project_evaluation_report');
      }
    }

    // Connect frozen indicator snapshots directly to matching result nodes
    for (const snap of rep.indicatorSnapshots || []) {
      const rId = `result:${snap.indicatorId}`;
      const iId = `indicator:${snap.indicatorId}`;
      if (nodes.some(n => n.id === rId)) {
        addEdge(rId, repNodeId, 'snapshot_result');
      } else if (nodes.some(n => n.id === iId)) {
        addEdge(iId, repNodeId, 'snapshot_indicator');
      }
    }
  }

  // Identify explicit schema requirements where fields might still be unpopulated or missing
  const schemaRequirements: string[] = [];
  if (objectives.length === 0) {
    schemaRequirements.push(
      'No normalised project objectives recorded yet (requires project_objectives migration & entries to connect Outcomes → Indicators).'
    );
  }
  if (forms.length > 0 && questionLinks.length === 0) {
    schemaRequirements.push(
      'No relational form_question_indicator_links rows recorded yet; using embedded question mappings if present.'
    );
  }

  return {
    projectId: project.id,
    nodes,
    edges,
    gaps,
    schemaRequirements,
    summary: {
      totalNodes: nodes.length,
      totalEdges: edges.length,
      totalGaps: gaps.length,
      indicatorsWithoutMethod: gaps.filter(g => g.category === 'indicator_without_collection_method').length,
      formsWithoutIndicator: gaps.filter(g => g.category === 'form_without_indicator').length,
      outcomesWithoutIndicator: gaps.filter(g => g.category === 'outcome_without_indicator').length,
      activitiesWithoutResponsibility: gaps.filter(g => g.category === 'activity_without_responsibility').length
    }
  };
}
