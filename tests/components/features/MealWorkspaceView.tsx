import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Project,
  Organisation,
  Indicator,
  DataPoint,
  CollectionForm,
  FormSubmission,
  Evaluation,
  RiskItem,
  SuccessStory,
  LessonLearned,
  MealReport,
  TheoryOfChangeFramework,
  LogFrameFramework,
  ResultsChainFramework,
  ProjectObjective,
  ObjectiveLevel,
  FormQuestionIndicatorLink,
  DataQualityAssessmentRecord,
  MealActivity,
  KoboFormLink,
  WorkspaceOverviewMetrics,
  FeatureViewType,
  ModalState,
  DocumentVersionEntityType,
  IndicatorStatus
} from '../../types';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import { calculateIndicatorMetrics } from '../../utils/mneUtils';
import Button from '../ui/Button';
import DocumentVersionHistoryDrawer from '../ui/DocumentVersionHistoryDrawer';
import MealActivityTrackerView from './MealActivityTrackerView';
import { PlusIcon, EditIcon, BriefcaseIcon, DocumentReportIcon, ChartBarIcon } from '../../constants';

export type WorkspaceSectionId =
  | 'overview'
  | 'objectives'
  | 'toc'
  | 'logframe'
  | 'results_chain'
  | 'indicators_pirs'
  | 'baselines_targets'
  | 'forms'
  | 'submissions'
  | 'dqa'
  | 'evaluations'
  | 'risks'
  | 'stories'
  | 'lessons'
  | 'reports'
  | 'activities';

const WORKSPACE_SECTIONS: Array<{ id: WorkspaceSectionId; number: number; label: string; group: string }> = [
  { id: 'overview', number: 1, label: 'Project Overview', group: 'Programme Design' },
  { id: 'objectives', number: 2, label: 'Project Objectives', group: 'Programme Design' },
  { id: 'toc', number: 3, label: 'Theory of Change', group: 'Programme Design' },
  { id: 'logframe', number: 4, label: 'Logical Framework', group: 'Programme Design' },
  { id: 'results_chain', number: 5, label: 'Results Chain', group: 'Programme Design' },
  { id: 'indicators_pirs', number: 6, label: 'Indicators & PIRS', group: 'Measurement' },
  { id: 'baselines_targets', number: 7, label: 'Baselines & Targets', group: 'Measurement' },
  { id: 'forms', number: 8, label: 'Data Collection Forms', group: 'Data & Quality' },
  { id: 'submissions', number: 9, label: 'Data Submissions', group: 'Data & Quality' },
  { id: 'dqa', number: 10, label: 'Data Quality Assessments', group: 'Data & Quality' },
  { id: 'evaluations', number: 11, label: 'Evaluations', group: 'Evidence & Learning' },
  { id: 'risks', number: 12, label: 'Risk Register', group: 'Evidence & Learning' },
  { id: 'stories', number: 13, label: 'Success Stories', group: 'Evidence & Learning' },
  { id: 'lessons', number: 14, label: 'Lessons Learned', group: 'Evidence & Learning' },
  { id: 'reports', number: 15, label: 'MEAL Reports', group: 'Outputs & Action' },
  { id: 'activities', number: 16, label: 'MEAL Activity Tracker', group: 'Outputs & Action' }
];

interface MealWorkspaceViewProps {
  organisation: Organisation | null;
  organisations?: Organisation[];
  projects: Project[];
  activeProject: Project | null;
  projectIndicators: Indicator[];
  projectDataPoints: DataPoint[];
  theoryOfChange: TheoryOfChangeFramework | null;
  logFrame: LogFrameFramework | null;
  resultsChain: ResultsChainFramework | null;
  successStories: SuccessStory[];
  lessonsLearned: LessonLearned[];
  onSelectProject: (projectId: string) => void;
  onNavigateView: (view: FeatureViewType | null, subParam?: any) => void;
  onOpenModal: (type: ModalState['type'], data?: any) => void;
  onOrganisationUpdated?: (org: Organisation) => void;
  onSwitchOrganisationPlatformAdmin?: (orgId: string) => void;
  onSaveTheoryOfChange?: (data: TheoryOfChangeFramework) => Promise<void>;
  onSaveLogFrame?: (data: LogFrameFramework) => Promise<void>;
  onSaveResultsChain?: (data: ResultsChainFramework) => Promise<void>;
  onEditIndicatorDirect?: (indicator: Indicator) => Promise<void>;
}

const RAG_BADGE: Record<string, string> = {
  [IndicatorStatus.ON_TRACK]: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  [IndicatorStatus.AT_RISK]: 'bg-amber-50 text-amber-800 border-amber-200',
  [IndicatorStatus.OFF_TRACK]: 'bg-rose-50 text-rose-800 border-rose-200',
  [IndicatorStatus.NO_DATA]: 'bg-neutral-100 text-neutral-600 border-neutral-200',
  [IndicatorStatus.NOT_APPLICABLE]: 'bg-neutral-100 text-neutral-600 border-neutral-200'
};

export const MealWorkspaceView: React.FC<MealWorkspaceViewProps> = ({
  organisation,
  organisations = [],
  projects,
  activeProject,
  projectIndicators,
  projectDataPoints,
  theoryOfChange,
  logFrame,
  resultsChain,
  successStories,
  lessonsLearned,
  onSelectProject,
  onNavigateView,
  onOpenModal,
  onOrganisationUpdated,
  onSwitchOrganisationPlatformAdmin,
  onSaveTheoryOfChange,
  onSaveLogFrame,
  onSaveResultsChain,
  onEditIndicatorDirect
}) => {
  const currentUser = accessControl.getCurrentUser();
  const isPlatformAdmin = currentUser.role === 'platform_admin';
  const canManageProjects = accessControl.canMutateProject(activeProject);
  const canManageIndicators = accessControl.canMutateIndicator();
  const canEditData = !accessControl.isReadOnly() && currentUser.role !== 'enumerator';
  const canAdminOrg = currentUser.role === 'org_admin' || currentUser.role === 'platform_admin' || currentUser.role === 'meal_officer';

  const [workspaceMode, setWorkspaceMode] = useState<'organisation' | 'project'>(
    activeProject ? 'project' : 'organisation'
  );
  const [activeSection, setActiveSection] = useState<WorkspaceSectionId>('overview');

  // Organisation Workspace State
  const [orgMetrics, setOrgMetrics] = useState<WorkspaceOverviewMetrics | null>(null);
  const [orgOverdueActivities, setOrgOverdueActivities] = useState<MealActivity[]>([]);
  const [orgSummaryLoading, setOrgSummaryLoading] = useState(false);
  const [orgSummaryError, setOrgSummaryError] = useState<string | null>(null);
  const [orgPortfolioIndicators, setOrgPortfolioIndicators] = useState<Indicator[]>([]);
  const [orgPortfolioDataPoints, setOrgPortfolioDataPoints] = useState<DataPoint[]>([]);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoNotice, setLogoNotice] = useState<string | null>(null);

  // Project Workspace Live Section State (Zero Duplicate Entities)
  const [projLoading, setProjLoading] = useState(false);
  const [projError, setProjError] = useState<string | null>(null);
  const [objectives, setObjectives] = useState<ProjectObjective[]>([]);
  const [objectivesMigrationNotice, setObjectivesMigrationNotice] = useState<string | null>(null);
  const [forms, setForms] = useState<CollectionForm[]>([]);
  const [questionLinks, setQuestionLinks] = useState<FormQuestionIndicatorLink[]>([]);
  const [koboFormLinks, setKoboFormLinks] = useState<KoboFormLink[]>([]);
  const [submissionCounts, setSubmissionCounts] = useState<Record<string, number>>({});
  const [submissions, setSubmissions] = useState<FormSubmission[]>([]);
  const [submissionsTotal, setSubmissionsTotal] = useState(0);
  const [dqaRecords, setDqaRecords] = useState<DataQualityAssessmentRecord[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [risks, setRisks] = useState<RiskItem[]>([]);
  const [reports, setReports] = useState<MealReport[]>([]);

  // Objective modal state
  const [objModalOpen, setObjModalOpen] = useState(false);
  const [editingObjectiveId, setEditingObjectiveId] = useState<string | null>(null);
  const [objLevel, setObjLevel] = useState<ObjectiveLevel>('outcome');
  const [objCode, setObjCode] = useState('');
  const [objTitle, setObjTitle] = useState('');
  const [objDesc, setObjDesc] = useState('');
  const [objParentId, setObjParentId] = useState('');
  const [objResponsible, setObjResponsible] = useState('');
  const [objError, setObjError] = useState<string | null>(null);
  const [objSaving, setObjSaving] = useState(false);

  // DQA finding create modal
  const [dqaModalOpen, setDqaModalOpen] = useState(false);
  const [dqaIndicatorId, setDqaIndicatorId] = useState('');
  const [dqaCheckType, setDqaCheckType] = useState('spot_check');
  const [dqaSeverity, setDqaSeverity] = useState<'warning' | 'error'>('warning');
  const [dqaFindings, setDqaFindings] = useState('');
  const [dqaSaving, setDqaSaving] = useState(false);

  // Version History Drawer state
  const [versionDrawer, setVersionDrawer] = useState<{
    isOpen: boolean;
    entityType: DocumentVersionEntityType;
    entityId: string;
    entityTitle: string;
    liveSnapshot: Record<string, any> | null;
    canRestore: boolean;
    onRestore?: (snap: Record<string, any>) => Promise<boolean>;
  }>({
    isOpen: false,
    entityType: 'indicator',
    entityId: '',
    entityTitle: '',
    liveSnapshot: null,
    canRestore: false
  });

  // Respect project-level permissions: accessible projects within org
  const permittedProjects = useMemo(() => {
    return projects.filter(p => accessControl.canAccessProject(p));
  }, [projects]);

  useEffect(() => {
    if (activeProject && workspaceMode === 'project' && !accessControl.canAccessProject(activeProject)) {
      setWorkspaceMode('organisation');
    }
  }, [activeProject, workspaceMode]);

  // Load Organisation Workspace live aggregates
  const loadOrganisationWorkspace = useCallback(async () => {
    const targetOrgId = organisation?.id || currentUser.organisationId;
    if (!targetOrgId) return;
    setOrgSummaryLoading(true);
    setOrgSummaryError(null);
    try {
      const restrictedIds =
        currentUser.role !== 'platform_admin' &&
        currentUser.role !== 'org_admin' &&
        currentUser.role !== 'meal_officer' &&
        currentUser.activeProjectIds.length > 0
          ? currentUser.activeProjectIds
          : undefined;

      const res = await mealApiClient.getOrganisationWorkspaceOverview(targetOrgId, restrictedIds);
      if (!res.success || !res.data) {
        setOrgSummaryError(res.error || 'Failed to load organisation workspace metrics.');
        return;
      }
      setOrgMetrics(res.data.metrics);
      setOrgOverdueActivities(res.data.overdueActivitiesList);

      const projIds = res.data.projects.map(p => p.id);
      if (projIds.length > 0) {
        const indRes = await mealApiClient.getIndicatorsPage({ projectIds: projIds, page: 1, pageSize: 200 });
        if (indRes.success && indRes.data) {
          setOrgPortfolioIndicators(indRes.data.items);
          const indIds = indRes.data.items.map(i => i.id);
          if (indIds.length > 0) {
            const dpRes = await mealApiClient.getBoundedDataPointsForIndicators(indIds, 50);
            if (dpRes.success && dpRes.data) {
              setOrgPortfolioDataPoints(dpRes.data);
            }
          }
        }
      }
    } catch (e: any) {
      setOrgSummaryError(e?.message || 'Error loading organisation overview.');
    } finally {
      setOrgSummaryLoading(false);
    }
  }, [organisation?.id, currentUser]);

  useEffect(() => {
    if (workspaceMode === 'organisation') {
      loadOrganisationWorkspace();
    }
  }, [workspaceMode, loadOrganisationWorkspace]);

  // Load Project Workspace 16 sections live from Supabase
  const loadProjectWorkspaceData = useCallback(async () => {
    if (!activeProject?.id) return;
    setProjLoading(true);
    setProjError(null);
    setObjectivesMigrationNotice(null);
    try {
      const [
        objRes,
        formsRes,
        fqLinksRes,
        koboFormsRes,
        subCountRes,
        subsRes,
        dqaRes,
        evalRes,
        riskRes,
        repRes
      ] = await Promise.all([
        mealApiClient.getProjectObjectives(activeProject.id),
        mealApiClient.getCollectionForms(activeProject.id),
        mealApiClient.getFormQuestionIndicatorLinks({ projectId: activeProject.id }),
        mealApiClient.getKoboFormLinks({ projectId: activeProject.id }),
        mealApiClient.getCollectionFormSubmissionCounts(activeProject.id),
        mealApiClient.getFormSubmissionsPage({ projectId: activeProject.id, page: 1, pageSize: 25 }),
        mealApiClient.getDataQualityAssessments(activeProject.id),
        mealApiClient.getEvaluations(activeProject.id),
        mealApiClient.getRiskItems(activeProject.id),
        mealApiClient.getMealReports(activeProject.id)
      ]);

      if (objRes.success) setObjectives(objRes.data || []);
      else if (objRes.error?.includes('V2 migration')) setObjectivesMigrationNotice(objRes.error);

      if (formsRes.success) setForms(formsRes.data || []);
      if (fqLinksRes.success) setQuestionLinks(fqLinksRes.data || []);
      if (koboFormsRes.success) setKoboFormLinks(koboFormsRes.data || []);
      if (subCountRes.success) setSubmissionCounts(subCountRes.data || {});
      if (subsRes.success && subsRes.data) {
        setSubmissions(subsRes.data.items);
        setSubmissionsTotal(subsRes.data.totalCount);
      }
      if (dqaRes.success) setDqaRecords(dqaRes.data || []);
      if (evalRes.success) setEvaluations(evalRes.data || []);
      if (riskRes.success) setRisks(riskRes.data || []);
      if (repRes.success) setReports(repRes.data || []);
    } catch (e: any) {
      setProjError(e?.message || 'Failed to synchronize project workspace data.');
    } finally {
      setProjLoading(false);
    }
  }, [activeProject?.id]);

  useEffect(() => {
    if (workspaceMode === 'project' && activeProject?.id) {
      loadProjectWorkspaceData();
    }
  }, [workspaceMode, activeProject?.id, loadProjectWorkspaceData]);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !organisation?.id) return;
    setLogoUploading(true);
    setLogoNotice(null);
    const res = await mealApiClient.uploadOrganisationLogo(organisation.id, file);
    setLogoUploading(false);
    if (!res.success || !res.data) {
      setLogoNotice(res.error || 'Failed to upload logo.');
      return;
    }
    setLogoNotice('Organisation logo updated in Supabase Storage.');
    if (onOrganisationUpdated) {
      onOrganisationUpdated({ ...organisation, logoUrl: res.data });
    }
  };

  // Objectives CRUD
  const openObjectiveModal = (obj?: ProjectObjective) => {
    if (obj) {
      setEditingObjectiveId(obj.id);
      setObjLevel(obj.level);
      setObjCode(obj.code || '');
      setObjTitle(obj.title);
      setObjDesc(obj.description || '');
      setObjParentId(obj.parentObjectiveId || '');
      setObjResponsible(obj.responsibleUser || '');
    } else {
      setEditingObjectiveId(null);
      setObjLevel('outcome');
      setObjCode('');
      setObjTitle('');
      setObjDesc('');
      setObjParentId('');
      setObjResponsible('');
    }
    setObjError(null);
    setObjModalOpen(true);
  };

  const handleSaveObjective = async () => {
    if (!activeProject || !objTitle.trim()) {
      setObjError('Objective title is required.');
      return;
    }
    setObjSaving(true);
    setObjError(null);
    const record: ProjectObjective = {
      id: editingObjectiveId || `obj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      projectId: activeProject.id,
      parentObjectiveId: objParentId || undefined,
      level: objLevel,
      code: objCode.trim() || undefined,
      title: objTitle.trim(),
      description: objDesc.trim(),
      responsibleUser: objResponsible.trim() || undefined,
      orderIndex: objectives.length
    };
    const res = await mealApiClient.saveProjectObjective(record);
    setObjSaving(false);
    if (!res.success) {
      setObjError(res.error || 'Failed to save objective.');
      return;
    }
    setObjModalOpen(false);
    await loadProjectWorkspaceData();
  };

  const handleDeleteObjective = async (id: string) => {
    const res = await mealApiClient.deleteProjectObjective(id);
    if (res.success) {
      await loadProjectWorkspaceData();
    } else {
      setProjError(res.error || 'Failed to delete objective.');
    }
  };

  const handleCreateDqaFinding = async () => {
    if (!activeProject || !dqaFindings.trim()) return;
    setDqaSaving(true);
    const rec: DataQualityAssessmentRecord = {
      id: `dqa_${Date.now()}`,
      projectId: activeProject.id,
      indicatorId: dqaIndicatorId || undefined,
      checkType: dqaCheckType,
      severity: dqaSeverity,
      status: 'flagged',
      findings: dqaFindings.trim(),
      reviewedBy: currentUser.name,
      reviewedAt: new Date().toISOString()
    };
    const res = await mealApiClient.saveDataQualityAssessment(rec);
    setDqaSaving(false);
    if (!res.success) {
      setProjError(res.error || 'Failed to save DQA finding.');
      return;
    }
    setDqaModalOpen(false);
    setDqaFindings('');
    await loadProjectWorkspaceData();
  };

  const handleUpdateDqaStatus = async (rec: DataQualityAssessmentRecord, status: DataQualityAssessmentRecord['status']) => {
    const updated: DataQualityAssessmentRecord = {
      ...rec,
      status,
      reviewedBy: currentUser.name,
      reviewedAt: new Date().toISOString()
    };
    const res = await mealApiClient.saveDataQualityAssessment(updated);
    if (res.success) {
      setDqaRecords(prev => prev.map(r => (r.id === rec.id ? updated : r)));
    }
  };

  const openVersionDrawer = (params: {
    entityType: DocumentVersionEntityType;
    entityId: string;
    entityTitle: string;
    liveSnapshot: Record<string, any> | null;
    canRestore: boolean;
    onRestore?: (snap: Record<string, any>) => Promise<boolean>;
  }) => {
    setVersionDrawer({ isOpen: true, ...params });
  };

  // Compute live RAG map for active project indicators
  const indicatorMetricsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof calculateIndicatorMetrics>>();
    for (const ind of projectIndicators) {
      const pts = projectDataPoints
        .filter(dp => dp.indicatorId === ind.id)
        .sort((a, b) => new Date(b.collectionDate).getTime() - new Date(a.collectionDate).getTime());
      map.set(ind.id, calculateIndicatorMetrics(ind, pts[0]));
    }
    return map;
  }, [projectIndicators, projectDataPoints]);

  // Helper: empty state card
  const renderEmptyState = (title: string, description: string, actionLabel?: string, onAction?: () => void) => (
    <div className="bg-white border border-neutral-200 rounded-md p-8 text-center space-y-2">
      <p className="text-sm font-semibold text-neutral-800">{title}</p>
      <p className="text-xs text-neutral-500 max-w-md mx-auto">{description}</p>
      {actionLabel && onAction && (
        <div className="pt-2">
          <Button size="sm" onClick={onAction} leftIcon={<PlusIcon />}>{actionLabel}</Button>
        </div>
      )}
    </div>
  );

  // Render active Project Workspace Section (1 to 16)
  const renderProjectSection = () => {
    if (!activeProject) {
      return renderEmptyState(
        'No Project Selected',
        'Select a project from the project switcher above or return to Organisation Workspace to pick an active programme.'
      );
    }

    if (projLoading) {
      return (
        <div className="bg-white border border-neutral-200 rounded-md p-10 text-center text-xs text-neutral-500">
          Retrieving live records for {activeProject.name} from Supabase...
        </div>
      );
    }

    switch (activeSection) {
      case 'overview':
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-5 flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1 max-w-2xl">
                <div className="flex items-center gap-2 text-xs font-mono text-neutral-500">
                  <span>{activeProject.code || activeProject.id}</span>
                  <span>·</span>
                  <span>{activeProject.status || 'Active'}</span>
                </div>
                <h3 className="text-lg font-bold text-neutral-900">{activeProject.name}</h3>
                <p className="text-xs text-neutral-600 leading-relaxed">
                  {activeProject.description || 'No project narrative recorded.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button size="sm" variant="secondary" onClick={() => onNavigateView('data_period_tracking')}>
                  Period Tracking
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onNavigateView('datasets_workspace')}>
                  Datasets (CSV)
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onNavigateView('analysis_stats')}>
                  Statistical Analysis
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onNavigateView('programme_flow_map')}>
                  Programme Flow Map
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onNavigateView('pdf_studio')}>
                  Export Dossier PDF
                </Button>
                {canManageProjects && (
                  <Button size="sm" onClick={() => onOpenModal('EDIT_PROJECT_DETAILS', activeProject)} leftIcon={<EditIcon />}>
                    Edit Project
                  </Button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="bg-white border border-neutral-200 rounded-md p-3.5">
                <span className="text-[11px] uppercase text-neutral-500 font-semibold block">Implementation Period</span>
                <span className="text-xs font-mono font-semibold text-neutral-900 mt-1 block">
                  {activeProject.startDate} → {activeProject.endDate}
                </span>
              </div>
              <div className="bg-white border border-neutral-200 rounded-md p-3.5">
                <span className="text-[11px] uppercase text-neutral-500 font-semibold block">Sector & Location</span>
                <span className="text-xs font-semibold text-neutral-900 mt-1 block">
                  {activeProject.sector || 'Multi-sector'} · {activeProject.location || 'Unspecified'}
                </span>
              </div>
              <div className="bg-white border border-neutral-200 rounded-md p-3.5">
                <span className="text-[11px] uppercase text-neutral-500 font-semibold block">Budget</span>
                <span className="text-sm font-mono tabular-nums font-bold text-neutral-900 mt-1 block">
                  {activeProject.budget !== undefined
                    ? `${activeProject.currency || 'USD'} ${activeProject.budget.toLocaleString()}`
                    : 'Not specified'}
                </span>
              </div>
              <div className="bg-white border border-neutral-200 rounded-md p-3.5">
                <span className="text-[11px] uppercase text-neutral-500 font-semibold block">Programme Lead</span>
                <span className="text-xs font-semibold text-neutral-900 mt-1 block">
                  {activeProject.managerName || 'Unassigned'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: 'Objectives', val: objectives.length, target: 'objectives' as WorkspaceSectionId },
                { label: 'Indicators', val: projectIndicators.length, target: 'indicators_pirs' as WorkspaceSectionId },
                { label: 'Data Forms', val: forms.length, target: 'forms' as WorkspaceSectionId },
                { label: 'Submissions', val: submissionsTotal, target: 'submissions' as WorkspaceSectionId },
                { label: 'DQA Findings', val: dqaRecords.length, target: 'dqa' as WorkspaceSectionId },
                { label: 'Evaluations', val: evaluations.length, target: 'evaluations' as WorkspaceSectionId },
                { label: 'Active Risks', val: risks.filter(r => r.status === 'active').length, target: 'risks' as WorkspaceSectionId },
                { label: 'MEAL Reports', val: reports.length, target: 'reports' as WorkspaceSectionId }
              ].map(item => (
                <button
                  key={item.label}
                  onClick={() => setActiveSection(item.target)}
                  className="bg-white border border-neutral-200 hover:border-primary-300 rounded-md p-3 text-left transition cursor-pointer"
                >
                  <span className="text-[11px] font-medium text-neutral-500 block">{item.label}</span>
                  <span className="text-xl font-bold font-mono tabular-nums text-neutral-900 mt-0.5 block">{item.val}</span>
                </button>
              ))}
            </div>
          </div>
        );

      case 'objectives':
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Structured Project Objectives Hierarchy</h3>
                <p className="text-xs text-neutral-500">
                  Link Goal, Impact, Outcomes, Outputs, and Activities with responsible owners for live Flow Map traceability.
                </p>
              </div>
              {canManageIndicators && (
                <Button size="sm" onClick={() => openObjectiveModal()} leftIcon={<PlusIcon />}>
                  Add Objective
                </Button>
              )}
            </div>

            {objectivesMigrationNotice && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-900">
                {objectivesMigrationNotice}
              </div>
            )}

            {objectives.length === 0 ? (
              renderEmptyState(
                'No structured objectives defined yet',
                'Create Goals, Outcomes, Outputs, and Activities to anchor your indicators and trace accountability in the Programme Flow Map.',
                canManageIndicators ? 'Create First Objective' : undefined,
                canManageIndicators ? () => openObjectiveModal() : undefined
              )
            ) : (
              <div className="bg-white border border-neutral-200 rounded-md overflow-hidden">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-neutral-50 text-neutral-600 uppercase text-[11px] border-b border-neutral-200">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Level / Code</th>
                      <th className="py-2.5 px-3 font-semibold">Objective Statement</th>
                      <th className="py-2.5 px-3 font-semibold">Parent Node</th>
                      <th className="py-2.5 px-3 font-semibold">Responsible Owner</th>
                      <th className="py-2.5 px-3 font-semibold">Linked Indicators</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {objectives.map(obj => {
                      const parent = objectives.find(o => o.id === obj.parentObjectiveId);
                      const linkedInds = projectIndicators.filter(i => i.objectiveId === obj.id);
                      return (
                        <tr key={obj.id} className="hover:bg-neutral-50">
                          <td className="py-2.5 px-3 align-top font-mono">
                            <span className="uppercase font-bold text-primary-700">{obj.level}</span>
                            {obj.code && <span className="text-neutral-500 ml-1.5">({obj.code})</span>}
                          </td>
                          <td className="py-2.5 px-3 align-top">
                            <div className="font-semibold text-neutral-900">{obj.title}</div>
                            {obj.description && <div className="text-neutral-500 mt-0.5">{obj.description}</div>}
                          </td>
                          <td className="py-2.5 px-3 align-top text-neutral-600">
                            {parent ? `${parent.code || parent.level}: ${parent.title}` : '—'}
                          </td>
                          <td className="py-2.5 px-3 align-top text-neutral-800">{obj.responsibleUser || 'Unassigned'}</td>
                          <td className="py-2.5 px-3 align-top font-mono tabular-nums">{linkedInds.length}</td>
                          <td className="py-2.5 px-3 align-top text-right whitespace-nowrap">
                            {canManageIndicators && (
                              <div className="inline-flex gap-1">
                                <Button size="sm" variant="ghost" onClick={() => openObjectiveModal(obj)}>Edit</Button>
                                <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => handleDeleteObjective(obj.id)}>Delete</Button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );

      case 'toc': {
        const hasToc = Boolean(
          theoryOfChange &&
            (theoryOfChange.impact || theoryOfChange.outcomes || theoryOfChange.outputs || theoryOfChange.activities || theoryOfChange.inputs)
        );
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Theory of Change</h3>
                <p className="text-xs text-neutral-500">
                  Last Updated: {theoryOfChange?.lastUpdated ? new Date(theoryOfChange.lastUpdated).toLocaleString() : 'Not saved yet'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    openVersionDrawer({
                      entityType: 'theory_of_change',
                      entityId: theoryOfChange?.id || `toc_${activeProject.id}`,
                      entityTitle: `${activeProject.name} — Theory of Change`,
                      liveSnapshot: theoryOfChange,
                      canRestore: canManageIndicators,
                      onRestore: async snap => {
                        if (!onSaveTheoryOfChange) return false;
                        await onSaveTheoryOfChange({ ...snap, projectId: activeProject.id } as TheoryOfChangeFramework);
                        return true;
                      }
                    })
                  }
                >
                  Version History
                </Button>
                <Button size="sm" onClick={() => onNavigateView('toc_designer')}>
                  Open & Edit ToC
                </Button>
              </div>
            </div>
            {!hasToc ? (
              renderEmptyState(
                'Theory of Change not yet documented',
                'Open the Theory of Change editor to define Inputs, Activities, Outputs, Outcomes, Impact, and critical assumptions.',
                'Edit Theory of Change',
                () => onNavigateView('toc_designer')
              )
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  { title: 'Inputs & Resources', text: theoryOfChange?.inputs },
                  { title: 'Key Activities', text: theoryOfChange?.activities },
                  { title: 'Deliverables / Outputs', text: theoryOfChange?.outputs },
                  { title: 'Outcomes', text: theoryOfChange?.outcomes },
                  { title: 'Long-Term Impact', text: theoryOfChange?.impact },
                  { title: 'Causal Assumptions', text: theoryOfChange?.assumptions }
                ].map(block => (
                  <div key={block.title} className="bg-white border border-neutral-200 rounded-md p-3.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-600 mb-2">{block.title}</h4>
                    <p className="text-xs text-neutral-700 whitespace-pre-line">{block.text || '—'}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      }

      case 'logframe': {
        const hasLf = Boolean(
          logFrame && (logFrame.goal || logFrame.outcomes || logFrame.outputs || logFrame.activities)
        );
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Logical Framework (LogFrame Matrix)</h3>
                <p className="text-xs text-neutral-500">
                  Last Updated: {logFrame?.lastUpdated ? new Date(logFrame.lastUpdated).toLocaleString() : 'Not saved yet'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    openVersionDrawer({
                      entityType: 'logical_framework',
                      entityId: logFrame?.id || `lf_${activeProject.id}`,
                      entityTitle: `${activeProject.name} — Logical Framework`,
                      liveSnapshot: logFrame,
                      canRestore: canManageIndicators,
                      onRestore: async snap => {
                        if (!onSaveLogFrame) return false;
                        await onSaveLogFrame({ ...snap, projectId: activeProject.id } as LogFrameFramework);
                        return true;
                      }
                    })
                  }
                >
                  Version History
                </Button>
                <Button size="sm" onClick={() => onNavigateView('logframe_designer')}>
                  Open & Edit LogFrame
                </Button>
              </div>
            </div>
            {!hasLf ? (
              renderEmptyState(
                'Logical Framework not yet configured',
                'Define hierarchy narratives, objectively verifiable indicators, means of verification, and assumptions.',
                'Open LogFrame Designer',
                () => onNavigateView('logframe_designer')
              )
            ) : (
              <div className="bg-white border border-neutral-200 rounded-md overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse min-w-[700px]">
                  <thead className="bg-neutral-50 text-neutral-600 uppercase text-[11px] border-b border-neutral-200">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Level</th>
                      <th className="py-2.5 px-3 font-semibold">Narrative</th>
                      <th className="py-2.5 px-3 font-semibold">Indicators (OVIs)</th>
                      <th className="py-2.5 px-3 font-semibold">Means of Verification</th>
                      <th className="py-2.5 px-3 font-semibold">Assumptions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    <tr>
                      <td className="py-2.5 px-3 font-bold text-neutral-900">Goal</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.goal || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.goalIndicators || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.goalMov || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.goalAssumptions || '—'}</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-bold text-neutral-900">Outcomes</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.outcomes || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.outcomeIndicators || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.outcomeMov || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.outcomeAssumptions || '—'}</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-bold text-neutral-900">Outputs</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.outputs || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.outputIndicators || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.outputMov || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.outputAssumptions || '—'}</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-bold text-neutral-900">Activities</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.activities || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.activityIndicators || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.activityMov || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-pre-line">{logFrame?.activityAssumptions || '—'}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      }

      case 'results_chain': {
        const hasRc = Boolean(
          resultsChain &&
            (resultsChain.inputs || resultsChain.activities || resultsChain.outputs || resultsChain.shortTermOutcomes || resultsChain.longTermImpact)
        );
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Results Chain</h3>
                <p className="text-xs text-neutral-500">
                  Last Updated: {resultsChain?.lastUpdated ? new Date(resultsChain.lastUpdated).toLocaleString() : 'Not saved yet'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    openVersionDrawer({
                      entityType: 'results_chain',
                      entityId: resultsChain?.id || `rc_${activeProject.id}`,
                      entityTitle: `${activeProject.name} — Results Chain`,
                      liveSnapshot: resultsChain,
                      canRestore: canManageIndicators,
                      onRestore: async snap => {
                        if (!onSaveResultsChain) return false;
                        await onSaveResultsChain({ ...snap, projectId: activeProject.id } as ResultsChainFramework);
                        return true;
                      }
                    })
                  }
                >
                  Version History
                </Button>
                <Button size="sm" onClick={() => onNavigateView('results_framework_designer')}>
                  Open & Edit Results Chain
                </Button>
              </div>
            </div>
            {!hasRc ? (
              renderEmptyState(
                'Results Chain not yet created',
                'Open the Results Chain editor to document Inputs, Activities, Outputs, Short/Medium-Term Outcomes, and Long-Term Impact.',
                'Open Results Chain Editor',
                () => onNavigateView('results_framework_designer')
              )
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  { title: 'Inputs', text: resultsChain?.inputs },
                  { title: 'Activities', text: resultsChain?.activities },
                  { title: 'Outputs', text: resultsChain?.outputs },
                  { title: 'Short-Term Outcomes', text: resultsChain?.shortTermOutcomes },
                  { title: 'Medium-Term Outcomes', text: resultsChain?.mediumTermOutcomes },
                  { title: 'Long-Term Impact', text: resultsChain?.longTermImpact }
                ].map(item => (
                  <div key={item.title} className="bg-white border border-neutral-200 rounded-md p-3.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-600 mb-2">{item.title}</h4>
                    <p className="text-xs text-neutral-700 whitespace-pre-line">{item.text || '—'}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      }

      case 'indicators_pirs':
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Indicators & Indicator Reference Sheets (PIRS)</h3>
                <p className="text-xs text-neutral-500">
                  Live Supabase indicators linked to objectives, data collection methods, thresholds, and revision history.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => onNavigateView('pirs_templates')}>
                  PIRS Templates
                </Button>
                {canManageIndicators && (
                  <Button size="sm" onClick={() => onOpenModal('ADD_INDICATOR')} leftIcon={<PlusIcon />}>
                    Add Indicator
                  </Button>
                )}
              </div>
            </div>

            {projectIndicators.length === 0 ? (
              renderEmptyState(
                'No indicators registered for this project',
                'Create measurable indicators with definitions, thresholds, frequency, and collection methods.',
                canManageIndicators ? 'Add First Indicator' : undefined,
                canManageIndicators ? () => onOpenModal('ADD_INDICATOR') : undefined
              )
            ) : (
              <div className="bg-white border border-neutral-200 rounded-md overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-neutral-50 text-neutral-600 uppercase text-[11px] border-b border-neutral-200">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Code & Indicator</th>
                      <th className="py-2.5 px-3 font-semibold">Level / Collection Method</th>
                      <th className="py-2.5 px-3 font-semibold">Target</th>
                      <th className="py-2.5 px-3 font-semibold">RAG Status</th>
                      <th className="py-2.5 px-3 font-semibold">Responsible</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {projectIndicators.map(ind => {
                      const m = indicatorMetricsMap.get(ind.id);
                      const status = m?.status || IndicatorStatus.NO_DATA;
                      const linkedFormsCount = new Set(questionLinks.filter(q => q.indicatorId === ind.id).map(q => q.formId)).size;
                      return (
                        <tr key={ind.id} className="hover:bg-neutral-50">
                          <td className="py-2.5 px-3 align-top">
                            <div className="font-semibold text-neutral-900">
                              {ind.code ? <span className="font-mono text-primary-700 mr-1.5">{ind.code}</span> : null}
                              {ind.name}
                            </div>
                            <div className="text-[11px] text-neutral-500 mt-0.5 line-clamp-1">{ind.description}</div>
                          </td>
                          <td className="py-2.5 px-3 align-top">
                            <div className="text-neutral-800 capitalize">{ind.frameworkLevel || 'Unlinked level'}</div>
                            <div className="text-[11px] text-neutral-500">
                              {ind.collectionMethod || (linkedFormsCount > 0 ? `${linkedFormsCount} linked form(s)` : 'No method recorded')}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 align-top font-mono tabular-nums">
                            {ind.targetValue} {ind.unitOfMeasure}
                          </td>
                          <td className="py-2.5 px-3 align-top">
                            <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${RAG_BADGE[status] || RAG_BADGE[IndicatorStatus.NO_DATA]}`}>
                              {status}
                              {m?.achievementPercentage !== null && m?.achievementPercentage !== undefined
                                ? ` (${m.achievementPercentage.toFixed(1)}%)`
                                : ''}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 align-top text-neutral-700">{ind.responsibleOfficer || 'Unassigned'}</td>
                          <td className="py-2.5 px-3 align-top text-right whitespace-nowrap">
                            <div className="inline-flex gap-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  openVersionDrawer({
                                    entityType: 'indicator',
                                    entityId: ind.id,
                                    entityTitle: ind.name,
                                    liveSnapshot: ind,
                                    canRestore: canManageIndicators,
                                    onRestore: async snap => {
                                      if (!onEditIndicatorDirect) return false;
                                      await onEditIndicatorDirect({ ...snap, id: ind.id, projectId: activeProject.id } as Indicator);
                                      return true;
                                    }
                                  })
                                }
                              >
                                History
                              </Button>
                              {canManageIndicators && (
                                <Button size="sm" variant="ghost" onClick={() => onOpenModal('EDIT_INDICATOR', ind)}>
                                  Edit / PIRS
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );

      case 'baselines_targets':
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Baselines, Verified Actuals & Targets</h3>
                <p className="text-xs text-neutral-500">
                  Live variance and achievement computed directly from persisted indicator thresholds and latest Supabase data points.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="primary" onClick={() => onNavigateView('data_period_tracking')}>
                  Open Period Grid (Q1 vs Q2)
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onNavigateView('datasets_workspace')}>
                  Datasets &amp; Pre/Post
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onNavigateView('indicator_tracking_table')}>
                  Open Full Tracking Table
                </Button>
              </div>
            </div>
            {projectIndicators.length === 0 ? (
              renderEmptyState('No indicators to track baselines and targets', 'Add indicators first to capture baseline dates, values, and targets.')
            ) : (
              <div className="bg-white border border-neutral-200 rounded-md overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-neutral-50 text-neutral-600 uppercase text-[11px] border-b border-neutral-200">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Indicator</th>
                      <th className="py-2.5 px-3 font-semibold">Baseline Value & Date</th>
                      <th className="py-2.5 px-3 font-semibold">Latest Actual</th>
                      <th className="py-2.5 px-3 font-semibold">Target ({`Period`})</th>
                      <th className="py-2.5 px-3 font-semibold">Achievement</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {projectIndicators.map(ind => {
                      const m = indicatorMetricsMap.get(ind.id);
                      const pts = projectDataPoints
                        .filter(dp => dp.indicatorId === ind.id)
                        .sort((a, b) => new Date(b.collectionDate).getTime() - new Date(a.collectionDate).getTime());
                      const latest = pts[0];
                      return (
                        <tr key={ind.id} className="hover:bg-neutral-50">
                          <td className="py-2.5 px-3 font-semibold text-neutral-900">{ind.name}</td>
                          <td className="py-2.5 px-3 font-mono tabular-nums">
                            {ind.baselineValue ?? 0} {ind.unitOfMeasure}
                            {ind.baselineDate && <span className="text-neutral-500 ml-1.5">({ind.baselineDate})</span>}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-neutral-900">
                            {latest ? `${latest.actualValue} (${latest.collectionDate})` : 'No data'}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums">
                            {ind.targetValue} {ind.unitOfMeasure} ({ind.targetPeriod || 'cumulative'})
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums">
                            {m?.achievementPercentage !== null && m?.achievementPercentage !== undefined ? `${m.achievementPercentage.toFixed(1)}%` : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {!accessControl.isReadOnly() && (
                              <Button size="sm" variant="ghost" onClick={() => onOpenModal('ADD_DATA_POINT', { indicator: ind })}>
                                Record Actual
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );

      case 'forms':
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Data Collection Forms & Kobo Links</h3>
                <p className="text-xs text-neutral-500">
                  Registered questionnaires, question-to-indicator mappings, and KoboToolbox deployment status.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => onNavigateView('kobo_integration')}>
                  Kobo Integration
                </Button>
                <Button size="sm" onClick={() => onNavigateView('form_builder')}>
                  Open Form Builder
                </Button>
              </div>
            </div>
            {forms.length === 0 ? (
              renderEmptyState(
                'No data collection forms created',
                'Design a native form or import an XLSForm / KoboToolbox questionnaire linked to your project indicators.',
                'Open Form Builder',
                () => onNavigateView('form_builder')
              )
            ) : (
              <div className="bg-white border border-neutral-200 rounded-md overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-neutral-50 text-neutral-600 uppercase text-[11px] border-b border-neutral-200">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Form Title</th>
                      <th className="py-2.5 px-3 font-semibold">Questions</th>
                      <th className="py-2.5 px-3 font-semibold">Indicator Links</th>
                      <th className="py-2.5 px-3 font-semibold">Submissions</th>
                      <th className="py-2.5 px-3 font-semibold">Kobo Status</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {forms.map(form => {
                      const mappedCount = questionLinks.filter(l => l.formId === form.id).length || form.fields.filter(f => f.mappedIndicatorId).length;
                      const koboLink = koboFormLinks.find(k => k.formId === form.id);
                      const count = submissionCounts[form.id] || 0;
                      return (
                        <tr key={form.id} className="hover:bg-neutral-50">
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-neutral-900">{form.title}</div>
                            <div className="text-[11px] text-neutral-500">v{form.version} · {form.status}</div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums">{form.fields.length}</td>
                          <td className="py-2.5 px-3 font-mono tabular-nums">
                            {mappedCount > 0 ? `${mappedCount} linked` : <span className="text-amber-700 font-semibold">Unlinked</span>}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums">{count}</td>
                          <td className="py-2.5 px-3">
                            {koboLink ? (
                              <span className="font-mono text-[11px] text-emerald-700 font-semibold">
                                {koboLink.deploymentStatus} ({koboLink.koboAssetUid})
                              </span>
                            ) : (
                              <span className="text-neutral-500">Native only</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex gap-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  openVersionDrawer({
                                    entityType: 'collection_form',
                                    entityId: form.id,
                                    entityTitle: form.title,
                                    liveSnapshot: form,
                                    canRestore: canEditData,
                                    onRestore: async snap => {
                                      const res = await mealApiClient.saveCollectionForm({ ...snap, id: form.id, projectId: activeProject.id } as CollectionForm);
                                      if (res.success) await loadProjectWorkspaceData();
                                      return res.success;
                                    }
                                  })
                                }
                              >
                                History
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => onNavigateView('form_builder')}>
                                Edit Form
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );

      case 'submissions':
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Data Submissions ({submissionsTotal})</h3>
                <p className="text-xs text-neutral-500">
                  Latest field records awaiting review, verification, or synced from KoboToolbox.
                </p>
              </div>
              <Button size="sm" onClick={() => onNavigateView('form_submissions')}>
                Open Verification Queue
              </Button>
            </div>
            {submissions.length === 0 ? (
              renderEmptyState(
                'No submissions recorded for this project',
                'Field records collected via native forms, offline mobile sync, or KoboCollect appear here for reviewer verification.',
                'Open Submissions Queue',
                () => onNavigateView('form_submissions')
              )
            ) : (
              <div className="bg-white border border-neutral-200 rounded-md overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-neutral-50 text-neutral-600 uppercase text-[11px] border-b border-neutral-200">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Submission Date</th>
                      <th className="py-2.5 px-3 font-semibold">Form</th>
                      <th className="py-2.5 px-3 font-semibold">Enumerator</th>
                      <th className="py-2.5 px-3 font-semibold">Source</th>
                      <th className="py-2.5 px-3 font-semibold">Workflow Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {submissions.map(sub => {
                      const form = forms.find(f => f.id === sub.formId);
                      return (
                        <tr key={sub.id} className="hover:bg-neutral-50">
                          <td className="py-2.5 px-3 font-mono">{sub.submissionDate.slice(0, 10)}</td>
                          <td className="py-2.5 px-3 font-medium text-neutral-900">{form?.title || sub.formId}</td>
                          <td className="py-2.5 px-3">{sub.enumeratorName}</td>
                          <td className="py-2.5 px-3 font-mono text-[11px]">
                            {sub.externalSource === 'kobo' ? `Kobo (${sub.externalSubmissionId})` : 'Native'}
                          </td>
                          <td className="py-2.5 px-3 capitalize font-semibold">{sub.status.replace('_', ' ')}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );

      case 'dqa':
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Data Quality Assessments (DQA)</h3>
                <p className="text-xs text-neutral-500">
                  Persisted DQA review findings, spot checks, and statistical outlier resolution tracking.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => onNavigateView('data_cleaning_tools')}>
                  Run Automated DQA Scan
                </Button>
                {canEditData && (
                  <Button size="sm" onClick={() => setDqaModalOpen(true)} leftIcon={<PlusIcon />}>
                    Log DQA Finding
                  </Button>
                )}
              </div>
            </div>
            {dqaRecords.length === 0 ? (
              renderEmptyState(
                'No DQA assessment findings logged yet',
                'Run automated statistical anomaly scans or log manual field spot-check findings here.',
                'Open Data Cleaning Tools',
                () => onNavigateView('data_cleaning_tools')
              )
            ) : (
              <div className="bg-white border border-neutral-200 rounded-md overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-neutral-50 text-neutral-600 uppercase text-[11px] border-b border-neutral-200">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Check Type</th>
                      <th className="py-2.5 px-3 font-semibold">Severity</th>
                      <th className="py-2.5 px-3 font-semibold">Findings</th>
                      <th className="py-2.5 px-3 font-semibold">Reviewed By</th>
                      <th className="py-2.5 px-3 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {dqaRecords.map(rec => (
                      <tr key={rec.id} className="hover:bg-neutral-50">
                        <td className="py-2.5 px-3 font-mono">{rec.checkType}</td>
                        <td className="py-2.5 px-3 uppercase font-semibold">{rec.severity}</td>
                        <td className="py-2.5 px-3">{rec.findings}</td>
                        <td className="py-2.5 px-3 text-neutral-600">{rec.reviewedBy || '—'}</td>
                        <td className="py-2.5 px-3">
                          <select
                            value={rec.status}
                            disabled={!canEditData}
                            onChange={(e) => handleUpdateDqaStatus(rec, e.target.value as any)}
                            className="px-2 py-1 border border-neutral-300 rounded bg-white text-xs capitalize"
                          >
                            <option value="flagged">flagged</option>
                            <option value="corrected">corrected</option>
                            <option value="approved">approved</option>
                            <option value="dismissed">dismissed</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );

      case 'evaluations':
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Evaluations (OECD-DAC)</h3>
                <p className="text-xs text-neutral-500">Baseline, midterm, endline, and impact evaluation dossiers.</p>
              </div>
              <Button size="sm" onClick={() => onNavigateView('evaluation_management')}>
                Open Evaluation Manager
              </Button>
            </div>
            {evaluations.length === 0 ? (
              renderEmptyState(
                'No evaluations registered for this project',
                'Register planned or completed evaluation studies, criteria, findings, and recommendations.',
                'Open Evaluation Manager',
                () => onNavigateView('evaluation_management')
              )
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {evaluations.map(ev => (
                  <div key={ev.id} className="bg-white border border-neutral-200 rounded-md p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono uppercase font-bold text-indigo-700">{ev.type}</span>
                      <span className="text-[11px] font-semibold capitalize text-neutral-600">{ev.status.replace('_', ' ')}</span>
                    </div>
                    <h4 className="font-bold text-sm text-neutral-900">{ev.title}</h4>
                    <p className="text-xs text-neutral-600 line-clamp-2">{ev.keyFindings}</p>
                    <div className="flex items-center justify-between pt-2 border-t border-neutral-100 text-[11px] text-neutral-500">
                      <span className="font-mono">{ev.startDate} → {ev.endDate}</span>
                      <div className="flex gap-2">
                        <button
                          onClick={() =>
                            openVersionDrawer({
                              entityType: 'evaluation',
                              entityId: ev.id,
                              entityTitle: ev.title,
                              liveSnapshot: ev,
                              canRestore: canEditData,
                              onRestore: async snap => {
                                const res = await mealApiClient.saveEvaluation({ ...snap, id: ev.id, projectId: activeProject.id } as Evaluation);
                                if (res.success) await loadProjectWorkspaceData();
                                return res.success;
                              }
                            })
                          }
                          className="text-primary-700 hover:underline font-medium cursor-pointer"
                        >
                          History
                        </button>
                        <button
                          onClick={() => onNavigateView('evaluation_management')}
                          className="text-primary-700 hover:underline font-medium cursor-pointer"
                        >
                          Open
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );

      case 'risks':
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Risk Register</h3>
                <p className="text-xs text-neutral-500">Contextual, operational, security, and safeguarding risks.</p>
              </div>
              <Button size="sm" onClick={() => onNavigateView('risk_register')}>Open Full Risk Register</Button>
            </div>
            {risks.length === 0 ? (
              renderEmptyState('No risks logged for this project', 'Document risks, likelihood/impact ratings, and mitigation plans.', 'Open Risk Register', () => onNavigateView('risk_register'))
            ) : (
              <div className="bg-white border border-neutral-200 rounded-md overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-neutral-50 text-neutral-600 uppercase text-[11px] border-b border-neutral-200">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Risk Title</th>
                      <th className="py-2.5 px-3 font-semibold">Category</th>
                      <th className="py-2.5 px-3 font-semibold">Rating (L×I)</th>
                      <th className="py-2.5 px-3 font-semibold">Owner</th>
                      <th className="py-2.5 px-3 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {risks.map(r => (
                      <tr key={r.id}>
                        <td className="py-2.5 px-3 font-semibold text-neutral-900">{r.title}</td>
                        <td className="py-2.5 px-3">{r.category}</td>
                        <td className="py-2.5 px-3 font-mono font-bold">{r.rating} ({r.likelihood}×{r.impact})</td>
                        <td className="py-2.5 px-3">{r.owner}</td>
                        <td className="py-2.5 px-3 capitalize">{r.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );

      case 'stories':
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Success Stories</h3>
                <p className="text-xs text-neutral-500">Qualitative community impact narratives and case studies.</p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => onNavigateView('success_stories_repo')}>Open Repository</Button>
                {canEditData && (
                  <Button size="sm" onClick={() => onOpenModal('ADD_SUCCESS_STORY', { projectId: activeProject.id })} leftIcon={<PlusIcon />}>
                    Add Story
                  </Button>
                )}
              </div>
            </div>
            {successStories.length === 0 ? (
              renderEmptyState('No success stories documented', 'Capture field stories showcasing measurable change for beneficiaries.', canEditData ? 'Add Success Story' : undefined, canEditData ? () => onOpenModal('ADD_SUCCESS_STORY', { projectId: activeProject.id }) : undefined)
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {successStories.map(st => (
                  <div key={st.id} className="bg-white border border-neutral-200 rounded-md p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="font-bold text-sm text-neutral-900">{st.title}</h4>
                      {canEditData && (
                        <Button size="sm" variant="ghost" onClick={() => onOpenModal('EDIT_SUCCESS_STORY', { story: st, projectId: activeProject.id })}>Edit</Button>
                      )}
                    </div>
                    <p className="text-xs text-neutral-600 line-clamp-3">{st.narrative}</p>
                    <p className="text-[11px] font-mono text-neutral-500">Recorded: {st.dateAdded}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        );

      case 'lessons':
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Lessons Learned</h3>
                <p className="text-xs text-neutral-500">Adaptive management insights and programme course corrections.</p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => onNavigateView('lessons_learned_tracker')}>Open Tracker</Button>
                {canEditData && (
                  <Button size="sm" onClick={() => onOpenModal('ADD_LESSON_LEARNED', { projectId: activeProject.id })} leftIcon={<PlusIcon />}>
                    Add Lesson
                  </Button>
                )}
              </div>
            </div>
            {lessonsLearned.length === 0 ? (
              renderEmptyState('No lessons learned recorded', 'Document operational observations and recommendations for adaptive learning.', canEditData ? 'Add Lesson Learned' : undefined, canEditData ? () => onOpenModal('ADD_LESSON_LEARNED', { projectId: activeProject.id }) : undefined)
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {lessonsLearned.map(ll => (
                  <div key={ll.id} className="bg-white border border-neutral-200 rounded-md p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-mono uppercase text-primary-700 font-bold">{ll.category}</span>
                        <h4 className="font-bold text-sm text-neutral-900">{ll.title}</h4>
                      </div>
                      {canEditData && (
                        <Button size="sm" variant="ghost" onClick={() => onOpenModal('EDIT_LESSON_LEARNED', { lesson: ll, projectId: activeProject.id })}>Edit</Button>
                      )}
                    </div>
                    <p className="text-xs text-neutral-600 line-clamp-3">{ll.description}</p>
                    <p className="text-[11px] font-mono text-neutral-500">Date: {ll.dateDocumented}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        );

      case 'reports':
        return (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-neutral-900">MEAL Reports ({reports.length})</h3>
                <p className="text-xs text-neutral-500">Frozen donor and institutional reporting snapshots.</p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => onNavigateView('pdf_studio')}>
                  Export PDF Report
                </Button>
                <Button size="sm" onClick={() => onNavigateView('generate_report')}>
                  Open Report Generator
                </Button>
              </div>
            </div>
            {reports.length === 0 ? (
              renderEmptyState('No MEAL reports generated yet', 'Compile a quarterly, donor, or annual report from live indicator snapshots.', 'Open Report Generator', () => onNavigateView('generate_report'))
            ) : (
              <div className="bg-white border border-neutral-200 rounded-md overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-neutral-50 text-neutral-600 uppercase text-[11px] border-b border-neutral-200">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Report Title</th>
                      <th className="py-2.5 px-3 font-semibold">Type & Period</th>
                      <th className="py-2.5 px-3 font-semibold">Confidentiality</th>
                      <th className="py-2.5 px-3 font-semibold">Status</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {reports.map(rep => (
                      <tr key={rep.id}>
                        <td className="py-2.5 px-3 font-semibold text-neutral-900">{rep.title}</td>
                        <td className="py-2.5 px-3 font-mono">{rep.reportType} · {rep.reportingPeriod}</td>
                        <td className="py-2.5 px-3 text-[11px]">{rep.confidentialityLabel || 'INTERNAL USE ONLY'}</td>
                        <td className="py-2.5 px-3 capitalize font-semibold">{rep.status}</td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                openVersionDrawer({
                                  entityType: 'meal_report',
                                  entityId: rep.id,
                                  entityTitle: rep.title,
                                  liveSnapshot: rep,
                                  canRestore: accessControl.canPublishReport(),
                                  onRestore: async snap => {
                                    const res = await mealApiClient.saveMealReport({ ...snap, id: rep.id, projectId: activeProject.id } as MealReport);
                                    if (res.success) await loadProjectWorkspaceData();
                                    return res.success;
                                  }
                                })
                              }
                            >
                              History
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => onNavigateView('generate_report')}>Open</Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );

      case 'activities':
        return (
          <MealActivityTrackerView
            projects={permittedProjects}
            activeProject={activeProject}
            indicators={projectIndicators}
            embedded
          />
        );
    }
  };

  return (
    <div className="min-h-[calc(100vh-140px)] flex flex-col bg-neutral-100">
      {/* Top Workspace Control Bar (per design constitution: clean breadcrumb + max 2 primary actions) */}
      <div className="bg-white border-b border-neutral-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded border border-neutral-200 bg-neutral-50 p-0.5 text-xs">
            <button
              onClick={() => setWorkspaceMode('organisation')}
              className={`px-3 py-1.5 rounded font-semibold cursor-pointer ${workspaceMode === 'organisation' ? 'bg-white text-neutral-900 shadow-2xs' : 'text-neutral-600'}`}
            >
              Organisation Workspace
            </button>
            <button
              onClick={() => setWorkspaceMode('project')}
              className={`px-3 py-1.5 rounded font-semibold cursor-pointer ${workspaceMode === 'project' ? 'bg-white text-neutral-900 shadow-2xs' : 'text-neutral-600'}`}
            >
              Project Workspace
            </button>
          </div>

          {workspaceMode === 'project' && permittedProjects.length > 0 && (
            <select
              aria-label="Select Workspace Project"
              value={activeProject?.id || ''}
              onChange={(e) => {
                if (e.target.value) onSelectProject(e.target.value);
              }}
              className="px-3 py-1.5 border border-neutral-300 rounded text-xs font-semibold text-neutral-800 bg-white max-w-xs"
            >
              {!activeProject && <option value="">Select a project...</option>}
              {permittedProjects.map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button size="sm" variant="secondary" onClick={() => onNavigateView('programme_flow_map')}>
            Programme Flow Map
          </Button>
          <Button size="sm" variant="primary" onClick={() => onNavigateView('pdf_studio')}>
            Export PDF Dossier
          </Button>
        </div>
      </div>

      {/* Main Content Body */}
      {workspaceMode === 'organisation' ? (
        <div className="p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-6">
          {orgSummaryError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800 flex items-center justify-between">
              <span>{orgSummaryError}</span>
              <button onClick={loadOrganisationWorkspace} className="underline font-semibold cursor-pointer">Retry</button>
            </div>
          )}

          {/* Organisation Header & Logo Branding */}
          <div className="bg-white border border-neutral-200 rounded-md p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              {organisation?.logoUrl ? (
                <img
                  src={organisation.logoUrl}
                  alt={organisation.name}
                  className="w-14 h-14 object-contain rounded border border-neutral-200 bg-neutral-50 p-1"
                />
              ) : (
                <div className="w-14 h-14 rounded border border-neutral-200 bg-neutral-50 flex items-center justify-center text-neutral-400">
                  <BriefcaseIcon className="w-7 h-7" />
                </div>
              )}
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-neutral-500">
                  Organisation MEAL Workspace · {organisation?.code || 'ORG'}
                </p>
                <h2 className="text-xl font-bold text-neutral-900">{organisation?.name || 'Organisation Overview'}</h2>
                <p className="text-xs text-neutral-500">
                  {organisation?.sector || 'Humanitarian & Development'} · {organisation?.country || 'Global'} · {organisation?.currency || 'USD'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {isPlatformAdmin && organisations.length > 0 && onSwitchOrganisationPlatformAdmin && (
                <div className="text-xs">
                  <label className="block text-[10px] font-mono uppercase text-neutral-500 mb-0.5">Platform Admin Org Scope</label>
                  <select
                    value={organisation?.id || ''}
                    onChange={(e) => onSwitchOrganisationPlatformAdmin(e.target.value)}
                    className="px-2.5 py-1.5 border border-neutral-300 rounded bg-white text-xs font-semibold"
                  >
                    {organisations.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                </div>
              )}

              {canAdminOrg && (
                <div className="text-xs">
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 border border-neutral-300 rounded bg-white hover:bg-neutral-50 font-medium cursor-pointer">
                    <span>{logoUploading ? 'Uploading Logo...' : 'Upload Org Logo (PDF Header)'}</span>
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleLogoUpload} disabled={logoUploading} />
                  </label>
                  {logoNotice && <p className="text-[11px] text-emerald-700 mt-1">{logoNotice}</p>}
                </div>
              )}
            </div>
          </div>

          {/* 8 Required Metric Cards (1px flat borders, tabular-nums) */}
          {orgSummaryLoading && !orgMetrics ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div key={idx} className="bg-white border border-neutral-200 rounded-md p-4 h-20 animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                { label: 'Active Projects', value: orgMetrics?.activeProjects ?? 0, sub: `${orgMetrics?.totalProjects ?? 0} total projects` },
                { label: 'Total Indicators', value: orgMetrics?.totalIndicators ?? 0, sub: 'Registered across org' },
                { label: 'Collection Forms', value: orgMetrics?.totalForms ?? 0, sub: 'Native & Kobo forms' },
                { label: 'Data Submissions', value: orgMetrics?.totalSubmissions ?? 0, sub: 'Field & mobile records' },
                { label: 'Evaluations', value: orgMetrics?.totalEvaluations ?? 0, sub: 'Baseline to impact studies' },
                { label: 'MEAL Reports', value: orgMetrics?.totalReports ?? 0, sub: 'Donor & periodic briefs' },
                { label: 'Pending Approvals', value: orgMetrics?.pendingApprovals ?? 0, sub: 'Submissions & draft reports', accent: (orgMetrics?.pendingApprovals || 0) > 0 ? 'text-amber-700' : '' },
                { label: 'Overdue Activities', value: orgMetrics?.overdueActivities ?? 0, sub: 'Past scheduled due date', accent: (orgMetrics?.overdueActivities || 0) > 0 ? 'text-rose-700' : '' }
              ].map(card => (
                <div key={card.label} className="bg-white border border-neutral-200 rounded-md p-4">
                  <span className="text-[11px] uppercase tracking-wider font-semibold text-neutral-500 block">{card.label}</span>
                  <span className={`text-2xl font-bold font-mono tabular-nums mt-1 block ${card.accent || 'text-neutral-900'}`}>
                    {card.value.toLocaleString()}
                  </span>
                  <span className="text-[11px] text-neutral-400 mt-0.5 block">{card.sub}</span>
                </div>
              ))}
            </div>
          )}

          {/* Quick Jump to Data Tracking, Datasets, Statistics, Kobo & Activity Tracker */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <button
              onClick={() => onNavigateView('data_period_tracking')}
              className="bg-white border border-neutral-200 hover:border-primary-300 rounded-md p-4 text-left transition cursor-pointer"
            >
              <div className="text-xs font-bold text-neutral-900">Data &amp; Period Tracking &rarr;</div>
              <p className="text-[11px] text-neutral-500 mt-1">
                Enter Q1/Q2 aggregate figures, compare period deltas, and log programme pivot notes.
              </p>
            </button>
            <button
              onClick={() => onNavigateView('datasets_workspace')}
              className="bg-white border border-neutral-200 hover:border-primary-300 rounded-md p-4 text-left transition cursor-pointer"
            >
              <div className="text-xs font-bold text-neutral-900">Participant Datasets &amp; CSV Upload &rarr;</div>
              <p className="text-[11px] text-neutral-500 mt-1">
                Upload CSV/Excel tables, enter participant rows manually, and measure dropout &amp; equity gaps.
              </p>
            </button>
            <button
              onClick={() => onNavigateView('analysis_stats')}
              className="bg-white border border-neutral-200 hover:border-primary-300 rounded-md p-4 text-left transition cursor-pointer"
            >
              <div className="text-xs font-bold text-neutral-900">Statistical Analysis Engine &rarr;</div>
              <p className="text-[11px] text-neutral-500 mt-1">
                Run descriptive stats, paired &amp; independent t-tests, and one-way ANOVA in-browser.
              </p>
            </button>
            <button
              onClick={() => onNavigateView('meal_activity_tracker')}
              className="bg-white border border-neutral-200 hover:border-primary-300 rounded-md p-4 text-left transition cursor-pointer"
            >
              <div className="text-xs font-bold text-neutral-900">Organisation MEAL Activity Tracker &rarr;</div>
              <p className="text-[11px] text-neutral-500 mt-1">
                Review overdue deliverables, upcoming deadlines, and calendar schedule across all projects.
              </p>
            </button>
            <button
              onClick={() => onNavigateView('kobo_integration')}
              className="bg-white border border-neutral-200 hover:border-primary-300 rounded-md p-4 text-left transition cursor-pointer"
            >
              <div className="text-xs font-bold text-neutral-900">KoboToolbox &amp; KoboCollect Hub &rarr;</div>
              <p className="text-[11px] text-neutral-500 mt-1">
                Configure server credentials, manage Kobo assets, deploy XLSForms, and synchronise field submissions.
              </p>
            </button>
            <button
              onClick={() => onNavigateView('pdf_studio')}
              className="bg-white border border-neutral-200 hover:border-primary-300 rounded-md p-4 text-left transition cursor-pointer"
            >
              <div className="text-xs font-bold text-neutral-900 flex items-center gap-1.5">
                <DocumentReportIcon className="w-4 h-4 text-primary-700" />
                Organisation MEAL Overview PDF &rarr;
              </div>
              <p className="text-[11px] text-neutral-500 mt-1">
                Generate multi-page dossier with live indicator metrics, charts, and programme flow diagrams.
              </p>
            </button>
          </div>

          {/* Project Progress Summaries */}
          <div className="bg-white border border-neutral-200 rounded-md overflow-hidden">
            <div className="px-4 py-3 border-b border-neutral-200 bg-neutral-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ChartBarIcon className="w-4 h-4 text-primary-700" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700">
                  Project Progress Summaries ({permittedProjects.length})
                </h3>
              </div>
              {canManageProjects && (
                <Button size="sm" onClick={() => onOpenModal('CREATE_PROJECT')} leftIcon={<PlusIcon />}>
                  New Project
                </Button>
              )}
            </div>

            {permittedProjects.length === 0 ? (
              <div className="p-8 text-center text-xs text-neutral-500">
                No projects found for your organisation scope.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-neutral-50 text-neutral-600 uppercase text-[11px] border-b border-neutral-200">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Project</th>
                      <th className="py-2.5 px-4 font-semibold">Timeline</th>
                      <th className="py-2.5 px-4 font-semibold">Status</th>
                      <th className="py-2.5 px-4 font-semibold">Indicators (RAG)</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Workspace</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {permittedProjects.map(proj => {
                      const pInds = orgPortfolioIndicators.filter(i => i.projectId === proj.id);
                      let onTrack = 0, atRisk = 0, offTrack = 0;
                      for (const ind of pInds) {
                        const pts = orgPortfolioDataPoints
                          .filter(d => d.indicatorId === ind.id)
                          .sort((a, b) => new Date(b.collectionDate).getTime() - new Date(a.collectionDate).getTime());
                        const m = calculateIndicatorMetrics(ind, pts[0]);
                        if (m.status === IndicatorStatus.ON_TRACK) onTrack++;
                        else if (m.status === IndicatorStatus.AT_RISK) atRisk++;
                        else if (m.status === IndicatorStatus.OFF_TRACK) offTrack++;
                      }
                      return (
                        <tr key={proj.id} className="hover:bg-neutral-50">
                          <td className="py-3 px-4">
                            <div className="font-bold text-neutral-900">{proj.name}</div>
                            <div className="text-[11px] text-neutral-500 font-mono">{proj.code || proj.id} · {proj.sector || 'General'}</div>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-neutral-600">
                            {proj.startDate} → {proj.endDate}
                          </td>
                          <td className="py-3 px-4 font-semibold text-neutral-700">{proj.status || 'Active'}</td>
                          <td className="py-3 px-4 font-mono tabular-nums">
                            {pInds.length === 0 ? (
                              <span className="text-neutral-400">0 indicators</span>
                            ) : (
                              <span>
                                <strong className="text-neutral-900">{pInds.length}</strong> total ·{' '}
                                <span className="text-emerald-700 font-semibold">{onTrack} On</span> /{' '}
                                <span className="text-amber-700 font-semibold">{atRisk} Risk</span> /{' '}
                                <span className="text-rose-700 font-semibold">{offTrack} Off</span>
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <Button
                              size="sm"
                              onClick={() => {
                                onSelectProject(proj.id);
                                setWorkspaceMode('project');
                                setActiveSection('overview');
                              }}
                            >
                              Open Workspace
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {orgOverdueActivities.length > 0 && (
            <div className="bg-white border border-rose-200 rounded-md p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-rose-700">
                  Overdue MEAL Activities ({orgOverdueActivities.length})
                </h4>
                <Button size="sm" variant="ghost" onClick={() => onNavigateView('meal_activity_tracker')}>
                  View All in Tracker &rarr;
                </Button>
              </div>
              <div className="divide-y divide-neutral-100 text-xs">
                {orgOverdueActivities.slice(0, 5).map(act => (
                  <div key={act.id} className="py-2 flex items-center justify-between gap-3">
                    <div>
                      <span className="font-semibold text-neutral-900">{act.title}</span>
                      <span className="text-neutral-500 ml-2">Assigned: {act.assignedToName}</span>
                    </div>
                    <span className="font-mono text-rose-700 font-semibold">Due: {act.dueDate}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Project Workspace: Fixed 260px Left Section Rail + Main Detail Canvas */
        <div className="flex-1 flex flex-col lg:flex-row">
          <aside className="w-full lg:w-64 shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-neutral-200 p-3 space-y-4 overflow-y-auto">
            {['Programme Design', 'Measurement', 'Data & Quality', 'Evidence & Learning', 'Outputs & Action'].map(group => (
              <div key={group}>
                <p className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-neutral-400 mb-1">
                  {group}
                </p>
                <div className="space-y-0.5">
                  {WORKSPACE_SECTIONS.filter(s => s.group === group).map(sec => {
                    const isActive = activeSection === sec.id;
                    return (
                      <button
                        key={sec.id}
                        onClick={() => setActiveSection(sec.id)}
                        className={`w-full text-left px-2.5 py-2 rounded text-xs flex items-center gap-2 transition cursor-pointer ${
                          isActive
                            ? 'bg-primary-50 text-primary-800 font-bold border border-primary-200'
                            : 'text-neutral-700 hover:bg-neutral-50 font-medium border border-transparent'
                        }`}
                      >
                        <span className="font-mono text-[10px] text-neutral-400 w-4 text-right">{sec.number}.</span>
                        <span className="truncate">{sec.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </aside>

          <main className="flex-1 p-4 sm:p-6 overflow-y-auto">
            {projError && (
              <div className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800 flex items-center justify-between">
                <span>{projError}</span>
                <button onClick={loadProjectWorkspaceData} className="underline font-semibold cursor-pointer">Retry</button>
              </div>
            )}
            {renderProjectSection()}
          </main>
        </div>
      )}

      {/* Objective Create / Edit Modal */}
      {objModalOpen && (
        <div className="fixed inset-0 z-[105] bg-neutral-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-neutral-200 shadow-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-neutral-900">
              {editingObjectiveId ? 'Edit Project Objective' : 'Add Project Objective'}
            </h3>
            {objError && <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">{objError}</div>}
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Hierarchy Level *</label>
                  <select
                    value={objLevel}
                    onChange={(e) => setObjLevel(e.target.value as ObjectiveLevel)}
                    className="w-full px-3 py-2 border border-neutral-300 rounded bg-white"
                  >
                    <option value="goal">Goal</option>
                    <option value="impact">Impact</option>
                    <option value="outcome">Outcome</option>
                    <option value="output">Output</option>
                    <option value="activity">Activity</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Code</label>
                  <input
                    type="text"
                    value={objCode}
                    onChange={(e) => setObjCode(e.target.value)}
                    placeholder="e.g. OC-1"
                    className="w-full px-3 py-2 border border-neutral-300 rounded font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Objective Statement *</label>
                <input
                  type="text"
                  value={objTitle}
                  onChange={(e) => setObjTitle(e.target.value)}
                  placeholder="Concise statement of result or activity"
                  className="w-full px-3 py-2 border border-neutral-300 rounded"
                />
              </div>
              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Parent Objective (Optional)</label>
                <select
                  value={objParentId}
                  onChange={(e) => setObjParentId(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded bg-white"
                >
                  <option value="">Top Level (None)</option>
                  {objectives.filter(o => o.id !== editingObjectiveId).map(o => (
                    <option key={o.id} value={o.id}>[{o.level.toUpperCase()}] {o.title}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Responsible Owner</label>
                <input
                  type="text"
                  value={objResponsible}
                  onChange={(e) => setObjResponsible(e.target.value)}
                  placeholder="e.g. Health Coordinator"
                  className="w-full px-3 py-2 border border-neutral-300 rounded"
                />
              </div>
              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Description / Verification Notes</label>
                <textarea
                  rows={2}
                  value={objDesc}
                  onChange={(e) => setObjDesc(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-neutral-200">
              <Button size="sm" variant="secondary" onClick={() => setObjModalOpen(false)} disabled={objSaving}>Cancel</Button>
              <Button size="sm" onClick={handleSaveObjective} disabled={objSaving}>{objSaving ? 'Saving...' : 'Save Objective'}</Button>
            </div>
          </div>
        </div>
      )}

      {/* DQA Finding Modal */}
      {dqaModalOpen && (
        <div className="fixed inset-0 z-[105] bg-neutral-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-neutral-200 shadow-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-neutral-900">Log Data Quality Assessment Finding</h3>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Related Indicator</label>
                <select value={dqaIndicatorId} onChange={(e) => setDqaIndicatorId(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded bg-white">
                  <option value="">General Project DQA</option>
                  {projectIndicators.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Check Type</label>
                  <select value={dqaCheckType} onChange={(e) => setDqaCheckType(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded bg-white">
                    <option value="spot_check">Field Spot Check</option>
                    <option value="completeness">Completeness</option>
                    <option value="timeliness">Timeliness</option>
                    <option value="precision">Precision / Formula</option>
                    <option value="integrity">Verification Integrity</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Severity</label>
                  <select value={dqaSeverity} onChange={(e) => setDqaSeverity(e.target.value as any)} className="w-full px-3 py-2 border border-neutral-300 rounded bg-white">
                    <option value="warning">Warning</option>
                    <option value="error">Error</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Findings & Recommended Action *</label>
                <textarea rows={3} value={dqaFindings} onChange={(e) => setDqaFindings(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-neutral-200">
              <Button size="sm" variant="secondary" onClick={() => setDqaModalOpen(false)}>Cancel</Button>
              <Button size="sm" onClick={handleCreateDqaFinding} disabled={dqaSaving || !dqaFindings.trim()}>
                {dqaSaving ? 'Saving...' : 'Save Finding'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Document Version History Drawer */}
      <DocumentVersionHistoryDrawer
        isOpen={versionDrawer.isOpen}
        onClose={() => setVersionDrawer(prev => ({ ...prev, isOpen: false }))}
        entityType={versionDrawer.entityType}
        entityId={versionDrawer.entityId}
        entityTitle={versionDrawer.entityTitle}
        currentLiveSnapshot={versionDrawer.liveSnapshot}
        canRestore={versionDrawer.canRestore}
        onRestoreSnapshot={versionDrawer.onRestore}
      />
    </div>
  );
};

export default MealWorkspaceView;
