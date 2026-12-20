
import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { 
  Project, Indicator, DataPoint, ModalState, IndicatorDataType, RibbonTabConfig, RibbonTabId, FeatureViewType, 
  AggregationType, StatusThresholds, ModalDataAddDataPoint, SuccessStory, LessonLearned, ModalDataSuccessStory, ModalDataLessonLearned,
  TheoryOfChangeFramework, LogFrameFramework, ResultsChainFramework, FrameworkTemplateType, PirsTemplate // New framework types
} from './types';
import { 
  DEFAULT_STATUS_THRESHOLDS,
  MOCK_PIRS_TEMPLATES, // Import PIRS Templates
  PlusIcon, HomeIcon, FrameworkIcon, DataIcon, ReportIcon, AdminIcon, SettingsIcon, ViewListIcon, BriefcaseIcon, ChartBarIcon, DocumentReportIcon, LightBulbIcon, EditIcon, DeleteIcon, DownloadIcon, 
  BookOpenIcon, ArchiveIcon, ClipboardListIcon, ShareIcon, ChatAlt2Icon, DevicePhoneMobileIcon, ArrowUpTrayIcon, ArrowDownTrayIcon, DocumentDuplicateIcon, TagIcon, CalendarIcon, MapIcon, UsersIcon, CodeBracketIcon, GlobeAltIcon, CollectionIcon, PencilAltIcon, ShieldCheckIcon, TerminalIcon, SparklesIcon, TableCellsIcon 
} from './constants';
import useLocalStorage from './hooks/useLocalStorage';
import { mealApiClient } from './services/apiClient';


import RibbonBar from './components/ui/RibbonBar';
import Button from './components/ui/Button';
import Textarea from './components/ui/Textarea'; // For framework editing

import HomeScreen from './components/HomeScreen';
import ProjectHeader from './components/ProjectHeader';
import IndicatorCard from './components/IndicatorCard';
import IndicatorForm from './components/IndicatorForm';
import DataPointForm from './components/DataPointForm';
import ProjectForm from './components/ProjectForm';
import SystemToolsView from './components/features/SystemToolsView';
import { FEATURE_VIEW_LABELS, getDefaultViewForRibbonTab, getRibbonTabForView } from './utils/navigationUtils';

// Implemented Feature Views
import ExportDataView from './components/features/ExportDataView'; 
import IndicatorLibraryView from './components/features/IndicatorLibraryView'; 
import AIInsightsView from './components/features/AIInsightsView';
import IndicatorTrackingTableView from './components/features/IndicatorTrackingTableView';
import SuccessStoriesRepoView from './components/features/SuccessStoriesRepoView';
import SuccessStoryForm from './components/SuccessStoryForm';
import LessonsLearnedTrackerView from './components/features/LessonsLearnedTrackerView';
import LessonLearnedForm from './components/LessonLearnedForm';
import LogFrameDesignerView from './components/features/LogFrameDesignerView';
import TheoryOfChangeVisualizer from './components/features/TheoryOfChangeVisualizer';
import ResultsChainEditor from './components/features/ResultsChainEditor';
import DataCleaningToolsView from './components/features/DataCleaningToolsView';
import PirsTemplatesView from './components/features/PirsTemplatesView'; 
import FormBuilderView from './components/features/FormBuilderView';
import FormTemplatesView from './components/features/FormTemplatesView';
import MobileAppSyncView from './components/features/MobileAppSyncView';
import ImportDataView from './components/features/ImportDataView';
import FormSubmissionsView from './components/features/FormSubmissionsView';
import MultiProjectDashboardView from './components/features/MultiProjectDashboardView';
import ProjectMapView from './components/features/ProjectMapView';
import EvaluationManagementView from './components/features/EvaluationManagementView';
import AccountabilityView from './components/features/AccountabilityView';
import RiskRegisterView from './components/features/RiskRegisterView';
import ReportGeneratorView from './components/features/ReportGeneratorView';
import ReportTemplatesView, { ReportTemplatePreset } from './components/features/ReportTemplatesView';
import ExportVisualsView from './components/features/ExportVisualsView';
import FeedbackToolView from './components/features/FeedbackToolView';
import AuditTrailView from './components/features/AuditTrailView';
import UserManagementView from './components/features/UserManagementView';
import MealWorkspaceView from './components/features/MealWorkspaceView';
import MealActivityTrackerView from './components/features/MealActivityTrackerView';
import ProgrammeFlowMapView from './components/features/ProgrammeFlowMapView';
import PdfExportStudioView from './components/features/PdfExportStudioView';
import DataPeriodTrackingView from './components/features/DataPeriodTrackingView';
import DatasetsWorkspaceView from './components/features/DatasetsWorkspaceView';
import StatisticalAnalysisView from './components/features/StatisticalAnalysisView';
import { QuestionnaireStudioView } from './components/features/QuestionnaireStudioView';
import { OfflineSyncStatusBar } from './components/ui/OfflineSyncStatusBar';
import { PWAInstallButton } from './components/ui/PWAInstallButton';
import { saveWorkspaceToDevice, restoreProjectFromDeviceFile } from './services/workspaceFileService';
import { localFirstStore } from './services/localFirstDb';
import { recordDocumentVersion } from './services/versionService';
import { AuthModal, AuthModalMode } from './components/auth/AuthModal';
import { accessControl } from './services/authService';
import { UserRole, UserProfile, Organisation } from './types';
import { useUnsavedChangesManager, UnsavedChangesContext } from './hooks/useUnsavedChanges';
import UnsavedChangesModal from './components/ui/UnsavedChangesModal';

const GLOBAL_VIEWS: FeatureViewType[] = [
  'meal_workspace',
  'programme_flow_map',
  'pdf_studio',
  'meal_activity_tracker',
  'indicator_library', 
  'manage_users', 
  'manage_roles', 
  'api_management', 
  'audit_trail', 
  'webhook_config', 
  'localization_settings', 
  'notifications_config', 
  'task_manager_integrations', 
  'backup_recovery_tools', 
  'external_system_integrations', 
  'my_tasks', 
  'multi_project_dashboard', 
  'pirs_templates',
  'evaluation_management',
  'accountability_safeguarding',
  'risk_register'
];

const PROJECT_REQUIRED_VIEWS: FeatureViewType[] = [
  'data_period_tracking',
  'datasets_workspace',
  'analysis_stats',
  'form_builder',
  'form_submissions',
  'form_templates',
  'mobile_app_sync',
  'import_data',
  'export_data',
  'data_cleaning_tools',
  'indicator_tracking_table',
  'project_map',
  'ai_insights',
  'generate_report',
  'report_templates',
  'export_visuals',
  'logframe_designer',
  'toc_designer',
  'results_framework_designer',
  'success_stories_repo',
  'lessons_learned_tracker',
  'project_tasks',
  'stakeholder_meetings',
  'project_comments'
];

const App: React.FC = () => {
  const unsavedChanges = useUnsavedChangesManager();
  const { confirmNavigation, showConfirmModal, cancelNavigation, proceedNavigation } = unsavedChanges;

  const [projects, setProjects] = useState<Project[]>([]);
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [dataPoints, setDataPoints] = useState<DataPoint[]>([]);
  const [successStories, setSuccessStories] = useState<SuccessStory[]>([]);
  const [lessonsLearned, setLessonsLearned] = useState<LessonLearned[]>([]);
  
  // Frameworks State
  const [activeTheoryOfChange, setActiveTheoryOfChange] = useState<TheoryOfChangeFramework | null>(null);
  const [activeLogFrame, setActiveLogFrame] = useState<LogFrameFramework | null>(null);
  const [activeResultsChain, setActiveResultsChain] = useState<ResultsChainFramework | null>(null);
  
  const [activeProjectId, setActiveProjectId] = useLocalStorage<string | null>('me_tracker_active_project_id', null);
  
  const [modalState, setModalState] = useState<ModalState>({ isOpen: false, type: null });
  const [activeAppScreenTab, setActiveAppScreenTab] = useState<RibbonTabId>(activeProjectId ? 'project_home' : 'home');
  const [currentMainView, setCurrentMainView] = useState<FeatureViewType | null>(null);

  // Authentication & Isolated Account Workspace State
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => accessControl.isAuthenticated() ? accessControl.getCurrentUser() : null);
  const [isInitialAuthResolving, setIsInitialAuthResolving] = useState<boolean>(true);
  const [currentOrganisation, setCurrentOrganisation] = useState<Organisation | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('sign_in');
  const [activeOrgId, setActiveOrgId] = useState<string>('');
  const [activeRole, setActiveRole] = useState<UserRole>(() => accessControl.getCurrentRole());
  const lastAuthUserIdRef = useRef<string | null>(currentUser?.id || null);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [pendingStudioQuestionnaireId, setPendingStudioQuestionnaireId] = useState<string | null>(null);
  const [pendingReportTemplatePreset, setPendingReportTemplatePreset] = useState<ReportTemplatePreset | null>(null);

  // Scoped Pagination & Lazy Portfolio State
  const [projectsMeta, setProjectsMeta] = useState({ totalCount: 0, page: 1, hasMore: false, isLoadingMore: false });
  const [indicatorsMeta, setIndicatorsMeta] = useState({ totalCount: 0, page: 1, hasMore: false, isLoadingMore: false });
  const [dataPointsMeta, setDataPointsMeta] = useState({ totalCount: 0, page: 1, hasMore: false, isLoadingMore: false });
  const [portfolioIndicators, setPortfolioIndicators] = useState<Indicator[]>([]);
  const [portfolioDataPoints, setPortfolioDataPoints] = useState<DataPoint[]>([]);
  const [isPortfolioLoading, setIsPortfolioLoading] = useState(false);

  const defaultToc: Omit<TheoryOfChangeFramework, 'id' | 'projectId' | 'lastUpdated'> = { inputs: '', activities: '', outputs: '', outcomes: '', impact: '', assumptions: '' };
  const defaultLogFrame: Omit<LogFrameFramework, 'id' | 'projectId' | 'lastUpdated'> = { goal: '', outcomes: '', outputs: '', activities: '', goalIndicators: '', outcomeIndicators: '', outputIndicators: '', activityIndicators: '', goalMov: '', outcomeMov: '', outputMov: '', activityMov: '', goalAssumptions: '', outcomeAssumptions: '', outputAssumptions: '', activityAssumptions: '' };
  const defaultResultsChain: Omit<ResultsChainFramework, 'id' | 'projectId' | 'lastUpdated'> = { inputs: '', activities: '', outputs: '', shortTermOutcomes: '', mediumTermOutcomes: '', longTermImpact: '' };

  // Sync with browser URL / history
  const updateHistory = useCallback((tab: RibbonTabId, view: FeatureViewType | null, projId: string | null) => {
    try {
      const state = { tab, view, projId };
      const params = new URLSearchParams();
      if (tab) params.set('tab', tab);
      if (view) params.set('view', view);
      if (projId) params.set('project', projId);
      const search = params.toString() ? `?${params.toString()}` : '';
      window.history.pushState(state, '', `${window.location.pathname}${search}`);
    } catch (e) {
      // ignore
    }
  }, []);

  // Browser back/forward button popstate handler
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      if (event.state) {
        const { tab, view, projId } = event.state;
        if (tab) setActiveAppScreenTab(tab);
        setCurrentMainView(view || null);
        if (projId !== undefined) setActiveProjectId(projId);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [setActiveProjectId]);

  // Load real organisation details whenever currentUser changes
  useEffect(() => {
    let isMounted = true;
    async function loadOrg() {
      if (currentUser?.organisationId) {
        try {
          const res = await mealApiClient.getOrganisation(currentUser.organisationId);
          if (isMounted && res.data) {
            setCurrentOrganisation(res.data);
            setActiveOrgId(res.data.id);
          }
        } catch (e) {
          console.warn('Could not load user organisation:', e);
        }
      } else {
        if (isMounted) setCurrentOrganisation(null);
      }
    }
    loadOrg();
    return () => { isMounted = false; };
  }, [currentUser]);

  // Listen to Auth State Changes & strictly isolate cached state across accounts
  useEffect(() => {
    const unsubscribe = accessControl.onAuthChange((session, isResolved) => {
      const nextUser = session?.user || null;
      const nextUserId = nextUser?.id || null;

      if (lastAuthUserIdRef.current !== nextUserId) {
        lastAuthUserIdRef.current = nextUserId;
        mealApiClient.clearCache();
        setCurrentOrganisation(null);
        setProjects([]);
        setIndicators([]);
        setDataPoints([]);
        setPortfolioIndicators([]);
        setPortfolioDataPoints([]);
        setSuccessStories([]);
        setLessonsLearned([]);
        setActiveTheoryOfChange(null);
        setActiveLogFrame(null);
        setActiveResultsChain(null);
        setActiveProjectId(null);
        setCurrentMainView(null);
        setActiveAppScreenTab('home');
      }

      setCurrentUser(nextUser);
      if (nextUser) {
        setActiveRole(nextUser.role);
        setActiveOrgId(nextUser.organisationId || '');
        if (!nextUser.organisationId && isResolved) {
          accessControl.ensureCurrentUserWorkspace().catch(() => {});
        }
      } else {
        setActiveRole('viewer');
        setActiveOrgId('');
      }
      if (isResolved) {
        setIsInitialAuthResolving(false);
      }
    });
    return unsubscribe;
  }, [setActiveProjectId]);

  const initializeData = useCallback(async () => {
    if (isInitialAuthResolving) return;
    let resolvedUser = currentUser;
    if (resolvedUser && !resolvedUser.organisationId) {
      resolvedUser = await accessControl.ensureCurrentUserWorkspace();
    }

    if (!resolvedUser || !resolvedUser.organisationId) {
      setProjects([]);
      setIndicators([]);
      setDataPoints([]);
      setPortfolioIndicators([]);
      setPortfolioDataPoints([]);
      setSuccessStories([]);
      setLessonsLearned([]);
      setProjectsMeta({ totalCount: 0, page: 1, hasMore: false, isLoadingMore: false });
      setIndicatorsMeta({ totalCount: 0, page: 1, hasMore: false, isLoadingMore: false });
      setDataPointsMeta({ totalCount: 0, page: 1, hasMore: false, isLoadingMore: false });
      setActiveProjectId(null);
      setProjectsLoaded(true);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const orgId = resolvedUser.organisationId;

      // Boot strictly with this account's own organisation-scoped paginated projects
      const projPageRes = await mealApiClient.getProjectsPage({ organisationId: orgId, page: 1, pageSize: 50 });

      if (!projPageRes.success && projPageRes.error) {
        setError(`Database error: ${projPageRes.error}`);
      }

      const projPage = projPageRes.data;
      const projectsData = projPage?.items || [];
      setProjects(projectsData);
      setProjectsMeta({
        totalCount: projPage?.totalCount ?? projectsData.length,
        page: 1,
        hasMore: Boolean(projPage?.hasMore),
        isLoadingMore: false
      });

      if (projectsData.length > 0) {
        if (!activeProjectId || !projectsData.some(p => p.id === activeProjectId)) {
          setActiveProjectId(projectsData[0].id);
        }
      } else {
        setActiveProjectId(null);
        setIndicators([]);
        setDataPoints([]);
      }
    } catch (err: any) {
      console.warn('Initial data synchronization notice:', err);
      setError(err?.message || 'Failed to synchronize workspace data from Supabase.');
    } finally {
      setProjectsLoaded(true);
      setIsLoading(false);
    }
  }, [isInitialAuthResolving, currentUser, activeProjectId, setActiveProjectId]);

  useEffect(() => {
    initializeData();
  }, [isInitialAuthResolving, currentUser?.id, currentUser?.organisationId, activeOrgId]);

  // Project-Scoped Indicators, Paginated DataPoints, Frameworks, Success Stories & Lessons Learned Loader
  useEffect(() => {
    if (!activeProjectId || !currentUser?.organisationId) {
      setIndicators([]);
      setDataPoints([]);
      setIndicatorsMeta({ totalCount: 0, page: 1, hasMore: false, isLoadingMore: false });
      setDataPointsMeta({ totalCount: 0, page: 1, hasMore: false, isLoadingMore: false });
      setActiveTheoryOfChange(null);
      setActiveLogFrame(null);
      setActiveResultsChain(null);
      setSuccessStories([]);
      setLessonsLearned([]);
      return;
    }

    let isMounted = true;
    async function loadActiveProjectScope() {
      setIsLoading(true);
      try {
        const [indPageRes, toc, lf, rc, storiesRes, lessonsRes] = await Promise.all([
          mealApiClient.getIndicatorsPage({ projectId: activeProjectId!, page: 1, pageSize: 100 }),
          mealApiClient.getTheoryOfChange(activeProjectId!),
          mealApiClient.getLogFrame(activeProjectId!),
          mealApiClient.getResultsChain(activeProjectId!),
          mealApiClient.getSuccessStories(activeProjectId!),
          mealApiClient.getLessonsLearned(activeProjectId!)
        ]);

        if (!isMounted) return;

        const indItems = indPageRes.data?.items || [];
        if (!indPageRes.success && indPageRes.error) {
          setError(`Failed to load project indicators: ${indPageRes.error}`);
        } else {
          setIndicators(indItems);
          setIndicatorsMeta({
            totalCount: indPageRes.data?.totalCount ?? indItems.length,
            page: 1,
            hasMore: Boolean(indPageRes.data?.hasMore),
            isLoadingMore: false
          });
        }

        // Fetch paginated data points strictly scoped to this project's indicators
        const indIds = indItems.map(i => i.id);
        const dpPageRes = await mealApiClient.getDataPointsPage({
          projectId: activeProjectId!,
          indicatorIds: indIds,
          page: 1,
          pageSize: 200
        });

        if (!isMounted) return;
        if (!dpPageRes.success && dpPageRes.error) {
          setError(`Failed to load project data points: ${dpPageRes.error}`);
        } else {
          const dpItems = dpPageRes.data?.items || [];
          setDataPoints(dpItems);
          setDataPointsMeta({
            totalCount: dpPageRes.data?.totalCount ?? dpItems.length,
            page: 1,
            hasMore: Boolean(dpPageRes.data?.hasMore),
            isLoadingMore: false
          });
        }

        setActiveTheoryOfChange(toc || { projectId: activeProjectId!, ...defaultToc, lastUpdated: new Date().toISOString() });
        setActiveLogFrame(lf || { projectId: activeProjectId!, ...defaultLogFrame, lastUpdated: new Date().toISOString() });
        setActiveResultsChain(rc || { projectId: activeProjectId!, ...defaultResultsChain, lastUpdated: new Date().toISOString() });

        if (!storiesRes.success && storiesRes.error) {
          setError(`Failed to load success stories from Supabase: ${storiesRes.error}`);
        } else {
          setSuccessStories(storiesRes.data || []);
        }

        if (!lessonsRes.success && lessonsRes.error) {
          setError(`Failed to load lessons learned from Supabase: ${lessonsRes.error}`);
        } else {
          setLessonsLearned(lessonsRes.data || []);
        }

        // Background delta pull to keep local-first IndexedDB cache fresh without overwriting dirty edits
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          void localFirstStore
            .pullRemoteDelta({
              organisationId: currentUser!.organisationId!,
              projectId: activeProjectId!
            })
            .catch(() => {});
        }
      } catch (err: any) {
        console.warn('Project details sync notice:', err);
        if (isMounted) {
          setError(err?.message || 'Failed to load project workspace from Supabase.');
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }

    loadActiveProjectScope();

    return () => {
      isMounted = false;
    };
  }, [activeProjectId, currentUser?.organisationId]);

  // Lazy On-Demand Loader for Cross-Project Portfolio Views (Organisation-Scoped)
  useEffect(() => {
    const needsPortfolio =
      currentMainView === 'multi_project_dashboard' ||
      currentMainView === 'view_dashboards' ||
      currentMainView === 'indicator_library';

    if (!needsPortfolio || !currentUser?.organisationId) return;

    let isMounted = true;
    async function loadPortfolioScope() {
      const orgProjectIds = projects.map(p => p.id);
      if (orgProjectIds.length === 0) {
        setPortfolioIndicators([]);
        setPortfolioDataPoints([]);
        return;
      }

      setIsPortfolioLoading(true);
      try {
        const indRes = await mealApiClient.getIndicatorsPage({
          projectIds: orgProjectIds,
          page: 1,
          pageSize: 200
        });
        if (!isMounted) return;

        const orgInds = indRes.data?.items || [];
        setPortfolioIndicators(orgInds);

        if (currentMainView !== 'indicator_library' && orgInds.length > 0) {
          const dpRes = await mealApiClient.getBoundedDataPointsForIndicators(
            orgInds.map(i => i.id),
            100
          );
          if (isMounted && dpRes.success) {
            setPortfolioDataPoints(dpRes.data || []);
          }
        }
      } catch (e: any) {
        if (isMounted) {
          setError(e?.message || 'Failed to load organisation portfolio metrics.');
        }
      } finally {
        if (isMounted) {
          setIsPortfolioLoading(false);
        }
      }
    }

    loadPortfolioScope();
    return () => {
      isMounted = false;
    };
  }, [currentMainView, projects, currentUser?.organisationId]);

  const handleLoadMoreDataPoints = useCallback(async () => {
    if (!activeProjectId || dataPointsMeta.isLoadingMore || !dataPointsMeta.hasMore) return;
    const nextPage = dataPointsMeta.page + 1;
    setDataPointsMeta(prev => ({ ...prev, isLoadingMore: true }));
    try {
      const res = await mealApiClient.getDataPointsPage({
        projectId: activeProjectId,
        indicatorIds: indicators.map(i => i.id),
        page: nextPage,
        pageSize: 200
      });
      if (!res.success) {
        setError(res.error || 'Failed to load next page of data points.');
        setDataPointsMeta(prev => ({ ...prev, isLoadingMore: false }));
        return;
      }
      const nextItems = res.data?.items || [];
      setDataPoints(prev => {
        const existing = new Set(prev.map(d => d.id));
        return [...prev, ...nextItems.filter(d => !existing.has(d.id))];
      });
      setDataPointsMeta({
        totalCount: res.data?.totalCount ?? dataPointsMeta.totalCount,
        page: nextPage,
        hasMore: Boolean(res.data?.hasMore),
        isLoadingMore: false
      });
    } catch (e: any) {
      setError(e?.message || 'Failed to load additional data points.');
      setDataPointsMeta(prev => ({ ...prev, isLoadingMore: false }));
    }
  }, [activeProjectId, dataPointsMeta, indicators]);

  const handleLoadMoreProjects = useCallback(async () => {
    const orgId = currentUser?.organisationId;
    if (!orgId || projectsMeta.isLoadingMore || !projectsMeta.hasMore) return;
    const nextPage = projectsMeta.page + 1;
    setProjectsMeta(prev => ({ ...prev, isLoadingMore: true }));
    try {
      const res = await mealApiClient.getProjectsPage({ organisationId: orgId, page: nextPage, pageSize: 50 });
      if (res.success && res.data) {
        setProjects(prev => {
          const existing = new Set(prev.map(p => p.id));
          return [...prev, ...res.data!.items.filter(p => !existing.has(p.id))];
        });
        setProjectsMeta({
          totalCount: res.data.totalCount,
          page: nextPage,
          hasMore: res.data.hasMore,
          isLoadingMore: false
        });
      } else {
        setProjectsMeta(prev => ({ ...prev, isLoadingMore: false }));
      }
    } catch {
      setProjectsMeta(prev => ({ ...prev, isLoadingMore: false }));
    }
  }, [currentUser, projectsMeta]);

  // Intentionally do not force-redirect away from selected ribbon tabs when activeProjectId is null;
  // renderMainContent presents an inline project selector for project-scoped views instead.

  const activeProject = useMemo(() => {
    if (!activeProjectId) return null;
    return projects.find(p => p.id === activeProjectId) || null;
  }, [activeProjectId, projects]);

  const handleOpenModal = useCallback((type: ModalState['type'], data?: any) => {
    setModalState({ isOpen: true, type, data });
  }, []);

  const handleCloseModal = useCallback(() => {
    setModalState({ isOpen: false, type: null, data: undefined });
  }, []);

  // Project CRUD
  const handleCreateProject = useCallback(async (projectData: Omit<Project, 'id'>) => {
    let targetOrgId = currentUser?.organisationId || activeOrgId;
    if (!targetOrgId && currentUser) {
      const repaired = await accessControl.ensureCurrentUserWorkspace();
      targetOrgId = repaired?.organisationId || '';
    }
    if (!targetOrgId) {
      const msg = "Workspace organisation could not be resolved. Please sign out and sign back in.";
      setError(msg);
      throw new Error(msg);
    }
    setIsLoading(true); setError(null);
    try {
      const createdId = `proj_${Date.now()}`;
      const newProj: Project = { id: createdId, ...projectData, organisationId: targetOrgId };
      const res = await mealApiClient.saveProject(newProj);
      if (!res.success) {
        const msg = res.error || "Failed to create project in Supabase.";
        setError(msg);
        throw new Error(msg);
      }
      setProjects(prev => [newProj, ...prev]);
      setActiveProjectId(createdId);
      await mealApiClient.logAudit({
        organisationId: targetOrgId,
        projectId: createdId,
        actorName: currentUser?.name || 'User',
        actorRole: activeRole,
        action: 'Project Created',
        entityType: 'Project',
        entityId: createdId,
        details: `Created project "${projectData.name}"`
      });
      setActiveAppScreenTab('project_home'); 
      setCurrentMainView(null); 
    } catch (e: any) { 
      console.error("Error creating project: ", e); 
      const msg = e.message || "Failed to create project.";
      setError(msg);
      throw new Error(msg);
    } finally { 
      setIsLoading(false); 
    }
  }, [setActiveProjectId, activeOrgId, currentUser, activeRole]);

  const handleUpdateProjectDetails = useCallback(async (updatedProjectData: Project) => {
    setIsLoading(true); setError(null);
    try {
      const res = await mealApiClient.saveProject(updatedProjectData);
      if (!res.success) {
        const msg = res.error || "Failed to update project in Supabase.";
        setError(msg);
        throw new Error(msg);
      }
      setProjects(prev => prev.map(p => p.id === updatedProjectData.id ? updatedProjectData : p));
      await mealApiClient.logAudit({
        organisationId: updatedProjectData.organisationId || activeOrgId,
        projectId: updatedProjectData.id,
        actorName: currentUser?.name || 'User',
        actorRole: activeRole,
        action: 'Project Details Updated',
        entityType: 'Project',
        entityId: updatedProjectData.id,
        details: `Updated "${updatedProjectData.name}"`
      });
    } catch (e: any) { 
      console.error("Error updating project: ", e); 
      const msg = e.message || "Failed to update project details.";
      setError(msg);
      throw new Error(msg);
    } finally { 
      setIsLoading(false); 
    }
  }, [activeOrgId, currentUser, activeRole]);
  
  const handleDeleteProject = useCallback(async (projectId: string) => {
    setIsLoading(true); setError(null);
    try {
      const res = await mealApiClient.deleteProject(projectId);
      if (!res.success) {
        setError(res.error || "Failed to delete project from Supabase.");
        return;
      }
      setProjects(prev => prev.filter(p => p.id !== projectId));
      setIndicators(prev => prev.filter(i => i.projectId !== projectId));
      if (activeProjectId === projectId) {
        setActiveProjectId(null); setCurrentMainView(null); setActiveAppScreenTab('home');
      }
      await mealApiClient.logAudit({
        organisationId: currentUser?.organisationId || activeOrgId,
        projectId,
        actorName: currentUser?.name || 'User',
        actorRole: activeRole,
        action: 'Project Deleted',
        entityType: 'Project',
        entityId: projectId,
        details: 'Deleted project and associated indicators'
      });
    } catch (e: any) { 
      console.error("Error deleting project: ", e); 
      setError(e?.message || "Failed to delete project."); 
    } finally { 
      setIsLoading(false); 
    }
  }, [activeProjectId, setActiveProjectId, activeOrgId, currentUser, activeRole]);

  const handleRoleChange = useCallback((_role: UserRole) => {
    // Role changes must be enforced server-side in user_profiles, never spoofed client-side
    setError("Role changes must be configured by an administrator in Supabase user profiles.");
  }, []);

  const handleOrgChange = useCallback((_orgId: string) => {
    // Accounts are strictly isolated to their own organisation workspace.
  }, []);

  const handleSignOut = useCallback(async () => {
    await accessControl.signOut();
    setCurrentUser(null);
    setCurrentOrganisation(null);
    setActiveRole('viewer');
    setActiveOrgId('');
    setProjects([]);
    setIndicators([]);
    setDataPoints([]);
    setPortfolioIndicators([]);
    setPortfolioDataPoints([]);
    setSuccessStories([]);
    setLessonsLearned([]);
    setActiveTheoryOfChange(null);
    setActiveLogFrame(null);
    setActiveResultsChain(null);
    setActiveProjectId(null);
    setCurrentMainView(null);
    setActiveAppScreenTab('home');
    mealApiClient.clearCache();
  }, [setActiveProjectId]);

  const handleSelectProject = useCallback((projectId: string, options?: { stayInView?: boolean }) => {
    confirmNavigation(() => {
      setActiveProjectId(projectId);
      if (options?.stayInView) {
        setActiveAppScreenTab(prevTab => {
          updateHistory(prevTab, currentMainView, projectId);
          return prevTab;
        });
      } else {
        setCurrentMainView(null);
        setActiveAppScreenTab('project_home');
        updateHistory('project_home', null, projectId);
      }
    });
  }, [confirmNavigation, setActiveProjectId, updateHistory, currentMainView]);

  const handleGoHome = useCallback(() => {
    confirmNavigation(() => {
      setActiveProjectId(null);
      setCurrentMainView(null);
      setActiveAppScreenTab('home');
      updateHistory('home', null, null);
    });
  }, [confirmNavigation, setActiveProjectId, updateHistory]);

  const navigateToView = useCallback((view: FeatureViewType | null, preferredTab?: RibbonTabId) => {
    confirmNavigation(() => {
      const targetTab = preferredTab || getRibbonTabForView(view, [
        { id: 'home', title: 'Application Home', groups: [] },
        { id: 'meal_workspace', title: 'MEAL Workspace', groups: [] },
        { id: 'project_home', title: 'Project Space', groups: [] },
        { id: 'frameworks', title: 'M&E Frameworks', groups: [] },
        { id: 'data_management', title: 'Data & Datasets', groups: [] },
        { id: 'analysis_reporting', title: 'Analysis & Reports', groups: [] },
        { id: 'learning_collaboration', title: 'Learning & Team', groups: [] },
        { id: 'task_project_management', title: 'Tasks & Workflow', groups: [] },
        { id: 'admin', title: 'System Admin', groups: [] }
      ]);
      setCurrentMainView(view);
      setActiveAppScreenTab(targetTab);
      updateHistory(targetTab, view, activeProjectId);
    });
  }, [confirmNavigation, updateHistory, activeProjectId]);

  const handleTabSelect = useCallback((tabId: RibbonTabId) => {
    confirmNavigation(() => {
      setActiveAppScreenTab(tabId);
      if (tabId === 'home') {
        setActiveProjectId(null);
        setCurrentMainView(null);
        updateHistory('home', null, null);
        return;
      }
      const nextView = getDefaultViewForRibbonTab(tabId);
      setCurrentMainView(nextView);
      updateHistory(tabId, nextView, activeProjectId);
    });
  }, [confirmNavigation, activeProjectId, updateHistory, setActiveProjectId]);

  const logAudit = useCallback((params: { action: string; entityType: string; entityId: string; details: string; performedBy?: string }) => {
    const orgId = activeProject?.organisationId || currentUser?.organisationId || activeOrgId;
    if (!orgId) return;
    mealApiClient.logAudit({
      organisationId: orgId,
      projectId: activeProject?.id,
      actorName: currentUser?.name || params.performedBy || activeRole,
      actorRole: activeRole,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      details: `${params.details} (Actor: ${params.performedBy || activeRole})`
    });
  }, [activeProject, activeRole, currentUser, activeOrgId]);

  // Indicator CRUD
  // Indicator CRUD
  const handleAddIndicator = useCallback(async (indicatorData: Omit<Indicator, 'id'>) => {
    if (!activeProject) {
      const msg = "Active project not available.";
      setError(msg);
      throw new Error(msg);
    }
    if (!accessControl.canMutateIndicator()) {
      const msg = "Access Denied: Donors, field enumerators, and read-only roles cannot create indicators.";
      setError(msg);
      throw new Error(msg);
    }
    setIsLoading(true); setError(null);
    try {
      const newInd: Indicator = {
        id: 'ind_' + Date.now(),
        ...indicatorData,
        projectId: activeProject.id,
        statusThresholds: indicatorData.statusThresholds || { ...DEFAULT_STATUS_THRESHOLDS }
      };
      const res = await mealApiClient.saveIndicator(newInd);
      if (!res.success) {
        throw new Error(res.error || "Failed to save indicator to Supabase.");
      }
      const savedInd = res.data || newInd;
      setIndicators(prev => [savedInd, ...prev]);
      setPortfolioIndicators(prev => prev.length > 0 ? [savedInd, ...prev] : prev);
      logAudit({ action: 'CREATE', entityType: 'indicator', entityId: savedInd.id, details: `Created indicator: ${savedInd.name}`, performedBy: activeRole });
      recordDocumentVersion({
        organisationId: activeProject.organisationId || currentUser?.organisationId || activeOrgId,
        projectId: activeProject.id,
        entityType: 'indicator',
        entityId: savedInd.id,
        changeSummary: `Created indicator "${savedInd.name}" (Target: ${savedInd.targetValue} ${savedInd.unitOfMeasure})`,
        snapshotData: savedInd
      }).catch(() => {});
      return savedInd;
    } catch (e: any) { 
      console.warn("Error adding indicator: ", e);
      const msg = e.message || "Failed to add indicator.";
      setError(msg);
      throw new Error(msg);
    } 
    finally { setIsLoading(false); }
  }, [activeProject, activeRole, currentUser?.organisationId, activeOrgId, logAudit]);

  const handleEditIndicator = useCallback(async (updatedIndicatorData: Indicator): Promise<Indicator> => {
    if (!accessControl.canMutateIndicator()) {
      const msg = "Access Denied: Donors, field enumerators, and read-only roles cannot edit indicators.";
      setError(msg);
      throw new Error(msg);
    }
    setIsLoading(true); setError(null);
    try {
      const res = await mealApiClient.saveIndicator(updatedIndicatorData);
      if (!res.success) {
        throw new Error(res.error || "Failed to update indicator in Supabase.");
      }
      const savedInd = res.data || updatedIndicatorData;
      setIndicators(prev => prev.map(ind => ind.id === savedInd.id ? savedInd : ind));
      setPortfolioIndicators(prev => prev.map(ind => ind.id === savedInd.id ? savedInd : ind));
      logAudit({ action: 'UPDATE', entityType: 'indicator', entityId: savedInd.id, details: `Updated indicator: ${savedInd.name}`, performedBy: activeRole });
      recordDocumentVersion({
        organisationId: activeProject?.organisationId || currentUser?.organisationId || activeOrgId,
        projectId: savedInd.projectId,
        entityType: 'indicator',
        entityId: savedInd.id,
        changeSummary: `Updated indicator "${savedInd.name}"`,
        snapshotData: savedInd
      }).catch(() => {});
      return savedInd;
    } catch (e: any) { 
      console.warn("Error updating indicator: ", e);
      const msg = e.message || "Failed to update indicator.";
      setError(msg);
      throw new Error(msg);
    } 
    finally { setIsLoading(false); }
  }, [activeProject, activeRole, currentUser?.organisationId, activeOrgId, logAudit]);

  const handleUpsertIndicatorFromWorkspace = useCallback(async (ind: Indicator): Promise<Indicator> => {
    const exists = indicators.some(existing => existing.id === ind.id);
    if (exists) {
      return await handleEditIndicator(ind);
    } else {
      const { id: _ignoreId, ...rest } = ind;
      return await handleAddIndicator(rest);
    }
  }, [indicators, handleAddIndicator, handleEditIndicator]);
  
  const handleDeleteIndicator = useCallback(async (indicatorId: string) => {
    if (!accessControl.canMutateIndicator()) {
      setError("Access Denied: Donors, field enumerators, and read-only roles cannot delete indicators.");
      return;
    }
    setIsLoading(true); setError(null);
    try {
      const res = await mealApiClient.deleteIndicator(indicatorId);
      if (!res.success) {
        setError(res.error || "Failed to delete indicator from Supabase.");
        return;
      }
      setIndicators(prev => prev.filter(ind => ind.id !== indicatorId));
      setDataPoints(prev => prev.filter(dp => dp.indicatorId !== indicatorId));
      logAudit({ action: 'DELETE', entityType: 'indicator', entityId: indicatorId, details: `Deleted indicator ${indicatorId}`, performedBy: activeRole });
    } catch (e: any) { 
      console.warn("Error deleting indicator: ", e);
      setError(e?.message || "Failed to delete indicator.");
    } 
    finally { setIsLoading(false); }
  }, [activeRole, logAudit]);

  // DataPoint Direct Handlers for Submissions, Import & Cleaning
  const handleAddDataPointRaw = useCallback(async (dataPointData: Omit<DataPoint, 'id'>) => {
    if (accessControl.isReadOnly()) {
      const msg = "Access Denied: Donors have read-only access and cannot add data points.";
      setError(msg);
      throw new Error(msg);
    }
    setIsLoading(true);
    try {
      const newDp: DataPoint = {
        id: 'dp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        ...dataPointData,
        projectId: dataPointData.projectId || activeProjectId || undefined,
        tags: dataPointData.tags || {}
      };
      const res = await mealApiClient.saveDataPoint(newDp);
      if (!res.success) {
        throw new Error(res.error || "Failed to save data point to Supabase.");
      }
      const savedDp = res.data || newDp;
      setDataPoints(prev => [savedDp, ...prev]);
      setDataPointsMeta(prev => ({ ...prev, totalCount: prev.totalCount + 1 }));
      logAudit({ action: 'CREATE', entityType: 'datapoint', entityId: savedDp.id, details: `Added data point: ${savedDp.actualValue} for indicator ${savedDp.indicatorId}`, performedBy: activeRole });
    } catch (e: any) {
      const msg = e.message || "Failed to save data point.";
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [activeProjectId, activeRole, logAudit]);

  const handleUpdateDataPointRaw = useCallback(async (updatedDp: DataPoint) => {
    if (accessControl.isReadOnly()) {
      const msg = "Access Denied: Donors have read-only access and cannot clean or update data points.";
      setError(msg);
      throw new Error(msg);
    }
    setIsLoading(true);
    try {
      const dpWithProject: DataPoint = {
        ...updatedDp,
        projectId: updatedDp.projectId || activeProjectId || undefined
      };
      const res = await mealApiClient.saveDataPoint(dpWithProject);
      if (!res.success) {
        throw new Error(res.error || "Failed to update data point in Supabase.");
      }
      const savedDp = res.data || dpWithProject;
      setDataPoints(prev => prev.map(dp => dp.id === savedDp.id ? savedDp : dp));
      logAudit({ action: 'UPDATE', entityType: 'datapoint', entityId: savedDp.id, details: `Cleaned/Updated data point ${savedDp.id}: ${savedDp.actualValue} (${savedDp.verificationStatus})`, performedBy: activeRole });
    } catch (e: any) {
      const msg = e.message || "Failed to update data point.";
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [activeProjectId, activeRole, logAudit]);

  // DataPoint Modal CRUD
  const handleAddDataPoint = useCallback(async (dataPointData: Omit<DataPoint, 'id' | 'indicatorId'>) => {
    const modalData = modalState.data as ModalDataAddDataPoint | undefined;
    if (!modalData?.indicator?.id) { setError("Indicator information missing."); return; }
    await handleAddDataPointRaw({
      ...dataPointData,
      indicatorId: modalData.indicator.id,
      projectId: modalData.indicator.projectId || activeProjectId || undefined
    });
  }, [modalState.data, handleAddDataPointRaw, activeProjectId]);

  // Success Story CRUD (Supabase)
  const handleAddSuccessStory = useCallback(async (storyData: Omit<SuccessStory, 'id' | 'projectId'>) => {
    if (!activeProjectId) {
      const msg = "Active project not available.";
      setError(msg);
      throw new Error(msg);
    }
    setIsLoading(true); setError(null);
    try {
      const newStory: SuccessStory = {
        id: `story_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        projectId: activeProjectId,
        ...storyData
      };
      const res = await mealApiClient.saveSuccessStory(newStory);
      if (!res.success) {
        throw new Error(res.error || "Failed to save success story to Supabase.");
      }
      setSuccessStories(prev => [newStory, ...prev]);
      logAudit({ action: 'CREATE', entityType: 'success_story', entityId: newStory.id, details: `Added success story: ${newStory.title}`, performedBy: activeRole });
    } catch (e: any) {
      console.warn("Error adding success story: ", e);
      const msg = e?.message || "Failed to add success story.";
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [activeProjectId, activeRole, logAudit]);

  const handleEditSuccessStory = useCallback(async (updatedStory: SuccessStory) => {
    setIsLoading(true); setError(null);
    try {
      const res = await mealApiClient.saveSuccessStory(updatedStory);
      if (!res.success) {
        throw new Error(res.error || "Failed to update success story in Supabase.");
      }
      setSuccessStories(prev => prev.map(s => s.id === updatedStory.id ? updatedStory : s));
      logAudit({ action: 'UPDATE', entityType: 'success_story', entityId: updatedStory.id, details: `Updated success story: ${updatedStory.title}`, performedBy: activeRole });
    } catch (e: any) {
      console.warn("Error updating success story: ", e);
      const msg = e?.message || "Failed to update success story.";
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [activeRole, logAudit]);

  const handleDeleteSuccessStory = useCallback(async (storyId: string) => {
    setIsLoading(true); setError(null);
    try {
      const res = await mealApiClient.deleteSuccessStory(storyId);
      if (!res.success) {
        setError(res.error || "Failed to delete success story from Supabase.");
        return;
      }
      setSuccessStories(prev => prev.filter(s => s.id !== storyId));
      logAudit({ action: 'DELETE', entityType: 'success_story', entityId: storyId, details: `Deleted success story ${storyId}`, performedBy: activeRole });
    } catch (e: any) {
      console.warn("Error deleting success story: ", e);
      setError(e?.message || "Failed to delete success story.");
    } finally {
      setIsLoading(false);
    }
  }, [activeRole, logAudit]);

  // Lesson Learned CRUD (Supabase)
  const handleAddLessonLearned = useCallback(async (lessonData: Omit<LessonLearned, 'id' | 'projectId'>) => {
    if (!activeProjectId) {
      const msg = "Active project not available.";
      setError(msg);
      throw new Error(msg);
    }
    setIsLoading(true); setError(null);
    try {
      const newLesson: LessonLearned = {
        id: `lesson_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        projectId: activeProjectId,
        ...lessonData
      };
      const res = await mealApiClient.saveLessonLearned(newLesson);
      if (!res.success) {
        throw new Error(res.error || "Failed to save lesson learned to Supabase.");
      }
      setLessonsLearned(prev => [newLesson, ...prev]);
      logAudit({ action: 'CREATE', entityType: 'lesson_learned', entityId: newLesson.id, details: `Documented lesson learned: ${newLesson.title}`, performedBy: activeRole });
    } catch (e: any) {
      console.warn("Error adding lesson learned: ", e);
      const msg = e?.message || "Failed to add lesson learned.";
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [activeProjectId, activeRole, logAudit]);

  const handleEditLessonLearned = useCallback(async (updatedLesson: LessonLearned) => {
    setIsLoading(true); setError(null);
    try {
      const res = await mealApiClient.saveLessonLearned(updatedLesson);
      if (!res.success) {
        throw new Error(res.error || "Failed to update lesson learned in Supabase.");
      }
      setLessonsLearned(prev => prev.map(l => l.id === updatedLesson.id ? updatedLesson : l));
      logAudit({ action: 'UPDATE', entityType: 'lesson_learned', entityId: updatedLesson.id, details: `Updated lesson learned: ${updatedLesson.title}`, performedBy: activeRole });
    } catch (e: any) {
      console.warn("Error updating lesson learned: ", e);
      const msg = e?.message || "Failed to update lesson learned.";
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [activeRole, logAudit]);

  const handleDeleteLessonLearned = useCallback(async (lessonId: string) => {
    setIsLoading(true); setError(null);
    try {
      const res = await mealApiClient.deleteLessonLearned(lessonId);
      if (!res.success) {
        setError(res.error || "Failed to delete lesson learned from Supabase.");
        return;
      }
      setLessonsLearned(prev => prev.filter(l => l.id !== lessonId));
      logAudit({ action: 'DELETE', entityType: 'lesson_learned', entityId: lessonId, details: `Deleted lesson learned ${lessonId}`, performedBy: activeRole });
    } catch (e: any) {
      console.warn("Error deleting lesson learned: ", e);
      setError(e?.message || "Failed to delete lesson learned.");
    } finally {
      setIsLoading(false);
    }
  }, [activeRole, logAudit]);

  // Framework Save Handlers
  const handleSaveTheoryOfChange = useCallback(async (data: TheoryOfChangeFramework) => {
    if (!activeProjectId) { setError("Active project not available."); throw new Error("Active project not available."); }
    setIsLoading(true); setError(null);
    try {
      const saveData = { ...data, id: data.id || `toc_${activeProjectId}`, projectId: activeProjectId, lastUpdated: new Date().toISOString() };
      const res = await mealApiClient.saveTheoryOfChange(saveData);
      if (!res.success) {
        throw new Error(res.error || "Failed to save Theory of Change data.");
      }
      setActiveTheoryOfChange(saveData);
      recordDocumentVersion({
        organisationId: activeProject?.organisationId || currentUser?.organisationId || activeOrgId,
        projectId: activeProjectId,
        entityType: 'theory_of_change',
        entityId: saveData.id,
        changeSummary: 'Saved Theory of Change update',
        snapshotData: saveData
      }).catch(() => {});
    } catch (e: any) { 
      console.warn("Error saving ToC data:", e); 
      setError(e.message || "Failed to save Theory of Change data."); 
      throw e;
    } 
    finally { setIsLoading(false); }
  }, [activeProjectId, activeProject, currentUser?.organisationId, activeOrgId]);

  const handleSaveLogFrame = useCallback(async (data: LogFrameFramework) => {
    if (!activeProjectId) { setError("Active project not available."); throw new Error("Active project not available."); }
    setIsLoading(true); setError(null);
    try {
      const saveData = { ...data, id: data.id || `lf_${activeProjectId}`, projectId: activeProjectId, lastUpdated: new Date().toISOString() };
      const res = await mealApiClient.saveLogFrame(saveData);
      if (!res.success) {
        throw new Error(res.error || "Failed to save LogFrame data.");
      }
      setActiveLogFrame(saveData);
      recordDocumentVersion({
        organisationId: activeProject?.organisationId || currentUser?.organisationId || activeOrgId,
        projectId: activeProjectId,
        entityType: 'logical_framework',
        entityId: saveData.id,
        changeSummary: 'Saved Logical Framework matrix update',
        snapshotData: saveData
      }).catch(() => {});
    } catch (e: any) { 
      console.warn("Error saving LogFrame data:", e); 
      setError(e.message || "Failed to save LogFrame data."); 
      throw e;
    } 
    finally { setIsLoading(false); }
  }, [activeProjectId, activeProject, currentUser?.organisationId, activeOrgId]);

  const handleSaveResultsChain = useCallback(async (data: ResultsChainFramework) => {
    if (!activeProjectId) { setError("Active project not available."); throw new Error("Active project not available."); }
    setIsLoading(true); setError(null);
    try {
      const saveData = { ...data, id: data.id || `rc_${activeProjectId}`, projectId: activeProjectId, lastUpdated: new Date().toISOString() };
      const res = await mealApiClient.saveResultsChain(saveData);
      if (!res.success) {
        throw new Error(res.error || "Failed to save Results Chain data.");
      }
      setActiveResultsChain(saveData);
      recordDocumentVersion({
        organisationId: activeProject?.organisationId || currentUser?.organisationId || activeOrgId,
        projectId: activeProjectId,
        entityType: 'results_chain',
        entityId: saveData.id,
        changeSummary: 'Saved Results Chain update',
        snapshotData: saveData
      }).catch(() => {});
    } catch (e: any) { 
      console.warn("Error saving Results Chain data:", e); 
      setError(e.message || "Failed to save Results Chain data."); 
      throw e;
    } 
    finally { setIsLoading(false); }
  }, [activeProjectId, activeProject, currentUser?.organisationId, activeOrgId]);

  const handleLoadFrameworkTemplate = useCallback((type: FrameworkTemplateType, templateData: any) => {
    if (!activeProject) {
        setError("Please select or create a project first to load a template into.");
        return;
    }
    setError(null); // Clear previous errors

    // Create a new object for the state, ensuring no old 'id' is carried over from template
    // This makes the loaded template effectively "new" for this project until saved.
    const baseDataForState = {
        ...templateData, // Spread the content of the template
        projectId: activeProject.id,
        lastUpdated: new Date().toISOString(),
        id: undefined // Explicitly undefined, so saving creates a new Firestore doc or updates if one already exists for this project
    };
    
    // Check if a framework for this project already exists in Firestore, if so, preserve its ID.
    // This logic relies on the onSnapshot listeners correctly populating activeTheoryOfChange etc.
    // with existing data (including ID) if it's there.

    if (type === 'toc') {
        setActiveTheoryOfChange(prev => ({ ...(prev || {}), ...baseDataForState, id: prev?.id || undefined } as TheoryOfChangeFramework));
        setCurrentMainView('toc_designer');
        setActiveAppScreenTab('frameworks');
    } else if (type === 'logframe') {
        setActiveLogFrame(prev => ({ ...(prev || {}), ...baseDataForState, id: prev?.id || undefined } as LogFrameFramework));
        setCurrentMainView('logframe_designer');
        setActiveAppScreenTab('frameworks');
    } else if (type === 'results_chain') {
        setActiveResultsChain(prev => ({ ...(prev || {}), ...baseDataForState, id: prev?.id || undefined } as ResultsChainFramework));
        setCurrentMainView('results_framework_designer');
        setActiveAppScreenTab('frameworks');
    }
}, [activeProject, setActiveTheoryOfChange, setActiveLogFrame, setActiveResultsChain, setCurrentMainView, setActiveAppScreenTab, setError]);


  const projectIndicators = useMemo(() => {
    if (!activeProject) return [];
    return indicators.filter(ind => ind.projectId === activeProject.id);
  }, [activeProject, indicators]);


  const canManageProjects = accessControl.canMutateProject();
  const canManageIndicators = accessControl.canMutateIndicator();
  const isAdminUser = activeRole === 'platform_admin' || activeRole === 'org_admin';

  const homeScreenRibbonTabs = useMemo((): RibbonTabConfig[] => [
    {
      id: 'home', title: 'Application Home', icon: <HomeIcon />,
      groups: [
        { 
          id: 'g_projects', title: 'Projects', 
          buttons: [
            { id: 'b_create_project', label: 'New Project', icon: <PlusIcon className="w-5 h-5 mb-1 text-primary"/>, onClick: () => handleOpenModal('CREATE_PROJECT'), tooltip: canManageProjects ? 'Start a new M&E project' : 'Requires Project Manager or Admin role', disabled: !canManageProjects },
          ]
        },
        {
          id: 'g_general_tools_home', title: 'General Tools',
          buttons: [
             { id: 'b_global_meal_workspace_home', label: 'MEAL Workspace', icon: <BriefcaseIcon className="w-5 h-5 mb-1 text-primary"/>, onClick: () => navigateToView('meal_workspace', 'meal_workspace'), tooltip: 'Central Organisation & Project MEAL Workspace' },
             { id: 'b_global_activity_tracker_home', label: 'Activity Tracker', icon: <CalendarIcon className="w-5 h-5 mb-1 text-amber-600"/>, onClick: () => navigateToView('meal_activity_tracker', 'task_project_management'), tooltip: 'Organisation MEAL Activity & Deadline Tracker' },
             { id: 'b_global_indicator_lib_home', label: 'Indicator Library', icon: <BookOpenIcon className="w-5 h-5 mb-1"/>, onClick: () => navigateToView('indicator_library', 'project_home'), tooltip: 'View all indicators across all projects' },
             { id: 'b_global_multi_proj_dash_home', label: 'Multi-Project View', icon: <CollectionIcon className="w-5 h-5 mb-1"/>, onClick: () => navigateToView('multi_project_dashboard', 'analysis_reporting'), tooltip: 'Compare indicators across multiple projects' },
             { id: 'b_global_evaluations_home', label: 'Evaluations', icon: <DocumentReportIcon className="w-5 h-5 mb-1 text-indigo-600"/>, onClick: () => navigateToView('evaluation_management', 'learning_collaboration'), tooltip: 'Portfolio evaluation studies (OECD-DAC)' },
             { id: 'b_global_fcm_home', label: 'Safeguarding / FCM', icon: <ShieldCheckIcon className="w-5 h-5 mb-1 text-rose-600"/>, onClick: () => navigateToView('accountability_safeguarding', 'learning_collaboration'), tooltip: 'Complaints and community feedback mechanism' },
             { id: 'b_pirs_templates_home', label: 'PIRS Templates', icon: <DocumentDuplicateIcon className="w-5 h-5 mb-1"/>, onClick: () => navigateToView('pirs_templates', 'frameworks'), tooltip: 'View PIRS templates (Global)' },
          ]
        },
         ...(isAdminUser ? [{
            id: 'g_system_access_home', title: 'System Admin',
             buttons: [
                { id: 'b_admin_users_home', label: 'Users & Roles', icon: <UsersIcon className="w-5 h-5 mb-1"/>, onClick: () => navigateToView('manage_users', 'admin'), tooltip: 'Manage system users and roles (Admin)' },
             ]
         }] : [])
      ]
    },
    {
      id: 'meal_workspace', title: 'MEAL Workspace', icon: <BriefcaseIcon />,
      groups: [
        {
          id: 'g_mw_hub_home', title: 'Central Workspace',
          buttons: [
            { id: 'b_mw_open_home', label: 'Workspace Hub', icon: <BriefcaseIcon className="w-5 h-5 mb-1 text-primary"/>, onClick: () => navigateToView('meal_workspace', 'meal_workspace'), tooltip: 'Organisation & 16-Section Project MEAL Workspace' },
            { id: 'b_mw_flow_home', label: 'Flow Map', icon: <ShareIcon className="w-5 h-5 mb-1 text-emerald-600"/>, onClick: () => navigateToView('programme_flow_map', 'meal_workspace'), tooltip: 'Interactive Programme Flow Map' },
            { id: 'b_mw_pdf_home', label: 'PDF Studio', icon: <DocumentReportIcon className="w-5 h-5 mb-1 text-indigo-600"/>, onClick: () => navigateToView('pdf_studio', 'meal_workspace'), tooltip: 'Professional PDF Dossier & Report Generator' },
            { id: 'b_mw_tracker_home', label: 'Activity Tracker', icon: <CalendarIcon className="w-5 h-5 mb-1 text-amber-600"/>, onClick: () => navigateToView('meal_activity_tracker', 'task_project_management'), tooltip: 'MEAL Activity Scheduler & Calendar' },
          ]
        }
      ]
    }
  ], [handleOpenModal, navigateToView, canManageProjects, isAdminUser]);

  const projectScreenRibbonTabs = useMemo((): RibbonTabConfig[] => {
    const createViewSetter = (view: FeatureViewType | null, targetTab?: RibbonTabId) => () => {
      navigateToView(view, targetTab);
    };
    
    const isProjectContext = !!activeProject; 

    return [
      {
        id: 'meal_workspace', title: 'MEAL Workspace', icon: <BriefcaseIcon />,
        groups: [
          {
            id: 'g_mw_project', title: 'Central Workspace',
            buttons: [
              { id: 'b_mw_hub', label: 'MEAL Hub', icon: <BriefcaseIcon className="w-5 h-5 mb-1 text-primary"/>, onClick: createViewSetter('meal_workspace', 'meal_workspace'), tooltip: 'Open Organisation & 16-Section Project MEAL Workspace' },
              { id: 'b_mw_flow', label: 'Flow Map', icon: <ShareIcon className="w-5 h-5 mb-1 text-emerald-600"/>, onClick: createViewSetter('programme_flow_map', 'meal_workspace'), tooltip: 'Interactive Visual Programme Flow Diagram' },
              { id: 'b_mw_pdf', label: 'PDF Export', icon: <DocumentReportIcon className="w-5 h-5 mb-1 text-indigo-600"/>, onClick: createViewSetter('pdf_studio', 'meal_workspace'), tooltip: 'Export Professional Dossiers, Frameworks & Reports to PDF' },
              { id: 'b_mw_activities', label: 'Activity Tracker', icon: <CalendarIcon className="w-5 h-5 mb-1 text-amber-600"/>, onClick: createViewSetter('meal_activity_tracker', 'task_project_management'), tooltip: 'MEAL Activity Tracker & Calendar' },
            ]
          }
        ]
      },
      { 
        id: 'project_home', title: 'Project Space', icon: <BriefcaseIcon />,
        groups: [
           { 
            id: 'g_p_navigation', title: 'Navigation', 
            buttons: [
              { id: 'b_app_home', label: 'App Home', icon: <HomeIcon className="w-5 h-5 mb-1"/>, onClick: handleGoHome, tooltip: 'Back to all projects list' },
              { id: 'b_view_indicators_main', label: 'Indicators', icon: <ViewListIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter(null, 'project_home'), tooltip: 'Show project indicator dashboard (Cards)' },
              { id: 'b_p_indicator_table', label: 'ITT', icon: <TableCellsIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('indicator_tracking_table', 'project_home'), tooltip: 'Interactive Indicator Tracking Table' },
            ]
          },
          {
            id: 'g_p_details_config', title: 'Project Config',
            buttons: [
              { id: 'b_p_project_settings', label: 'Edit Details', icon: <EditIcon className="w-5 h-5 mb-1"/>, onClick: () => handleOpenModal('EDIT_PROJECT_DETAILS', activeProject), tooltip: 'Edit project name, description, dates', disabled: !isProjectContext || !canManageProjects },
            ]
          },
          {
            id: 'g_p_core_indicators', title: 'Indicator Mgt.',
            buttons: [
              { id: 'b_p_add_indicator', label: 'Add Indicator', icon: <PlusIcon className="w-5 h-5 mb-1 text-primary"/>, onClick: () => handleOpenModal('ADD_INDICATOR'), tooltip: 'Define a new indicator for this project (includes target setting, metadata)', disabled: !isProjectContext || !canManageIndicators },
              { id: 'b_p_indicator_lib', label: 'Global Library', icon: <BookOpenIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('indicator_library', 'project_home'), tooltip: 'Access indicator library (all projects)' },
              { id: 'b_p_pirs', label: 'PIRS Templates', icon: <DocumentDuplicateIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('pirs_templates', 'frameworks'), tooltip: 'View Performance Indicator Reference Sheet templates' },
            ]
          },
        ]
      },
      { 
        id: 'frameworks', title: 'M&E Frameworks', icon: <FrameworkIcon/>,
        groups: [ 
          {
            id: 'g_f_design_tools', title: 'Design Tools',
            buttons: [
              { id: 'b_f_logframe', label: 'LogFrame', icon: <FrameworkIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('logframe_designer', 'frameworks'), tooltip: 'Design or view Logistical Framework' },
              { id: 'b_f_toc', label: 'ToC Editor', icon: <LightBulbIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('toc_designer', 'frameworks'), tooltip: 'Design or view Theory of Change' },
              { id: 'b_f_results_framework', label: 'Results Chain', icon: <ShareIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('results_framework_designer', 'frameworks'), tooltip: 'Design or view Results Chain' },
              { id: 'b_f_programme_flow', label: 'Flow Map', icon: <ShareIcon className="w-5 h-5 mb-1 text-emerald-600"/>, onClick: createViewSetter('programme_flow_map', 'meal_workspace'), tooltip: 'Interactive Programme Flow Map & Gap Diagnostics' },
              { id: 'b_f_risk_register', label: 'Risk Register', icon: <ShieldCheckIcon className="w-5 h-5 mb-1 text-amber-500"/>, onClick: createViewSetter('risk_register', 'frameworks'), tooltip: '5x5 Risk matrix, mitigations & early warning triggers' },
            ]
          }
        ]
      },
      { 
        id: 'data_management', title: 'Data & Sheets', icon: <DataIcon/>,
        groups: [ 
          {
            id: 'g_dm_periods_datasets', title: 'Periods & Data Sheets',
            buttons: [
              { id: 'b_dm_period_tracking', label: 'Period Tracker', icon: <TableCellsIcon className="w-5 h-5 mb-1 text-primary"/>, onClick: createViewSetter('data_period_tracking', 'data_management'), tooltip: 'Period reporting grid, manual or sheet-linked indicators & period comparison' },
              { id: 'b_dm_datasets', label: 'Data Sheets', icon: <CollectionIcon className="w-5 h-5 mb-1 text-emerald-600"/>, onClick: createViewSetter('datasets_workspace', 'data_management'), tooltip: 'Excel-like Data Sheets, formula columns, CSV/Excel import & pivot breakdowns' },
            ]
          },
          {
            id: 'g_dm_collection_forms', title: 'Field Data Studio',
            buttons: [
              { id: 'b_dm_form_builder', label: 'Form Studio', icon: <PencilAltIcon className="w-5 h-5 mb-1 text-primary"/>, onClick: createViewSetter('form_builder', 'data_management'), tooltip: 'Split-pane Questionnaire Designer with Skip Logic & Smart Validations' },
              { id: 'b_dm_mobile_sync', label: 'Field Collect', icon: <DevicePhoneMobileIcon className="w-5 h-5 mb-1 text-emerald-600"/>, onClick: createViewSetter('mobile_app_sync', 'data_management'), tooltip: 'Offline/Online Field Collection with GPS, Audio & Photos' },
              { id: 'b_dm_submissions_queue', label: 'Collection Dash', icon: <ShieldCheckIcon className="w-5 h-5 mb-1 text-amber-600"/>, onClick: createViewSetter('form_submissions', 'data_management'), tooltip: 'Quality Flags, Submission Audit, CSV Export & Data Sheet Sync' },
              { id: 'b_dm_form_templates', label: 'Form Templates', icon: <DocumentDuplicateIcon className="w-5 h-5 mb-1" />, onClick: createViewSetter('form_templates', 'data_management'), tooltip: 'Use preloaded standard templates' },
            ]
          },
          {
            id: 'g_dm_import_export', title: 'Manage Data',
            buttons: [
              { id: 'b_dm_import_data', label: 'Import Data', icon: <ArrowUpTrayIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('import_data', 'data_management'), tooltip: 'Import data from files (Excel, CSV)' },
              { id: 'b_dm_export_data', label: 'Export Data', icon: <DownloadIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('export_data', 'data_management'), tooltip: 'Export project raw data (CSV)' },
              { id: 'b_dm_data_cleaning', label: 'Data Cleaning', icon: <ShieldCheckIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('data_cleaning_tools', 'data_management'), tooltip: 'Tools for data cleaning and validation' },
            ]
          },
        ]
      },
      { 
        id: 'analysis_reporting', title: 'Analysis & Reports', icon: <DocumentReportIcon/>,
        groups: [
          {
            id: 'g_ar_stats_analysis', title: 'Statistics',
            buttons: [
              { id: 'b_ar_analysis_stats', label: 'Analysis & Stats', icon: <ChartBarIcon className="w-5 h-5 mb-1 text-primary"/>, onClick: createViewSetter('analysis_stats', 'analysis_reporting'), tooltip: 'Descriptive statistics, paired/independent t-tests & one-way ANOVA' },
            ]
          },
          {
            id: 'g_ar_dashboards', title: 'Dashboards',
            buttons: [
              { id: 'b_ar_view_dashboards', label: 'View Dashboards', icon: <ChartBarIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('view_dashboards', 'analysis_reporting'), tooltip: 'Access project dashboards' },
              { id: 'b_ar_multi_proj_dash', label: 'Compare Projects', icon: <CollectionIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('multi_project_dashboard', 'analysis_reporting'), tooltip: 'Multi-project comparison dashboard' },
            ]
          },
           {
            id: 'g_ar_analytics_visuals', title: 'Analytics & Visuals',
            buttons: [
                { id: 'b_ar_project_map', label: 'GIS / Maps', icon: <MapIcon className="w-5 h-5 mb-1 text-emerald-600"/>, onClick: createViewSetter('project_map', 'analysis_reporting'), tooltip: 'Interactive GIS spatial project map' },
                { id: 'b_ar_ai_insights', label: 'AI Insights', icon: <SparklesIcon className="w-5 h-5 mb-1 text-secondary"/>, onClick: createViewSetter('ai_insights', 'analysis_reporting'), tooltip: 'Analytical insights & performance diagnostics' },
                { id: 'b_ar_export_visuals', label: 'Export Visuals', icon: <DownloadIcon className="w-5 h-5 mb-1" />, onClick: createViewSetter('export_visuals', 'analysis_reporting'), tooltip: 'Export charts and dashboards' },
            ]
          },
          {
            id: 'g_ar_reporting_docs', title: 'Reporting',
            buttons: [
               { id: 'b_ar_gen_report', label: 'Generate Report', icon: <DocumentReportIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('generate_report', 'analysis_reporting'), tooltip: 'Generate official MEAL reports with frozen snapshots' },
               { id: 'b_ar_report_templates', label: 'Report Templates', icon: <DocumentDuplicateIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('report_templates', 'analysis_reporting'), tooltip: 'Manage report templates' },
            ]
          },
        ]
      },
      { 
        id: 'learning_collaboration', title: 'Learning & Team', icon: <UsersIcon/>,
        groups: [
            {
                id: 'g_lc_knowledge', title: 'Knowledge Base',
                buttons: [
                    { id: 'b_lc_success_stories', label: 'Success Stories', icon: <BookOpenIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('success_stories_repo', 'learning_collaboration'), tooltip: 'Repository of success stories / case studies' },
                    { id: 'b_lc_lessons_learned', label: 'Lessons Learned', icon: <ClipboardListIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('lessons_learned_tracker', 'learning_collaboration'), tooltip: 'Track lessons learned' },
                ]
            },
            {
                id: 'g_lc_eval_accountability', title: 'Evaluations & FCM',
                buttons: [
                    { id: 'b_lc_evaluations', label: 'Evaluations', icon: <DocumentReportIcon className="w-5 h-5 mb-1 text-indigo-600"/>, onClick: createViewSetter('evaluation_management', 'learning_collaboration'), tooltip: 'Baseline, Midterm, Endline & Impact Evaluations' },
                    { id: 'b_lc_accountability', label: 'Accountability / FCM', icon: <ShieldCheckIcon className="w-5 h-5 mb-1 text-rose-600"/>, onClick: createViewSetter('accountability_safeguarding', 'learning_collaboration'), tooltip: 'Feedback & Complaints Response Mechanism (Safeguarding)' },
                ]
            },
            {
                id: 'g_lc_collab_tools', title: 'Collaboration Tools',
                buttons: [
                    { id: 'b_lc_stakeholder_meetings', label: 'Meeting Records', icon: <UsersIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('stakeholder_meetings', 'learning_collaboration'), tooltip: 'Log stakeholder meeting & learning review records' },
                    { id: 'b_lc_comments_feedback', label: 'Feedback Tool', icon: <ChatAlt2Icon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('project_comments', 'learning_collaboration'), tooltip: 'Community feedback & complaints mechanism' },
                ]
            }
        ]
      },
      { 
        id: 'task_project_management', title: 'Tasks & Workflow', icon: <ClipboardListIcon/>,
        groups: [
            {
                id: 'g_tpm_tasks', title: 'Tasks & Milestones',
                buttons: [
                    { id: 'b_tpm_activity_tracker', label: 'MEAL Activity Tracker', icon: <CalendarIcon className="w-5 h-5 mb-1 text-primary"/>, onClick: createViewSetter('meal_activity_tracker', 'task_project_management'), tooltip: 'Create, assign, and track MEAL activities with calendar & overdue alerts' },
                    { id: 'b_tpm_my_tasks', label: 'My Tasks', icon: <ClipboardListIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('my_tasks', 'task_project_management'), tooltip: 'View tasks assigned to you' }, 
                    { id: 'b_tpm_project_tasks', label: 'Project Tasks', icon: <CalendarIcon className="w-5 h-5 mb-1"/>, onClick: createViewSetter('project_tasks', 'task_project_management'), tooltip: 'Activity scheduling, timelines for this project' },
                ]
            },
        ]
      },
      ...(isAdminUser ? [{ 
        id: 'admin' as RibbonTabId, title: 'System Admin', icon: <AdminIcon />,
        groups: [
            {
                id: 'g_admin_user_role', title: 'User & Role Mgt.',
                buttons: [ 
                    { id: 'b_admin_manage_users', label: 'Manage Users', icon: <UsersIcon className="w-5 h-5 mb-1" />, onClick: createViewSetter('manage_users', 'admin'), tooltip: 'Manage system users' },
                    { id: 'b_admin_manage_roles', label: 'Manage Roles', icon: <ShieldCheckIcon className="w-5 h-5 mb-1" />, onClick: createViewSetter('manage_roles', 'admin'), tooltip: 'Manage user roles and permissions' },
                ]
            },
            {
                id: 'g_admin_security_audit', title: 'Security & Audit',
                buttons: [
                    { id: 'b_admin_audit_trail', label: 'Audit Trail', icon: <TerminalIcon className="w-5 h-5 mb-1" />, onClick: createViewSetter('audit_trail', 'admin'), tooltip: 'View system audit logs' },
                    { id: 'b_admin_backup_recovery', label: 'Backup/Recovery', icon: <ArchiveIcon className="w-5 h-5 mb-1" />, onClick: createViewSetter('backup_recovery_tools', 'admin'), tooltip: 'Manage system backup and recovery' },
                ]
            },
            {
                id: 'g_admin_system_integrations', title: 'System & Integrations',
                buttons: [ 
                    { id: 'b_admin_localization', label: 'Localization', icon: <GlobeAltIcon className="w-5 h-5 mb-1" />, onClick: createViewSetter('localization_settings', 'admin'), tooltip: 'Organisation currency, date format, and localization settings' },
                    { id: 'b_admin_api_mgt', label: 'API Management', icon: <CodeBracketIcon className="w-5 h-5 mb-1" />, onClick: createViewSetter('api_management', 'admin'), tooltip: 'Manage API & external integration access' },
                ]
            }
        ]
      }] : [])
    ];
  }, [activeProject, handleOpenModal, handleGoHome, navigateToView, canManageProjects, canManageIndicators, isAdminUser]); 
  
  const currentRibbonTabs = useMemo(() => {
    if (activeProject || currentMainView !== null) {
      return projectScreenRibbonTabs;
    }
    return homeScreenRibbonTabs;
  }, [activeProject, currentMainView, homeScreenRibbonTabs, projectScreenRibbonTabs]);
  

  const renderMainContent = () => {
    if (isInitialAuthResolving) {
      return (
        <div className="flex flex-col justify-center items-center h-80 text-center px-4">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-sm font-bold tracking-wider text-neutral-800">MEALOS ANALYTICA</span>
          </div>
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary mb-3"></div>
          <p className="text-neutral-700 font-medium">Resolving your workspace session...</p>
          <p className="text-neutral-500 text-xs mt-1">Loading your private organisation data</p>
        </div>
      );
    }

    if (!currentUser) {
      return (
        <div className="max-w-lg mx-auto my-12 bg-white border border-neutral-200 rounded-xl shadow-md p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-primary-50 text-primary flex items-center justify-center mx-auto">
            <ShieldCheckIcon className="w-7 h-7" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-neutral-900">Welcome to Mealos Analytica</h2>
            <p className="text-xs font-medium text-neutral-500 mt-0.5">Produced by Analytica Technologies</p>
          </div>
          <p className="text-sm text-neutral-600">
            Sign in or create an account to launch your private, isolated M&amp;E workspace with full access to projects, data sheets, statistical analysis, and reports.
          </p>
          <div className="pt-2 flex items-center justify-center gap-3">
            <Button
              onClick={() => {
                setAuthModalMode('sign_in');
                setIsAuthModalOpen(true);
              }}
              variant="primary"
            >
              Sign In
            </Button>
            <Button
              onClick={() => {
                setAuthModalMode('sign_up');
                setIsAuthModalOpen(true);
              }}
              variant="secondary"
            >
              Create Account
            </Button>
          </div>
        </div>
      );
    }

    if (!currentUser.organisationId) {
      return (
        <div className="max-w-lg mx-auto my-12 bg-white border border-neutral-200 rounded-xl shadow-sm p-8 text-center space-y-3">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
          <h2 className="text-lg font-bold text-neutral-900">Setting Up Your Organisation Workspace</h2>
          <p className="text-sm text-neutral-600">
            Preparing your private workspace for <span className="font-mono font-semibold">{currentUser.email}</span>...
          </p>
          <div className="pt-1">
            <Button size="sm" variant="primary" onClick={() => initializeData()}>
              Initialize Workspace
            </Button>
          </div>
        </div>
      );
    }

    if ((!projectsLoaded && !activeProjectId) || (activeProjectId && isLoading && !activeTheoryOfChange && !activeLogFrame && !activeResultsChain)) { 
      return (
        <div className="flex justify-center items-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
          <p className="ml-4 text-neutral-600 font-medium">Loading organization workspace...</p>
        </div>
      );
    }
    
    const renderSelectProjectPrompt = (viewLabel: string) => (
      <div className="max-w-xl mx-auto my-10 bg-white border border-neutral-200 rounded-xl shadow-xs p-6 text-center space-y-4">
        <BriefcaseIcon className="w-10 h-10 text-primary mx-auto" />
        <div>
          <h3 className="text-lg font-bold text-neutral-900">Select a Project for {viewLabel}</h3>
          <p className="text-xs text-neutral-600 mt-1">
            Choose one of your organisation&apos;s projects below to open {viewLabel} directly.
          </p>
        </div>
        {projects.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left pt-1">
            {projects.map(proj => (
              <button
                key={proj.id}
                type="button"
                onClick={() => handleSelectProject(proj.id, { stayInView: true })}
                className="p-3 rounded-lg border border-neutral-200 hover:border-primary-400 hover:bg-primary-50/40 transition cursor-pointer"
              >
                <div className="font-semibold text-xs text-neutral-900 truncate">{proj.name}</div>
                <div className="text-[11px] text-neutral-500 mt-0.5 truncate">
                  {proj.sector || 'General'} · {proj.status || 'Active'}
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-neutral-500">No projects exist in your organisation yet.</p>
            {canManageProjects && (
              <Button size="sm" variant="primary" onClick={() => handleOpenModal('CREATE_PROJECT')}>
                Create First Project
              </Button>
            )}
          </div>
        )}
      </div>
    );

    if (currentMainView && PROJECT_REQUIRED_VIEWS.includes(currentMainView) && !activeProject) {
      return renderSelectProjectPrompt(FEATURE_VIEW_LABELS[currentMainView] || 'this Workspace Section');
    }

    // Handle all implemented views (project-scoped & global)
    if (currentMainView) {
        switch(currentMainView) {
            case 'meal_workspace':
                return (
                  <MealWorkspaceView
                    organisation={currentOrganisation}
                    organisations={currentOrganisation ? [currentOrganisation] : []}
                    projects={projects}
                    activeProject={activeProject}
                    projectIndicators={projectIndicators}
                    projectDataPoints={dataPoints}
                    theoryOfChange={activeTheoryOfChange}
                    logFrame={activeLogFrame}
                    resultsChain={activeResultsChain}
                    successStories={successStories}
                    lessonsLearned={lessonsLearned}
                    onSelectProject={(pid) => handleSelectProject(pid, { stayInView: true })}
                    onNavigateView={(view) => navigateToView(view)}
                    onOpenModal={handleOpenModal}
                    onOrganisationUpdated={(updatedOrg) => setCurrentOrganisation(updatedOrg)}
                    onSwitchOrganisationPlatformAdmin={handleOrgChange}
                    onSaveTheoryOfChange={handleSaveTheoryOfChange}
                    onSaveLogFrame={handleSaveLogFrame}
                    onSaveResultsChain={handleSaveResultsChain}
                    onEditIndicatorDirect={handleEditIndicator}
                  />
                );
            case 'meal_activity_tracker':
                return (
                  <MealActivityTrackerView
                    projects={projects}
                    activeProject={activeProject}
                    indicators={portfolioIndicators.length > 0 ? portfolioIndicators : indicators}
                    onSelectProject={(pid) => handleSelectProject(pid, { stayInView: true })}
                    initialScopeMode="all"
                  />
                );
            case 'my_tasks':
                return (
                  <MealActivityTrackerView
                    projects={projects}
                    activeProject={activeProject}
                    indicators={portfolioIndicators.length > 0 ? portfolioIndicators : indicators}
                    onSelectProject={(pid) => handleSelectProject(pid, { stayInView: true })}
                    initialScopeMode="mine"
                    titleOverride="My Assigned MEAL Tasks"
                  />
                );
            case 'project_tasks':
                return (
                  <MealActivityTrackerView
                    projects={projects}
                    activeProject={activeProject}
                    indicators={projectIndicators}
                    onSelectProject={(pid) => handleSelectProject(pid, { stayInView: true })}
                    initialScopeMode="project"
                    titleOverride={`Project Tasks — ${activeProject?.name || ''}`}
                  />
                );
            case 'stakeholder_meetings':
                return (
                  <MealActivityTrackerView
                    projects={projects}
                    activeProject={activeProject}
                    indicators={projectIndicators}
                    onSelectProject={(pid) => handleSelectProject(pid, { stayInView: true })}
                    initialScopeMode="project"
                    initialActivityType="learning"
                    titleOverride={`Meeting & Learning Review Log — ${activeProject?.name || ''}`}
                  />
                );
            case 'programme_flow_map':
                return (
                  <ProgrammeFlowMapView
                    projects={projects}
                    activeProject={activeProject}
                    activeIndicators={projectIndicators}
                    activeDataPoints={dataPoints}
                    onSelectProject={(pid) => handleSelectProject(pid, { stayInView: true })}
                    onNavigateView={(view) => navigateToView(view)}
                    onOpenModal={handleOpenModal}
                  />
                );
            case 'pdf_studio':
                return (
                  <PdfExportStudioView
                    organisation={currentOrganisation}
                    projects={projects}
                    activeProject={activeProject}
                  />
                );
            // Data Lifecycle & Field Questionnaire Studio
            case 'form_builder':
                return (
                  <QuestionnaireStudioView
                    activeProject={activeProject}
                    initialSubTab="design"
                    initialSelectedQuestionnaireId={pendingStudioQuestionnaireId}
                    onInitialQuestionnaireConsumed={() => setPendingStudioQuestionnaireId(null)}
                    onNavigateView={(view) => navigateToView(view)}
                  />
                );
            case 'form_submissions':
                return (
                  <QuestionnaireStudioView
                    activeProject={activeProject}
                    initialSubTab="dashboard"
                    initialSelectedQuestionnaireId={pendingStudioQuestionnaireId}
                    onInitialQuestionnaireConsumed={() => setPendingStudioQuestionnaireId(null)}
                    onNavigateView={(view) => navigateToView(view)}
                  />
                );
            case 'form_templates':
                return (
                  <FormTemplatesView
                    activeProject={activeProject}
                    onUseTemplateComplete={(createdQuestionnaireId) => {
                      if (createdQuestionnaireId) {
                        setPendingStudioQuestionnaireId(createdQuestionnaireId);
                      }
                      navigateToView('form_builder', 'data_management');
                    }}
                  />
                );
            case 'mobile_app_sync':
                return (
                  <QuestionnaireStudioView
                    activeProject={activeProject}
                    initialSubTab="collect"
                    initialSelectedQuestionnaireId={pendingStudioQuestionnaireId}
                    onInitialQuestionnaireConsumed={() => setPendingStudioQuestionnaireId(null)}
                    onNavigateView={(view) => navigateToView(view)}
                  />
                );
            case 'import_data':
                return <ImportDataView activeProject={activeProject} projectIndicators={projectIndicators} onImportComplete={() => navigateToView(null, 'project_home')} onAddDataPoint={handleAddDataPointRaw} />;
            case 'export_data':
                return <ExportDataView activeProject={activeProject!} projectIndicators={projectIndicators} allDataPoints={dataPoints} />;
            case 'data_cleaning_tools':
                return (
                  <DataCleaningToolsView
                    activeProject={activeProject}
                    projectIndicators={projectIndicators}
                    allDataPoints={dataPoints}
                    onUpdateDataPoint={handleUpdateDataPointRaw}
                    onNavigateView={(view) => navigateToView(view)}
                  />
                );
            
            // Analytics, Dashboards & Visuals
            case 'indicator_tracking_table':
                return <IndicatorTrackingTableView projectIndicators={projectIndicators} allDataPoints={dataPoints} activeProjectName={activeProject!.name} />;
            case 'indicator_library':
                return isPortfolioLoading ? (
                  <div className="p-12 text-center bg-white rounded-lg border border-neutral-200 m-6">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-2" />
                    <p className="text-xs text-neutral-500">Loading organisation indicator library...</p>
                  </div>
                ) : (
                  <IndicatorLibraryView allIndicators={portfolioIndicators} allProjects={projects} />
                );
            case 'multi_project_dashboard':
            case 'view_dashboards':
                return isPortfolioLoading ? (
                  <div className="p-12 text-center bg-white rounded-lg border border-neutral-200 m-6">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-2" />
                    <p className="text-xs text-neutral-500">Loading organisation portfolio indicators...</p>
                  </div>
                ) : (
                  <MultiProjectDashboardView projects={projects} indicators={portfolioIndicators} dataPoints={portfolioDataPoints} onSelectProject={(pid) => handleSelectProject(pid)} />
                );
            case 'project_map':
                return <ProjectMapView activeProject={activeProject} />;
            case 'ai_insights':
                return (
                  <AIInsightsView
                    activeProject={activeProject}
                    organisation={currentOrganisation}
                    projectIndicators={projectIndicators}
                    dataPoints={dataPoints}
                    theoryOfChange={activeTheoryOfChange}
                    logFrame={activeLogFrame}
                    resultsChain={activeResultsChain}
                    successStories={successStories}
                    lessonsLearned={lessonsLearned}
                    onNavigateView={(view) => navigateToView(view)}
                  />
                );
            case 'generate_report':
                return (
                  <ReportGeneratorView
                    activeProject={activeProject}
                    projectIndicators={projectIndicators}
                    allDataPoints={dataPoints}
                    successStories={successStories}
                    initialTemplatePreset={pendingReportTemplatePreset}
                    onTemplatePresetConsumed={() => setPendingReportTemplatePreset(null)}
                    onOpenPdfStudio={() => navigateToView('pdf_studio', 'meal_workspace')}
                  />
                );
            case 'report_templates':
                return (
                  <ReportTemplatesView
                    activeProject={activeProject}
                    onUseTemplate={(preset) => {
                      setPendingReportTemplatePreset(preset);
                      navigateToView('generate_report', 'analysis_reporting');
                    }}
                  />
                );
            case 'export_visuals':
                return (
                  <ExportVisualsView
                    activeProject={activeProject}
                    projectIndicators={projectIndicators}
                    allDataPoints={dataPoints}
                  />
                );

            // V3 Flexible Data & Tracking, Datasets & Statistical Analysis
            case 'data_period_tracking':
                return (
                  <DataPeriodTrackingView
                    activeProject={activeProject}
                    projectIndicators={projectIndicators}
                    onOpenAddIndicator={() => handleOpenModal('ADD_INDICATOR')}
                    onNavigateView={(view) => navigateToView(view)}
                  />
                );
            case 'datasets_workspace':
                return (
                  <DatasetsWorkspaceView
                    activeProject={activeProject}
                    projectIndicators={projectIndicators}
                    onNavigateView={(view) => navigateToView(view)}
                  />
                );
            case 'analysis_stats':
                return (
                  <StatisticalAnalysisView
                    activeProject={activeProject}
                    projectIndicators={projectIndicators}
                    onNavigateView={(view) => navigateToView(view)}
                  />
                );

            // Frameworks & Risk
            case 'logframe_designer':
                return (
                  <LogFrameDesignerView 
                    activeProject={activeProject!} 
                    frameworkData={activeLogFrame}
                    projectIndicators={projectIndicators}
                    onSaveFramework={handleSaveLogFrame}
                    onSaveIndicator={handleUpsertIndicatorFromWorkspace}
                    isLoading={isLoading}
                  />
                );
            case 'toc_designer':
                return (
                  <TheoryOfChangeVisualizer 
                    activeProject={activeProject!} 
                    frameworkData={activeTheoryOfChange} 
                    onSaveFramework={handleSaveTheoryOfChange}
                    onTocGraphSaved={(projId, tocGraph) => {
                      setProjects(prev => prev.map(p => p.id === projId ? { ...p, tocGraph } : p));
                    }}
                    isLoading={isLoading}
                  />
                );
            case 'results_framework_designer':
                return (
                  <ResultsChainEditor 
                    activeProject={activeProject!} 
                    frameworkData={activeResultsChain} 
                    onSaveFramework={handleSaveResultsChain}
                    isLoading={isLoading}
                  />
                );
            case 'risk_register':
                return <RiskRegisterView activeProject={activeProject} />;
            case 'pirs_templates':
                return <PirsTemplatesView pirsTemplates={MOCK_PIRS_TEMPLATES} />;

            // Evaluation, Accountability & Learning
            case 'evaluation_management':
                return <EvaluationManagementView activeProject={activeProject} projects={projects} onSelectProject={(pid) => handleSelectProject(pid, { stayInView: true })} />;
            case 'accountability_safeguarding':
                return <AccountabilityView activeProject={activeProject} />;
            case 'project_comments':
                return (
                  <FeedbackToolView
                    activeProject={activeProject}
                    onNavigateView={(view) => navigateToView(view)}
                  />
                );
            case 'success_stories_repo':
                return (
                  <SuccessStoriesRepoView 
                    successStories={successStories} 
                    activeProjectName={activeProject!.name} 
                    activeProjectId={activeProject!.id}
                    onOpenModal={(type, data) => handleOpenModal(type, data)}
                    onDeleteStory={handleDeleteSuccessStory}
                    onStoriesSynced={async () => {
                      if (!activeProject?.id) return;
                      const res = await mealApiClient.getSuccessStories(activeProject.id);
                      if (res.success && res.data) setSuccessStories(res.data);
                    }}
                  />
                );
            case 'lessons_learned_tracker':
                return (
                  <LessonsLearnedTrackerView 
                    lessonsLearned={lessonsLearned} 
                    activeProjectName={activeProject!.name} 
                    activeProjectId={activeProject!.id}
                    onOpenModal={(type, data) => handleOpenModal(type, data)}
                    onDeleteLesson={handleDeleteLessonLearned}
                  />
                );

            // Admin & Governance
            case 'manage_users':
            case 'manage_roles':
                return <UserManagementView currentRole={activeRole} onRoleChange={handleRoleChange} />;
            case 'audit_trail':
                return <AuditTrailView activeProject={activeProject} />;
            case 'localization_settings':
            case 'backup_recovery_tools':
            case 'api_management':
                return (
                  <SystemToolsView
                    mode={currentMainView}
                    organisation={currentOrganisation}
                    activeProject={activeProject}
                    projects={projects}
                    indicators={projectIndicators}
                    dataPoints={dataPoints}
                    onOrganisationUpdated={(updatedOrg) => setCurrentOrganisation(updatedOrg)}
                    onWorkspaceRestored={async () => {
                      await initializeData();
                    }}
                    onNavigateView={(view) => navigateToView(view)}
                  />
                );
            default:
                return (
                  <MealWorkspaceView
                    organisation={currentOrganisation}
                    organisations={currentOrganisation ? [currentOrganisation] : []}
                    projects={projects}
                    activeProject={activeProject}
                    projectIndicators={projectIndicators}
                    projectDataPoints={dataPoints}
                    theoryOfChange={activeTheoryOfChange}
                    logFrame={activeLogFrame}
                    resultsChain={activeResultsChain}
                    successStories={successStories}
                    lessonsLearned={lessonsLearned}
                    onSelectProject={(pid) => handleSelectProject(pid, { stayInView: true })}
                    onNavigateView={(view) => navigateToView(view)}
                    onOpenModal={handleOpenModal}
                    onOrganisationUpdated={(updatedOrg) => setCurrentOrganisation(updatedOrg)}
                    onSwitchOrganisationPlatformAdmin={handleOrgChange}
                    onSaveTheoryOfChange={handleSaveTheoryOfChange}
                    onSaveLogFrame={handleSaveLogFrame}
                    onSaveResultsChain={handleSaveResultsChain}
                    onEditIndicatorDirect={handleEditIndicator}
                  />
                );
        }
    }

    // Default: If no active project and no global view, show HomeScreen
    if (!activeProject) {
      return (
        <div>
          <HomeScreen 
            projects={projects}
            onSelectProject={handleSelectProject}
            onCreateNewProject={() => handleOpenModal('CREATE_PROJECT')}
            onEditProject={(project) => handleOpenModal('EDIT_PROJECT_DETAILS', project)}
            onDeleteProject={handleDeleteProject}
            onLoadFrameworkTemplate={handleLoadFrameworkTemplate}
            onRestoreProjectFile={async (file) => {
              const res = await restoreProjectFromDeviceFile(file);
              if (!res.success || !res.data) {
                setError(res.error || 'Could not restore project file.');
                return;
              }
              const restored = res.data;
              if (Array.isArray(restored.projects) && restored.projects.length > 0) {
                setProjects(prev => {
                  const map = new Map(prev.map(p => [p.id, p]));
                  restored.projects.forEach(p => map.set(p.id, p));
                  return Array.from(map.values());
                });
                const nextActiveId = restored.activeProjectId || restored.projects[0].id;
                setActiveProjectId(nextActiveId);
              }
              if (Array.isArray(restored.indicators)) setIndicators(restored.indicators);
              if (Array.isArray(restored.dataPoints)) setDataPoints(restored.dataPoints);
              if (Array.isArray(restored.successStories)) setSuccessStories(restored.successStories);
              if (Array.isArray(restored.lessonsLearned)) setLessonsLearned(restored.lessonsLearned);
              if (restored.frameworks?.theoryOfChange) setActiveTheoryOfChange(restored.frameworks.theoryOfChange);
              if (restored.frameworks?.logFrame) setActiveLogFrame(restored.frameworks.logFrame);
              if (restored.frameworks?.resultsChain) setActiveResultsChain(restored.frameworks.resultsChain);
              setError(null);
            }}
          />
          {projectsMeta.hasMore && (
            <div className="flex justify-center pb-8">
              <Button variant="secondary" onClick={handleLoadMoreProjects} disabled={projectsMeta.isLoadingMore}>
                {projectsMeta.isLoadingMore
                  ? 'Loading more projects...'
                  : `Load More Projects (${projects.length} of ${projectsMeta.totalCount})`}
              </Button>
            </div>
          )}
        </div>
      );
    }
    
    // Default for active project: Indicator list (when currentMainView is null or project_home)
    return (
      <div className="p-4 sm:p-8">
        <header className="mb-6">
          <ProjectHeader project={activeProject} onEditProject={() => handleOpenModal('EDIT_PROJECT_DETAILS', activeProject)} />
        </header>
        <main className="mt-6">
          <div className="flex flex-wrap justify-between items-center gap-3 mb-6">
            <h2 className="text-2xl font-semibold text-neutral-700">Project Indicators for: <span className="text-primary">{activeProject.name}</span></h2>
            {dataPointsMeta.totalCount > 0 && (
              <div className="flex items-center gap-2 text-xs text-neutral-600 bg-white px-3 py-1.5 rounded-lg border border-neutral-200">
                <span>
                  Loaded <strong>{dataPoints.length.toLocaleString()}</strong> of{' '}
                  <strong>{dataPointsMeta.totalCount.toLocaleString()}</strong> observations
                </span>
                {dataPointsMeta.hasMore && (
                  <Button size="sm" variant="secondary" onClick={handleLoadMoreDataPoints} disabled={dataPointsMeta.isLoadingMore}>
                    {dataPointsMeta.isLoadingMore ? 'Loading...' : 'Load Next 200'}
                  </Button>
                )}
              </div>
            )}
          </div>
          {projectIndicators.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {projectIndicators.map(indicator => (
                <IndicatorCard
                  key={indicator.id}
                  indicator={indicator}
                  dataPoints={dataPoints.filter(dp => dp.indicatorId === indicator.id)}
                  onAddDataPoint={(indicatorForDataPoint) => handleOpenModal('ADD_DATA_POINT', { indicator: indicatorForDataPoint } as ModalDataAddDataPoint )}
                  onEditIndicator={(indicatorToEdit) => handleOpenModal('EDIT_INDICATOR', indicatorToEdit)}
                  onDeleteIndicator={handleDeleteIndicator}
                />
              ))}
            </div>
          ) : (
            <div className="text-center py-10 bg-white rounded-lg shadow">
              <BriefcaseIcon className="mx-auto h-12 w-12 text-neutral-400" />
              <h3 className="mt-2 text-sm font-medium text-neutral-900">No indicators for this project</h3>
              <p className="mt-1 text-sm text-neutral-500">
                {canManageIndicators
                  ? 'Get started by adding an indicator using the "Add Indicator" button in the "Project Space" tab.'
                  : 'No indicators have been configured for this project yet.'}
              </p>
              {canManageIndicators && (
                <div className="mt-6">
                  <Button 
                    onClick={() => handleOpenModal('ADD_INDICATOR')}
                    leftIcon={<PlusIcon />}
                    disabled={!activeProject} 
                  >
                    Add Indicator
                  </Button>
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    );
  };


  return (
    <UnsavedChangesContext.Provider value={unsavedChanges}>
      <div className="flex flex-col min-h-screen bg-neutral-100 text-neutral-800">
        {/* Institutional Multi-Org & Authentication Header */}
        <div className="bg-neutral-900 text-white px-4 py-2 border-b border-neutral-700 text-xs flex flex-wrap justify-between items-center gap-2 print:hidden">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="font-bold tracking-wider text-sm text-primary-300">MEALOS ANALYTICA</span>
              <span className="text-[11px] text-neutral-400 hidden sm:inline">by Analytica Technologies</span>
            </div>
            <span className="text-neutral-500">|</span>
            <div className="flex items-center gap-1.5">
              <span className="text-neutral-400 font-medium">Organisation:</span>
              {!currentUser ? (
                <span className="text-neutral-400 italic">Not Signed In</span>
              ) : (
                <span className="font-semibold text-neutral-200 bg-neutral-800 px-2 py-0.5 rounded border border-neutral-700">
                  {currentOrganisation?.name || 'Your Workspace'}
                </span>
              )}
            </div>
            {currentUser?.organisationId && projects.length > 0 && (
              <>
                <span className="text-neutral-500">|</span>
                <div className="flex items-center gap-1.5 text-neutral-300">
                  <span className="text-neutral-400">Project:</span>
                  <select
                    aria-label="Active Project Switcher"
                    value={activeProject?.id || ''}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      if (!nextId) {
                        handleGoHome();
                      } else {
                        handleSelectProject(nextId, { stayInView: Boolean(currentMainView) });
                      }
                    }}
                    className="bg-neutral-800 text-emerald-300 border border-neutral-700 rounded px-2 py-0.5 text-xs font-semibold focus:outline-none focus:border-primary-400 cursor-pointer max-w-[240px]"
                  >
                    <option value="">All Projects (Home)</option>
                    {projects.map(p => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
              </>
            )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <OfflineSyncStatusBar
            projectId={activeProject?.id}
            onSaveToDevice={() =>
              saveWorkspaceToDevice({
                organisation: currentOrganisation,
                activeProject,
                projects,
                indicators,
                dataPoints,
                successStories,
                lessonsLearned,
                theoryOfChange: activeTheoryOfChange,
                logFrame: activeLogFrame,
                resultsChain: activeResultsChain
              })
            }
            onOpenProjectFile={async (file) => {
              const res = await restoreProjectFromDeviceFile(file);
              if (!res.success || !res.data) {
                setError(res.error || 'Could not open project file.');
                return { success: false, error: res.error };
              }
              const restored = res.data;
              if (Array.isArray(restored.projects) && restored.projects.length > 0) {
                setProjects(prev => {
                  const map = new Map(prev.map(p => [p.id, p]));
                  restored.projects.forEach(p => map.set(p.id, p));
                  return Array.from(map.values());
                });
                const nextActiveId = restored.activeProjectId || restored.projects[0].id;
                setActiveProjectId(nextActiveId);
              }
              if (Array.isArray(restored.indicators)) setIndicators(restored.indicators);
              if (Array.isArray(restored.dataPoints)) setDataPoints(restored.dataPoints);
              if (Array.isArray(restored.successStories)) setSuccessStories(restored.successStories);
              if (Array.isArray(restored.lessonsLearned)) setLessonsLearned(restored.lessonsLearned);
              if (restored.frameworks?.theoryOfChange) setActiveTheoryOfChange(restored.frameworks.theoryOfChange);
              if (restored.frameworks?.logFrame) setActiveLogFrame(restored.frameworks.logFrame);
              if (restored.frameworks?.resultsChain) setActiveResultsChain(restored.frameworks.resultsChain);
              setError(null);
              return {
                success: true,
                message: `Restored ${res.recordsRestored} record${res.recordsRestored === 1 ? '' : 's'}${res.mediaRestored > 0 ? ` + ${res.mediaRestored} media file${res.mediaRestored === 1 ? '' : 's'}` : ''}`
              };
            }}
          />
          <PWAInstallButton />
          {/* User Session & Role Controls */}
          {currentUser ? (
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5 bg-neutral-800 border border-neutral-700 px-2.5 py-0.5 rounded text-neutral-200">
                <span className="w-4 h-4 rounded-full bg-primary-700 text-white flex items-center justify-center font-bold text-[9px]">
                  {currentUser.name ? currentUser.name.charAt(0).toUpperCase() : 'U'}
                </span>
                <span className="font-medium text-xs text-white max-w-[120px] truncate">{currentUser.name || currentUser.email}</span>
                <span className="px-1.5 py-0.2 bg-emerald-900/80 text-emerald-300 border border-emerald-700/60 rounded text-[10px] uppercase font-semibold">
                  {currentUser.role.replace('_', ' ')}
                </span>
              </div>
              <button
                onClick={handleSignOut}
                className="bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white px-2 py-0.5 rounded border border-neutral-700 text-xs font-medium cursor-pointer transition-colors"
              >
                Sign Out
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-neutral-400 text-xs">Not Signed In</span>
              <button
                onClick={() => {
                  setAuthModalMode('sign_in');
                  setIsAuthModalOpen(true);
                }}
                className="bg-primary hover:bg-primary-600 text-white px-2.5 py-0.5 rounded text-xs font-semibold cursor-pointer shadow-xs transition-colors"
              >
                Sign In / Register
              </button>
            </div>
          )}
        </div>
      </div>

      {currentUser && currentUser.organisationId && (
        <RibbonBar
          tabs={currentRibbonTabs}
          activeTabId={activeAppScreenTab}
          onTabSelect={handleTabSelect}
        />
      )}
      
      <div className="flex-grow overflow-y-auto">
        {isLoading && modalState.type === null && (
          <div className="fixed top-12 right-4 bg-neutral-900/90 text-white border border-neutral-700 px-3 py-1.5 rounded-md shadow-lg z-[90] flex items-center gap-2 text-xs backdrop-blur-xs pointer-events-none transition-all">
            <div className="animate-spin rounded-full h-3 w-3 border-2 border-primary border-t-transparent"></div>
            <span className="text-neutral-200 font-medium">Saving changes...</span>
          </div>
        )}
        {error && (
            <div className="fixed bottom-4 right-4 bg-red-500 text-white p-3 rounded-md shadow-lg z-[100] max-w-sm">
                <div className="flex justify-between items-center">
                    <span>Error: {error}</span>
                    <button onClick={() => setError(null)} className="ml-2 text-red-100 hover:text-white">&times;</button>
                </div>
            </div>
        )}
        {renderMainContent()}
        <footer className="text-center mt-auto py-4 border-t border-neutral-300 bg-neutral-100 print:hidden">
          <p className="text-sm text-neutral-500">
            &copy; {new Date().getFullYear()} Mealos Analytica. Produced by Analytica Technologies. All rights reserved.
          </p>
        </footer>
      </div>

      {/* --- Modals --- */}
      {modalState.type === 'CREATE_PROJECT' && (
        <ProjectForm
          isOpen={modalState.isOpen}
          onClose={handleCloseModal}
          onSubmit={handleCreateProject}
        />
      )}
      {modalState.type === 'EDIT_PROJECT_DETAILS' && modalState.data && (
        <ProjectForm
          isOpen={modalState.isOpen}
          onClose={handleCloseModal}
          onSubmit={handleUpdateProjectDetails}
          initialData={modalState.data as Project}
        />
      )}
      {modalState.type === 'ADD_INDICATOR' && activeProject && ( 
        <IndicatorForm
          isOpen={modalState.isOpen}
          onClose={handleCloseModal}
          onSubmit={handleAddIndicator}
          projectId={activeProject.id} 
        />
      )}
      {modalState.type === 'EDIT_INDICATOR' && modalState.data && activeProject && ( 
        <IndicatorForm
          isOpen={modalState.isOpen}
          onClose={handleCloseModal}
          onSubmit={handleEditIndicator}
          initialData={modalState.data as Indicator}
          projectId={activeProject.id}
        />
      )}
      {modalState.type === 'ADD_DATA_POINT' && modalState.data && (
        <DataPointForm
          isOpen={modalState.isOpen}
          onClose={handleCloseModal}
          onSubmit={handleAddDataPoint}
          indicator={(modalState.data as ModalDataAddDataPoint).indicator}
        />
      )}
      {modalState.type === 'ADD_SUCCESS_STORY' && modalState.data && (
        <SuccessStoryForm
          isOpen={modalState.isOpen}
          onClose={handleCloseModal}
          onSubmit={handleAddSuccessStory}
          projectId={(modalState.data as ModalDataSuccessStory).projectId}
        />
      )}
      {modalState.type === 'EDIT_SUCCESS_STORY' && modalState.data && (
        <SuccessStoryForm
          isOpen={modalState.isOpen}
          onClose={handleCloseModal}
          onSubmit={handleEditSuccessStory}
          initialData={(modalState.data as ModalDataSuccessStory).story}
          projectId={(modalState.data as ModalDataSuccessStory).projectId}
        />
      )}
       {modalState.type === 'ADD_LESSON_LEARNED' && modalState.data && (
        <LessonLearnedForm
          isOpen={modalState.isOpen}
          onClose={handleCloseModal}
          onSubmit={handleAddLessonLearned}
          projectId={(modalState.data as ModalDataLessonLearned).projectId}
        />
      )}
      {modalState.type === 'EDIT_LESSON_LEARNED' && modalState.data && (
        <LessonLearnedForm
          isOpen={modalState.isOpen}
          onClose={handleCloseModal}
          onSubmit={handleEditLessonLearned}
          initialData={(modalState.data as ModalDataLessonLearned).lesson}
          projectId={(modalState.data as ModalDataLessonLearned).projectId}
        />
      )}

      {/* --- Authentication Modal --- */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        onAuthSuccess={initializeData}
        initialMode={authModalMode}
      />

      {/* --- Unsaved Changes Navigation Confirmation Modal --- */}
      <UnsavedChangesModal
        isOpen={showConfirmModal}
        onConfirm={proceedNavigation}
        onCancel={cancelNavigation}
      />
    </div>
    </UnsavedChangesContext.Provider>
  );
};

export default App;
