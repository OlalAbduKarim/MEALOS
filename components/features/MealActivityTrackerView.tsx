import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Project,
  Indicator,
  Evaluation,
  ProjectObjective,
  UserProfile,
  MealActivity,
  MealActivityPriority,
  MealActivityStatus,
  MealActivityType
} from '../../types';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import {
  buildCalendarMonthGrid,
  filterMealActivities,
  getTodayIsoDate,
  isActivityOverdue,
  isActivityUpcoming
} from '../../utils/activityTrackerUtils';
import Button from '../ui/Button';
import { PlusIcon, EditIcon, DeleteIcon, CalendarIcon, ClipboardListIcon } from '../../constants';

interface MealActivityTrackerViewProps {
  projects: Project[];
  activeProject: Project | null;
  indicators?: Indicator[];
  onSelectProject?: (projectId: string) => void;
  embedded?: boolean;
  initialScopeMode?: 'all' | 'mine' | 'project';
  initialActivityType?: 'all' | MealActivityType;
  titleOverride?: string;
}

const ACTIVITY_TYPES: Array<{ value: MealActivityType; label: string }> = [
  { value: 'monitoring', label: 'Routine Monitoring' },
  { value: 'data_collection', label: 'Data Collection / Survey' },
  { value: 'dqa', label: 'Data Quality Assessment' },
  { value: 'evaluation', label: 'Evaluation Study' },
  { value: 'reporting', label: 'Reporting / Donor Brief' },
  { value: 'learning', label: 'Learning & Review' }
];

const PRIORITIES: MealActivityPriority[] = ['Low', 'Medium', 'High', 'Critical'];
const STATUSES: MealActivityStatus[] = ['Not started', 'In progress', 'Completed', 'Delayed', 'Cancelled'];

export const MealActivityTrackerView: React.FC<MealActivityTrackerViewProps> = ({
  projects,
  activeProject,
  indicators = [],
  embedded = false,
  initialScopeMode = 'all',
  initialActivityType = 'all',
  titleOverride
}) => {
  const currentUser = accessControl.getCurrentUser();
  const canCreateOrDelete =
    !accessControl.isReadOnly() &&
    ['platform_admin', 'org_admin', 'meal_officer', 'project_manager', 'reviewer'].includes(currentUser.role);

  const [activities, setActivities] = useState<MealActivity[]>([]);
  const [orgUsers, setOrgUsers] = useState<UserProfile[]>([]);
  const [projectEvaluations, setProjectEvaluations] = useState<Evaluation[]>([]);
  const [projectObjectives, setProjectObjectives] = useState<ProjectObjective[]>([]);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [scopeProjectId, setScopeProjectId] = useState<string>(
    initialScopeMode === 'all' ? (activeProject?.id || 'all') : (activeProject?.id || 'all')
  );
  const [onlyMyTasks, setOnlyMyTasks] = useState<boolean>(initialScopeMode === 'mine');
  const [activityTypeFilter, setActivityTypeFilter] = useState<'all' | MealActivityType>(initialActivityType);
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [viewFilter, setViewFilter] = useState<'all' | 'overdue' | 'upcoming'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | MealActivityStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | MealActivityPriority>('all');
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    setOnlyMyTasks(initialScopeMode === 'mine');
  }, [initialScopeMode]);

  useEffect(() => {
    setActivityTypeFilter(initialActivityType);
  }, [initialActivityType]);

  // Calendar cursor
  const now = new Date();
  const [calYear, setCalYear] = useState(now.getUTCFullYear());
  const [calMonth, setCalMonth] = useState(now.getUTCMonth());

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formProjectId, setFormProjectId] = useState(activeProject?.id || projects[0]?.id || '');
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formType, setFormType] = useState<MealActivityType>('monitoring');
  const [formAssignedId, setFormAssignedId] = useState('');
  const [formAssignedName, setFormAssignedName] = useState(currentUser.name || '');
  const [formStartDate, setFormStartDate] = useState(getTodayIsoDate());
  const [formDueDate, setFormDueDate] = useState(getTodayIsoDate());
  const [formPriority, setFormPriority] = useState<MealActivityPriority>('Medium');
  const [formStatus, setFormStatus] = useState<MealActivityStatus>('Not started');
  const [formIndicatorId, setFormIndicatorId] = useState('');
  const [formEvaluationId, setFormEvaluationId] = useState('');
  const [formObjectiveId, setFormObjectiveId] = useState('');
  const [formCompletionNotes, setFormCompletionNotes] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (activeProject?.id) {
      setScopeProjectId(activeProject.id);
    }
  }, [activeProject?.id]);

  const loadActivities = useCallback(async () => {
    if (!currentUser.organisationId) return;
    setIsLoading(true);
    setError(null);
    try {
      const targetProjIds =
        scopeProjectId === 'all' ? projects.map(p => p.id) : [scopeProjectId];
      const [actRes, usersRes] = await Promise.all([
        mealApiClient.getMealActivities({
          organisationId: currentUser.organisationId,
          projectIds: targetProjIds
        }),
        mealApiClient.getUserProfiles(currentUser.organisationId)
      ]);
      if (!actRes.success) {
        setError(actRes.error || 'Failed to load MEAL activities.');
      } else {
        setActivities(actRes.data || []);
      }
      if (usersRes.success && usersRes.data) {
        setOrgUsers(usersRes.data);
      }
    } catch (e: any) {
      setError(e?.message || 'Error loading MEAL activities.');
    } finally {
      setIsLoading(false);
    }
  }, [currentUser.organisationId, scopeProjectId, projects]);

  useEffect(() => {
    loadActivities();
  }, [loadActivities]);

  // Load evaluations & objectives for selected modal project
  useEffect(() => {
    if (!isModalOpen || !formProjectId) return;
    let active = true;
    Promise.all([
      mealApiClient.getEvaluations(formProjectId),
      mealApiClient.getProjectObjectives(formProjectId)
    ]).then(([evalRes, objRes]) => {
      if (!active) return;
      if (evalRes.success && evalRes.data) setProjectEvaluations(evalRes.data);
      if (objRes.success && objRes.data) setProjectObjectives(objRes.data);
    });
    return () => {
      active = false;
    };
  }, [isModalOpen, formProjectId]);

  const todayIso = getTodayIsoDate();

  const summaryCounts = useMemo(() => {
    const overdue = activities.filter(a => isActivityOverdue(a, todayIso)).length;
    const upcoming = activities.filter(a => isActivityUpcoming(a, todayIso, 14)).length;
    const completed = activities.filter(a => a.status === 'Completed').length;
    return {
      total: activities.length,
      overdue,
      upcoming,
      completed
    };
  }, [activities, todayIso]);

  const filteredActivities = useMemo(() => {
    const base = filterMealActivities(activities, {
      projectId: scopeProjectId,
      status: statusFilter,
      priority: priorityFilter,
      viewFilter,
      searchTerm,
      referenceDateIso: todayIso
    });
    return base.filter(a => {
      if (activityTypeFilter !== 'all' && a.activityType !== activityTypeFilter) return false;
      if (onlyMyTasks) {
        const matchesId = Boolean(a.assignedToId && a.assignedToId === currentUser.id);
        const matchesName = Boolean(
          a.assignedToName && currentUser.name &&
          a.assignedToName.toLowerCase() === currentUser.name.toLowerCase()
        );
        if (!matchesId && !matchesName) return false;
      }
      return true;
    });
  }, [activities, scopeProjectId, statusFilter, priorityFilter, viewFilter, searchTerm, todayIso, activityTypeFilter, onlyMyTasks, currentUser.id, currentUser.name]);

  const calendarCells = useMemo(() => {
    return buildCalendarMonthGrid(calYear, calMonth, filteredActivities);
  }, [calYear, calMonth, filteredActivities]);

  const openCreateModal = () => {
    const defaultProj = scopeProjectId !== 'all' ? scopeProjectId : (activeProject?.id || projects[0]?.id || '');
    setEditingId(null);
    setFormProjectId(defaultProj);
    setFormTitle('');
    setFormDescription('');
    setFormType(activityTypeFilter !== 'all' ? activityTypeFilter : 'monitoring');
    setFormAssignedId(currentUser.id);
    setFormAssignedName(currentUser.name || '');
    setFormStartDate(todayIso);
    setFormDueDate(new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0]);
    setFormPriority('Medium');
    setFormStatus('Not started');
    setFormIndicatorId('');
    setFormEvaluationId('');
    setFormObjectiveId('');
    setFormCompletionNotes('');
    setModalError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (act: MealActivity) => {
    setEditingId(act.id);
    setFormProjectId(act.projectId);
    setFormTitle(act.title);
    setFormDescription(act.description || '');
    setFormType(act.activityType);
    setFormAssignedId(act.assignedToId || '');
    setFormAssignedName(act.assignedToName || '');
    setFormStartDate(act.startDate);
    setFormDueDate(act.dueDate);
    setFormPriority(act.priority);
    setFormStatus(act.status);
    setFormIndicatorId(act.indicatorId || '');
    setFormEvaluationId(act.evaluationId || '');
    setFormObjectiveId(act.objectiveId || '');
    setFormCompletionNotes(act.completionNotes || '');
    setModalError(null);
    setIsModalOpen(true);
  };

  const handleSave = async () => {
    if (!formProjectId) {
      setModalError('Please select a project.');
      return;
    }
    if (!formTitle.trim()) {
      setModalError('Activity title is required.');
      return;
    }
    if (!formStartDate || !formDueDate || formDueDate < formStartDate) {
      setModalError('Due date must be on or after the start date.');
      return;
    }

    setIsSaving(true);
    setModalError(null);
    const project = projects.find(p => p.id === formProjectId);
    const record: MealActivity = {
      id: editingId || `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      organisationId: project?.organisationId || currentUser.organisationId,
      projectId: formProjectId,
      indicatorId: formIndicatorId || undefined,
      evaluationId: formEvaluationId || undefined,
      objectiveId: formObjectiveId || undefined,
      title: formTitle.trim(),
      description: formDescription.trim(),
      activityType: formType,
      assignedToId: formAssignedId || undefined,
      assignedToName: formAssignedName.trim() || 'Unassigned',
      startDate: formStartDate,
      dueDate: formDueDate,
      priority: formPriority,
      status: formStatus,
      completionNotes: formCompletionNotes.trim() || undefined
    };

    try {
      const res = await mealApiClient.saveMealActivity(record);
      if (!res.success) {
        setModalError(res.error || 'Failed to save MEAL activity.');
        return;
      }
      await mealApiClient.logAudit({
        organisationId: record.organisationId,
        projectId: record.projectId,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        action: editingId ? 'UPDATE' : 'CREATE',
        entityType: 'meal_activity',
        entityId: record.id,
        details: `${editingId ? 'Updated' : 'Created'} MEAL activity "${record.title}" (${record.status})`
      });
      setIsModalOpen(false);
      await loadActivities();
    } catch (e: any) {
      setModalError(e?.message || 'Error saving MEAL activity.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleQuickStatusUpdate = async (act: MealActivity, nextStatus: MealActivityStatus) => {
    const res = await mealApiClient.saveMealActivity({ ...act, status: nextStatus });
    if (!res.success) {
      setError(res.error || 'Failed to update activity status.');
      return;
    }
    setActivities(prev => prev.map(a => (a.id === act.id ? { ...a, status: nextStatus } : a)));
  };

  const handleDelete = async (id: string) => {
    const res = await mealApiClient.deleteMealActivity(id);
    if (!res.success) {
      setError(res.error || 'Failed to delete activity.');
      return;
    }
    setConfirmDeleteId(null);
    await loadActivities();
  };

  const getStatusClass = (act: MealActivity) => {
    if (isActivityOverdue(act, todayIso)) return 'bg-rose-50 text-rose-800 border-rose-200';
    switch (act.status) {
      case 'Completed':
        return 'bg-emerald-50 text-emerald-800 border-emerald-200';
      case 'In progress':
        return 'bg-sky-50 text-sky-800 border-sky-200';
      case 'Delayed':
        return 'bg-amber-50 text-amber-800 border-amber-200';
      case 'Cancelled':
        return 'bg-neutral-100 text-neutral-500 border-neutral-200';
      default:
        return 'bg-neutral-50 text-neutral-700 border-neutral-200';
    }
  };

  const projectIndicatorsScoped = useMemo(
    () => indicators.filter(i => i.projectId === formProjectId),
    [indicators, formProjectId]
  );

  const monthLabel = new Date(Date.UTC(calYear, calMonth, 1)).toLocaleString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  });

  return (
    <div className={embedded ? 'space-y-4' : 'p-4 sm:p-6 space-y-5 max-w-[1440px] mx-auto'}>
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800 flex items-center justify-between">
          <span><strong>Database Notice:</strong> {error}</span>
          <button onClick={loadActivities} className="underline font-semibold cursor-pointer">Retry</button>
        </div>
      )}

      {/* Header */}
      <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="p-2 rounded bg-primary-50 text-primary-700 border border-primary-100">
            <ClipboardListIcon className="w-5 h-5" />
          </span>
          <div>
            <h2 className="text-lg font-bold text-neutral-900">{titleOverride || 'MEAL Activity Tracker'}</h2>
            <p className="text-xs text-neutral-500">
              Schedule monitoring missions, DQA checks, surveys, evaluations, and reporting deliverables with ownership and due dates.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex rounded border border-neutral-200 bg-neutral-50 p-0.5 text-xs">
            <button
              onClick={() => setViewMode('list')}
              className={`px-3 py-1 rounded font-medium cursor-pointer ${viewMode === 'list' ? 'bg-white text-neutral-900 shadow-2xs' : 'text-neutral-600'}`}
            >
              List View
            </button>
            <button
              onClick={() => setViewMode('calendar')}
              className={`px-3 py-1 rounded font-medium cursor-pointer flex items-center gap-1 ${viewMode === 'calendar' ? 'bg-white text-neutral-900 shadow-2xs' : 'text-neutral-600'}`}
            >
              <CalendarIcon className="w-3.5 h-3.5" /> Calendar
            </button>
          </div>

          {canCreateOrDelete && (
            <Button size="sm" onClick={openCreateModal} leftIcon={<PlusIcon />} disabled={projects.length === 0}>
              New Activity
            </Button>
          )}
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          onClick={() => setViewFilter('all')}
          className={`text-left bg-white p-3.5 rounded-md border transition cursor-pointer ${viewFilter === 'all' ? 'border-primary-400' : 'border-neutral-200 hover:border-neutral-300'}`}
        >
          <span className="text-[11px] uppercase tracking-wider font-semibold text-neutral-500 block">Total Scheduled</span>
          <span className="text-2xl font-bold font-mono tabular-nums text-neutral-900 mt-1 block">{summaryCounts.total}</span>
        </button>
        <button
          onClick={() => setViewFilter('overdue')}
          className={`text-left bg-white p-3.5 rounded-md border transition cursor-pointer ${viewFilter === 'overdue' ? 'border-rose-400' : 'border-neutral-200 hover:border-neutral-300'}`}
        >
          <span className="text-[11px] uppercase tracking-wider font-semibold text-rose-600 block">Overdue Activities</span>
          <span className="text-2xl font-bold font-mono tabular-nums text-rose-700 mt-1 block">{summaryCounts.overdue}</span>
        </button>
        <button
          onClick={() => setViewFilter('upcoming')}
          className={`text-left bg-white p-3.5 rounded-md border transition cursor-pointer ${viewFilter === 'upcoming' ? 'border-amber-400' : 'border-neutral-200 hover:border-neutral-300'}`}
        >
          <span className="text-[11px] uppercase tracking-wider font-semibold text-amber-600 block">Due Next 14 Days</span>
          <span className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1 block">{summaryCounts.upcoming}</span>
        </button>
        <div className="bg-white p-3.5 rounded-md border border-neutral-200">
          <span className="text-[11px] uppercase tracking-wider font-semibold text-emerald-600 block">Completed</span>
          <span className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1 block">{summaryCounts.completed}</span>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white border border-neutral-200 rounded-md p-3 flex flex-wrap items-center gap-3 text-xs">
        {!embedded && (
          <select
            value={scopeProjectId}
            onChange={(e) => setScopeProjectId(e.target.value)}
            className="px-2.5 py-1.5 border border-neutral-300 rounded bg-white text-neutral-800"
          >
            <option value="all">All Organisation Projects ({projects.length})</option>
            {projects.map(p => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        )}

        <select
          value={viewFilter}
          onChange={(e) => setViewFilter(e.target.value as any)}
          className="px-2.5 py-1.5 border border-neutral-300 rounded bg-white text-neutral-800"
        >
          <option value="all">All Deadlines</option>
          <option value="overdue">Overdue Only</option>
          <option value="upcoming">Upcoming (Next 14 Days)</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as any)}
          className="px-2.5 py-1.5 border border-neutral-300 rounded bg-white text-neutral-800"
        >
          <option value="all">All Statuses</option>
          {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>

        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value as any)}
          className="px-2.5 py-1.5 border border-neutral-300 rounded bg-white text-neutral-800"
        >
          <option value="all">All Priorities</option>
          {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
        </select>

        <select
          value={activityTypeFilter}
          onChange={(e) => setActivityTypeFilter(e.target.value as any)}
          className="px-2.5 py-1.5 border border-neutral-300 rounded bg-white text-neutral-800"
        >
          <option value="all">All Categories</option>
          {ACTIVITY_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>

        <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-neutral-300 rounded bg-white text-neutral-800 cursor-pointer">
          <input
            type="checkbox"
            checked={onlyMyTasks}
            onChange={(e) => setOnlyMyTasks(e.target.checked)}
            className="rounded border-neutral-300"
          />
          <span>Assigned to me</span>
        </label>

        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Search title, assignee, type..."
          className="px-2.5 py-1.5 border border-neutral-300 rounded bg-white flex-1 min-w-[180px]"
        />
      </div>

      {/* Main Content */}
      {isLoading ? (
        <div className="bg-white border border-neutral-200 rounded-md p-10 text-center text-xs text-neutral-500">
          Loading MEAL activities from Supabase...
        </div>
      ) : viewMode === 'calendar' ? (
        <div className="bg-white border border-neutral-200 rounded-md overflow-hidden">
          <div className="px-4 py-3 border-b border-neutral-200 flex items-center justify-between bg-neutral-50">
            <h3 className="text-sm font-bold text-neutral-800">{monthLabel}</h3>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  if (calMonth === 0) { setCalMonth(11); setCalYear(calYear - 1); }
                  else setCalMonth(calMonth - 1);
                }}
              >
                Prev
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => { setCalYear(now.getUTCFullYear()); setCalMonth(now.getUTCMonth()); }}
              >
                Today
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  if (calMonth === 11) { setCalMonth(0); setCalYear(calYear + 1); }
                  else setCalMonth(calMonth + 1);
                }}
              >
                Next
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-7 border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500 text-center py-1.5">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => <div key={d}>{d}</div>)}
          </div>

          <div className="grid grid-cols-7 divide-x divide-y divide-neutral-200">
            {calendarCells.map(cell => (
              <div
                key={cell.dateIso}
                className={`min-h-[96px] p-1.5 space-y-1 ${cell.inCurrentMonth ? 'bg-white' : 'bg-neutral-50/70 text-neutral-400'} ${cell.dateIso === todayIso ? 'ring-1 ring-inset ring-primary-400' : ''}`}
              >
                <div className="text-[11px] font-mono tabular-nums font-semibold flex justify-between">
                  <span>{cell.dayNumber}</span>
                  {cell.activities.length > 0 && (
                    <span className="text-[10px] text-neutral-500">{cell.activities.length}</span>
                  )}
                </div>
                {cell.activities.slice(0, 3).map(act => (
                  <button
                    key={act.id}
                    onClick={() => openEditModal(act)}
                    className={`w-full text-left px-1.5 py-0.5 rounded text-[10px] border truncate block cursor-pointer ${getStatusClass(act)}`}
                    title={`${act.title} (${act.assignedToName})`}
                  >
                    {act.title}
                  </button>
                ))}
                {cell.activities.length > 3 && (
                  <span className="text-[10px] text-neutral-500 block px-1">+{cell.activities.length - 3} more</span>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : filteredActivities.length === 0 ? (
        <div className="bg-white border border-neutral-200 rounded-md p-10 text-center space-y-2">
          <p className="text-sm font-semibold text-neutral-800">No MEAL activities match this view</p>
          <p className="text-xs text-neutral-500">
            Schedule monitoring visits, data quality audits, or evaluation milestones to track accountability across teams.
          </p>
          {canCreateOrDelete && (
            <div className="pt-2">
              <Button size="sm" onClick={openCreateModal} leftIcon={<PlusIcon />}>
                Schedule First Activity
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-neutral-200 rounded-md overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-neutral-50 text-neutral-600 uppercase text-[11px] border-b border-neutral-200">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Activity</th>
                  <th className="py-2.5 px-3 font-semibold">Project / Linkages</th>
                  <th className="py-2.5 px-3 font-semibold">Assigned To</th>
                  <th className="py-2.5 px-3 font-semibold">Timeline</th>
                  <th className="py-2.5 px-3 font-semibold">Priority</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {filteredActivities.map(act => {
                  const proj = projects.find(p => p.id === act.projectId);
                  const overdue = isActivityOverdue(act, todayIso);
                  const linkedInd = indicators.find(i => i.id === act.indicatorId);
                  return (
                    <tr key={act.id} className="hover:bg-neutral-50/70">
                      <td className="py-3 px-3 align-top">
                        <div className="font-semibold text-neutral-900">{act.title}</div>
                        <div className="text-[11px] text-neutral-500 mt-0.5">{act.activityType.replace('_', ' ')}</div>
                        {act.description && <p className="text-[11px] text-neutral-600 mt-1 line-clamp-2">{act.description}</p>}
                      </td>
                      <td className="py-3 px-3 align-top text-neutral-700">
                        <div className="font-medium">{proj?.name || act.projectId}</div>
                        {linkedInd && (
                          <div className="text-[11px] text-primary-700 mt-0.5">Indicator: {linkedInd.name}</div>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top text-neutral-800">{act.assignedToName}</td>
                      <td className="py-3 px-3 align-top font-mono tabular-nums whitespace-nowrap">
                        <div className="text-neutral-600">{act.startDate}</div>
                        <div className={overdue ? 'text-rose-700 font-bold' : 'text-neutral-800'}>
                          Due: {act.dueDate} {overdue && '(OVERDUE)'}
                        </div>
                      </td>
                      <td className="py-3 px-3 align-top">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                          act.priority === 'Critical' ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : act.priority === 'High' ? 'bg-amber-50 text-amber-700 border-amber-200'
                          : 'bg-neutral-50 text-neutral-700 border-neutral-200'
                        }`}>
                          {act.priority}
                        </span>
                      </td>
                      <td className="py-3 px-3 align-top">
                        <select
                          value={act.status}
                          onChange={(e) => handleQuickStatusUpdate(act, e.target.value as MealActivityStatus)}
                          disabled={!canCreateOrDelete && act.assignedToId !== currentUser.id}
                          className={`px-2 py-1 rounded border text-[11px] font-semibold cursor-pointer ${getStatusClass(act)}`}
                        >
                          {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                        </select>
                      </td>
                      <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button size="sm" variant="ghost" onClick={() => openEditModal(act)} leftIcon={<EditIcon />}>
                            Edit
                          </Button>
                          {canCreateOrDelete && (
                            confirmDeleteId === act.id ? (
                              <>
                                <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteId(null)}>Cancel</Button>
                                <Button size="sm" variant="danger" onClick={() => handleDelete(act.id)}>Confirm</Button>
                              </>
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setConfirmDeleteId(act.id)}
                                className="text-rose-600 hover:bg-rose-50"
                                leftIcon={<DeleteIcon />}
                              >
                                Delete
                              </Button>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-[105] bg-neutral-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-lg border border-neutral-200 shadow-2xl max-w-xl w-full p-6 space-y-4 my-8">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
              <h3 className="text-base font-bold text-neutral-900">
                {editingId ? 'Update MEAL Activity' : 'Schedule MEAL Activity'}
              </h3>
              <button onClick={() => setIsModalOpen(false)} className="text-neutral-500 hover:text-neutral-800 text-lg cursor-pointer">&times;</button>
            </div>

            {modalError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">{modalError}</div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-neutral-700 mb-1">Project *</label>
                <select
                  value={formProjectId}
                  onChange={(e) => setFormProjectId(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded bg-white"
                >
                  {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold text-neutral-700 mb-1">Activity Title *</label>
                <input
                  type="text"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="e.g., Q4 Facility Verification & DQA Spot-Check"
                  className="w-full px-3 py-2 border border-neutral-300 rounded"
                />
              </div>

              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Activity Category</label>
                <select
                  value={formType}
                  onChange={(e) => setFormType(e.target.value as MealActivityType)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded bg-white"
                >
                  {ACTIVITY_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Assigned Team Member</label>
                {orgUsers.length > 0 ? (
                  <select
                    value={formAssignedId}
                    onChange={(e) => {
                      const uid = e.target.value;
                      setFormAssignedId(uid);
                      const matched = orgUsers.find(u => u.id === uid);
                      if (matched) setFormAssignedName(matched.name);
                    }}
                    className="w-full px-3 py-2 border border-neutral-300 rounded bg-white"
                  >
                    <option value="">Select user...</option>
                    {orgUsers.map(u => (
                      <option key={u.id} value={u.id}>{u.name} ({u.role.replace('_', ' ')})</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={formAssignedName}
                    onChange={(e) => setFormAssignedName(e.target.value)}
                    placeholder="Responsible officer name"
                    className="w-full px-3 py-2 border border-neutral-300 rounded"
                  />
                )}
              </div>

              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Start Date *</label>
                <input
                  type="date"
                  value={formStartDate}
                  onChange={(e) => setFormStartDate(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Due Date *</label>
                <input
                  type="date"
                  value={formDueDate}
                  onChange={(e) => setFormDueDate(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Priority</label>
                <select
                  value={formPriority}
                  onChange={(e) => setFormPriority(e.target.value as MealActivityPriority)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded bg-white"
                >
                  {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Status</label>
                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as MealActivityStatus)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded bg-white"
                >
                  {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Link to Indicator (Optional)</label>
                <select
                  value={formIndicatorId}
                  onChange={(e) => setFormIndicatorId(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded bg-white"
                >
                  <option value="">None</option>
                  {projectIndicatorsScoped.map(i => (
                    <option key={i.id} value={i.id}>{i.code ? `${i.code} — ` : ''}{i.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-neutral-700 mb-1">Link to Evaluation (Optional)</label>
                <select
                  value={formEvaluationId}
                  onChange={(e) => setFormEvaluationId(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded bg-white"
                >
                  <option value="">None</option>
                  {projectEvaluations.map(ev => (
                    <option key={ev.id} value={ev.id}>{ev.title}</option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold text-neutral-700 mb-1">Link to Objective / Output (Optional)</label>
                <select
                  value={formObjectiveId}
                  onChange={(e) => setFormObjectiveId(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded bg-white"
                >
                  <option value="">None</option>
                  {projectObjectives.map(o => (
                    <option key={o.id} value={o.id}>[{o.level.toUpperCase()}] {o.title}</option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold text-neutral-700 mb-1">Description / Methodology Notes</label>
                <textarea
                  rows={2}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded"
                  placeholder="Field sites, sample sizes, tools, or verification deliverables..."
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold text-neutral-700 mb-1">Completion / Status Notes</label>
                <input
                  type="text"
                  value={formCompletionNotes}
                  onChange={(e) => setFormCompletionNotes(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded"
                  placeholder="Optional update on progress or blockers..."
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-neutral-200">
              <Button size="sm" variant="secondary" onClick={() => setIsModalOpen(false)} disabled={isSaving}>Cancel</Button>
              <Button size="sm" onClick={handleSave} disabled={isSaving}>
                {isSaving ? 'Saving...' : editingId ? 'Update Activity' : 'Save Activity'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MealActivityTrackerView;
