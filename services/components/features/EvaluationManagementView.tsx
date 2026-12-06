import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Project, Evaluation } from '../../types';
import Card from '../ui/Card';
import Button from '../ui/Button';
import { PlusIcon, BookOpenIcon, EditIcon, DeleteIcon } from '../../constants';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import { recordDocumentVersion } from '../../services/versionService';
import DocumentVersionHistoryDrawer from '../ui/DocumentVersionHistoryDrawer';

interface EvaluationManagementViewProps {
  activeProject: Project | null;
  projects?: Project[];
  onSelectProject?: (projectId: string) => void;
}

const OECD_DAC_CRITERIA = [
  'Relevance',
  'Coherence',
  'Effectiveness',
  'Efficiency',
  'Impact',
  'Sustainability'
];

export const EvaluationManagementView: React.FC<EvaluationManagementViewProps> = ({
  activeProject,
  projects = [],
  onSelectProject
}) => {
  const [scopeProjectId, setScopeProjectId] = useState<string>(activeProject?.id || 'all');
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [selectedEval, setSelectedEval] = useState<Evaluation | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | Evaluation['status']>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | Evaluation['type']>('all');

  // Create / Edit Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEvalId, setEditingEvalId] = useState<string | null>(null);
  const [formProjectId, setFormProjectId] = useState<string>(activeProject?.id || '');
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<Evaluation['type']>('midterm');
  const [newStatus, setNewStatus] = useState<Evaluation['status']>('planned');
  const [newLead, setNewLead] = useState('');
  const [newBudget, setNewBudget] = useState('');
  const [newStartDate, setNewStartDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [newEndDate, setNewEndDate] = useState(() => new Date(Date.now() + 90 * 86400000).toISOString().split('T')[0]);
  const [newFindings, setNewFindings] = useState('');
  const [newRecommendationsText, setNewRecommendationsText] = useState('');
  const [newReportUrl, setNewReportUrl] = useState('');
  const [selectedCriteria, setSelectedCriteria] = useState<string[]>(['Relevance', 'Effectiveness']);
  const [modalError, setModalError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Delete confirmation & Version History state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  const canManage = !accessControl.isReadOnly() && accessControl.getCurrentRole() !== 'enumerator';

  const availableProjects = useMemo(() => {
    if (projects.length > 0) return projects;
    return activeProject ? [activeProject] : [];
  }, [projects, activeProject]);

  const projectMap = useMemo(() => {
    const map = new Map<string, Project>();
    for (const p of availableProjects) map.set(p.id, p);
    return map;
  }, [availableProjects]);

  useEffect(() => {
    if (activeProject?.id) {
      setScopeProjectId(activeProject.id);
    } else if (scopeProjectId !== 'all' && !availableProjects.some(p => p.id === scopeProjectId)) {
      setScopeProjectId('all');
    }
  }, [activeProject?.id, availableProjects]);

  const loadEvaluations = useCallback(async () => {
    const projectIds = availableProjects.map(p => p.id);
    if (scopeProjectId === 'all' && projectIds.length === 0) {
      setEvaluations([]);
      setSelectedEval(null);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const res =
        scopeProjectId === 'all'
          ? await mealApiClient.getEvaluations(undefined, projectIds)
          : await mealApiClient.getEvaluations(scopeProjectId);

      if (!res.success) {
        setError(res.error || 'Failed to retrieve evaluations from Supabase.');
      } else {
        const list = res.data || [];
        setEvaluations(list);
        setSelectedEval(prev => (prev && list.find(e => e.id === prev.id)) || list[0] || null);
      }
    } catch (e: any) {
      setError(e?.message || 'Error querying evaluations from Supabase.');
    } finally {
      setIsLoading(false);
    }
  }, [scopeProjectId, availableProjects]);

  useEffect(() => {
    loadEvaluations();
  }, [loadEvaluations]);

  const filteredEvaluations = useMemo(() => {
    return evaluations.filter(ev => {
      if (statusFilter !== 'all' && ev.status !== statusFilter) return false;
      if (typeFilter !== 'all' && ev.type !== typeFilter) return false;
      return true;
    });
  }, [evaluations, statusFilter, typeFilter]);

  useEffect(() => {
    if (selectedEval && !filteredEvaluations.some(e => e.id === selectedEval.id)) {
      setSelectedEval(filteredEvaluations[0] || null);
    } else if (!selectedEval && filteredEvaluations.length > 0) {
      setSelectedEval(filteredEvaluations[0]);
    }
  }, [filteredEvaluations, selectedEval]);

  const openCreateModal = () => {
    const defaultProjId =
      scopeProjectId !== 'all'
        ? scopeProjectId
        : activeProject?.id || availableProjects[0]?.id || '';
    setEditingEvalId(null);
    setFormProjectId(defaultProjId);
    setNewTitle('');
    setNewType('midterm');
    setNewStatus('planned');
    setNewLead('');
    setNewBudget('');
    setNewStartDate(new Date().toISOString().split('T')[0]);
    setNewEndDate(new Date(Date.now() + 90 * 86400000).toISOString().split('T')[0]);
    setNewFindings('');
    setNewRecommendationsText('');
    setNewReportUrl('');
    setSelectedCriteria(['Relevance', 'Effectiveness']);
    setModalError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (ev: Evaluation) => {
    setEditingEvalId(ev.id);
    setFormProjectId(ev.projectId);
    setNewTitle(ev.title);
    setNewType(ev.type);
    setNewStatus(ev.status);
    setNewLead(ev.leadEvaluator || '');
    setNewBudget(ev.budget !== undefined ? String(ev.budget) : '');
    setNewStartDate(ev.startDate || new Date().toISOString().split('T')[0]);
    setNewEndDate(ev.endDate || new Date(Date.now() + 90 * 86400000).toISOString().split('T')[0]);
    setNewFindings(ev.keyFindings || '');
    setNewRecommendationsText((ev.recommendations || []).join('\n'));
    setNewReportUrl(ev.reportUrl || '');
    setSelectedCriteria(ev.criteria && ev.criteria.length > 0 ? ev.criteria : ['Relevance', 'Effectiveness']);
    setModalError(null);
    setIsModalOpen(true);
  };

  const handleSaveEvaluation = async () => {
    const targetProjectId = formProjectId || activeProject?.id;
    if (!targetProjectId) {
      setModalError('Please select a target project for this evaluation.');
      return;
    }
    if (!newTitle.trim()) {
      setModalError('Evaluation title is required.');
      return;
    }
    setModalError(null);
    setIsSaving(true);

    const parsedRecommendations = newRecommendationsText
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);

    const parsedBudget = newBudget.trim() ? Number(newBudget.trim()) : undefined;
    if (parsedBudget !== undefined && isNaN(parsedBudget)) {
      setModalError('Budget must be a valid number.');
      setIsSaving(false);
      return;
    }

    const record: Evaluation = {
      id: editingEvalId || `eval_${Date.now()}`,
      projectId: targetProjectId,
      title: newTitle.trim(),
      type: newType,
      status: newStatus,
      leadEvaluator: newLead.trim() || 'To be commissioned',
      budget: parsedBudget,
      criteria: selectedCriteria.length > 0 ? selectedCriteria : ['Relevance', 'Effectiveness'],
      keyFindings: newFindings.trim() || 'Evaluation in inception phase; data collection instruments being developed.',
      recommendations:
        parsedRecommendations.length > 0
          ? parsedRecommendations
          : [
              'Establish independent beneficiary verification mechanism prior to endline.',
              'Track disaggregated indicators by vulnerable sub-groups.'
            ],
      startDate: newStartDate || new Date().toISOString().split('T')[0],
      endDate: newEndDate || new Date(Date.now() + 90 * 86400000).toISOString().split('T')[0],
      reportUrl: newReportUrl.trim() || undefined
    };

    try {
      const res = await mealApiClient.saveEvaluation(record);
      if (!res.success) {
        setModalError(res.error || 'Failed to save evaluation to Supabase.');
        return;
      }

      const currentUser = accessControl.getCurrentUser();
      const targetProj = projectMap.get(targetProjectId);
      await mealApiClient.logAudit({
        organisationId: targetProj?.organisationId || currentUser.organisationId || '',
        projectId: targetProjectId,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        action: editingEvalId ? 'UPDATE' : 'CREATE',
        entityType: 'evaluation',
        entityId: record.id,
        details: `${editingEvalId ? 'Updated' : 'Registered'} ${record.type} evaluation "${record.title}"`
      });

      recordDocumentVersion({
        organisationId: targetProj?.organisationId || currentUser.organisationId || '',
        projectId: targetProjectId,
        entityType: 'evaluation',
        entityId: record.id,
        changeSummary: `${editingEvalId ? 'Updated' : 'Registered'} evaluation "${record.title}" (${record.status})`,
        snapshotData: record
      }).catch(() => {});

      await loadEvaluations();
      setSelectedEval(record);
      setIsModalOpen(false);
    } catch (e: any) {
      setModalError(e?.message || 'Unexpected error saving evaluation.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteEvaluation = async (ev: Evaluation) => {
    setIsDeleting(true);
    setError(null);
    try {
      const res = await mealApiClient.deleteEvaluation(ev.id);
      if (!res.success) {
        setError(res.error || 'Failed to delete evaluation from Supabase.');
        return;
      }
      const currentUser = accessControl.getCurrentUser();
      const targetProj = projectMap.get(ev.projectId);
      await mealApiClient.logAudit({
        organisationId: targetProj?.organisationId || currentUser.organisationId || '',
        projectId: ev.projectId,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        action: 'DELETE',
        entityType: 'evaluation',
        entityId: ev.id,
        details: `Deleted evaluation "${ev.title}"`
      });
      setConfirmDeleteId(null);
      if (selectedEval?.id === ev.id) {
        setSelectedEval(null);
      }
      await loadEvaluations();
    } catch (e: any) {
      setError(e?.message || 'Failed to delete evaluation.');
    } finally {
      setIsDeleting(false);
    }
  };

  const getStatusBadgeClasses = (status: Evaluation['status']) => {
    switch (status) {
      case 'completed':
        return 'bg-emerald-100 text-emerald-800 border-emerald-200';
      case 'in_progress':
        return 'bg-amber-100 text-amber-800 border-amber-200';
      default:
        return 'bg-neutral-100 text-neutral-700 border-neutral-200';
    }
  };

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center justify-between">
          <div>
            <span className="font-bold">Database Error: </span>
            <span>{error}</span>
          </div>
          <button onClick={loadEvaluations} className="underline font-semibold hover:text-red-900">
            Retry
          </button>
        </div>
      )}

      {/* Header & Scope Controls */}
      <div className="bg-white p-5 rounded-lg border border-neutral-200 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="p-2 bg-indigo-50 text-indigo-700 rounded-md">
              <BookOpenIcon className="w-6 h-6" />
            </span>
            <div>
              <h2 className="text-xl font-bold text-neutral-800">Evaluation Management (OECD-DAC Framework)</h2>
              <p className="text-xs text-neutral-500">
                Baseline, mid-term, endline, and impact evaluations, findings synthesis, and management responses.
              </p>
            </div>
          </div>

          {canManage && (
            <Button
              onClick={openCreateModal}
              leftIcon={<PlusIcon />}
              disabled={availableProjects.length === 0}
            >
              Register New Evaluation
            </Button>
          )}
        </div>

        {/* Project Scope & Filters Bar */}
        <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-neutral-100 text-xs">
          <div className="flex items-center gap-2">
            <label htmlFor="eval-project-scope" className="font-semibold text-neutral-600">
              Project Scope:
            </label>
            <select
              id="eval-project-scope"
              value={scopeProjectId}
              onChange={(e) => setScopeProjectId(e.target.value)}
              className="px-2.5 py-1.5 border border-neutral-300 rounded bg-white text-neutral-800 font-medium focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <option value="all">All Organisation Projects ({availableProjects.length})</option>
              {availableProjects.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="eval-type-filter" className="font-semibold text-neutral-600">
              Type:
            </label>
            <select
              id="eval-type-filter"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as any)}
              className="px-2.5 py-1.5 border border-neutral-300 rounded bg-white text-neutral-800 focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <option value="all">All Types</option>
              <option value="baseline">Baseline</option>
              <option value="midterm">Mid-Term</option>
              <option value="endline">Endline</option>
              <option value="impact">Impact</option>
              <option value="thematic">Thematic</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="eval-status-filter" className="font-semibold text-neutral-600">
              Status:
            </label>
            <select
              id="eval-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-2.5 py-1.5 border border-neutral-300 rounded bg-white text-neutral-800 focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <option value="all">All Statuses</option>
              <option value="planned">Planned</option>
              <option value="in_progress">In Progress</option>
              <option value="completed">Completed</option>
            </select>
          </div>

          {scopeProjectId !== 'all' && !activeProject && onSelectProject && (
            <button
              onClick={() => onSelectProject(scopeProjectId)}
              className="ml-auto text-primary hover:underline font-semibold cursor-pointer"
            >
              Open Project Workspace &rarr;
            </button>
          )}
        </div>
      </div>

      {availableProjects.length === 0 ? (
        <Card className="text-center py-10">
          <p className="text-sm font-medium text-neutral-700">No projects exist in your organisation yet.</p>
          <p className="text-xs text-neutral-500 mt-1">Create a project on Application Home first, then register evaluations here.</p>
        </Card>
      ) : isLoading ? (
        <div className="p-10 text-center bg-white rounded-lg border border-neutral-200 text-xs text-neutral-500">
          <div className="animate-spin rounded-full h-7 w-7 border-b-2 border-primary mx-auto mb-2"></div>
          Loading evaluations from Supabase...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Evaluations List */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold text-neutral-500 uppercase tracking-wider">
              Evaluation Studies ({filteredEvaluations.length})
            </h3>

            {filteredEvaluations.length === 0 ? (
              <Card className="text-center py-8 space-y-3">
                <p className="text-xs text-neutral-500">
                  {evaluations.length === 0
                    ? 'No evaluations registered yet for this scope.'
                    : 'No evaluations match the selected filters.'}
                </p>
                {canManage && evaluations.length === 0 && (
                  <Button size="sm" onClick={openCreateModal} leftIcon={<PlusIcon />}>
                    Register First Evaluation
                  </Button>
                )}
              </Card>
            ) : (
              filteredEvaluations.map(ev => {
                const isSelected = selectedEval?.id === ev.id;
                const proj = projectMap.get(ev.projectId);
                return (
                  <div
                    key={ev.id}
                    onClick={() => setSelectedEval(ev)}
                    className={`p-4 rounded-lg border cursor-pointer transition ${
                      isSelected ? 'bg-indigo-50 border-indigo-300 shadow-xs' : 'bg-white border-neutral-200 hover:border-neutral-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-indigo-100 text-indigo-800">
                        {ev.type}
                      </span>
                      <span className={`px-2 py-0.5 rounded text-[10px] capitalize font-semibold border ${getStatusBadgeClasses(ev.status)}`}>
                        {ev.status.replace('_', ' ')}
                      </span>
                    </div>

                    <h4 className="font-bold text-neutral-800 text-sm mb-1">{ev.title}</h4>
                    {scopeProjectId === 'all' && proj && (
                      <p className="text-[11px] text-primary font-medium mb-1 truncate">{proj.name}</p>
                    )}
                    <p className="text-xs text-neutral-500">{ev.leadEvaluator}</p>
                    <div className="text-[11px] text-neutral-400 font-mono mt-2">
                      {ev.startDate} → {ev.endDate}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Selected Evaluation Detail Dossier */}
          <div className="lg:col-span-2 space-y-4">
            {selectedEval ? (
              <Card className="space-y-5 border border-neutral-200">
                <div className="border-b border-neutral-100 pb-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-xs font-bold uppercase">
                        {selectedEval.type} Evaluation
                      </span>
                      <span className={`px-2 py-0.5 rounded text-xs capitalize font-semibold border ${getStatusBadgeClasses(selectedEval.status)}`}>
                        {selectedEval.status.replace('_', ' ')}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setIsHistoryOpen(true)}
                      >
                        Version History
                      </Button>
                      {canManage && (
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditModal(selectedEval)}
                            leftIcon={<EditIcon />}
                          >
                            Edit
                          </Button>
                        {confirmDeleteId === selectedEval.id ? (
                          <div className="flex items-center gap-1.5">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setConfirmDeleteId(null)}
                              disabled={isDeleting}
                            >
                              Cancel
                            </Button>
                            <Button
                              size="sm"
                              onClick={() => handleDeleteEvaluation(selectedEval)}
                              disabled={isDeleting}
                              className="bg-red-600 hover:bg-red-700 text-white"
                            >
                              {isDeleting ? 'Deleting...' : 'Confirm Delete'}
                            </Button>
                          </div>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setConfirmDeleteId(selectedEval.id)}
                            className="text-red-600 hover:bg-red-50"
                            leftIcon={<DeleteIcon />}
                          >
                            Delete
                          </Button>
                        )}
                        </>
                      )}
                    </div>
                  </div>

                  <h3 className="text-xl font-bold text-neutral-800">{selectedEval.title}</h3>
                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-neutral-500 mt-1.5">
                    <span>Project: <strong className="text-neutral-700">{projectMap.get(selectedEval.projectId)?.name || selectedEval.projectId}</strong></span>
                    <span>Lead: <strong className="text-neutral-700">{selectedEval.leadEvaluator}</strong></span>
                    <span>Timeline: <strong className="text-neutral-700">{selectedEval.startDate} → {selectedEval.endDate}</strong></span>
                    {selectedEval.budget !== undefined && (
                      <span>Budget: <strong className="text-neutral-700">${selectedEval.budget.toLocaleString()}</strong></span>
                    )}
                  </div>
                  {selectedEval.reportUrl && (
                    <p className="text-xs mt-2">
                      <a
                        href={selectedEval.reportUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary hover:underline font-medium"
                      >
                        View Evaluation Report Link &rarr;
                      </a>
                    </p>
                  )}
                </div>

                {/* OECD DAC Criteria tags */}
                <div>
                  <span className="text-xs font-bold text-neutral-600 block mb-1.5">Evaluated OECD-DAC Criteria:</span>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedEval.criteria.map(crit => (
                      <span key={crit} className="px-2.5 py-1 bg-neutral-100 text-neutral-700 font-semibold rounded text-xs border border-neutral-200">
                        ✓ {crit}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Key Findings */}
                <div className="bg-neutral-50 p-4 rounded-lg border border-neutral-200">
                  <h4 className="text-xs font-bold text-neutral-700 uppercase tracking-wider mb-2">
                    Key Evaluative Findings & Evidence Synthesis
                  </h4>
                  <p className="text-xs text-neutral-700 leading-relaxed whitespace-pre-line">
                    {selectedEval.keyFindings}
                  </p>
                </div>

                {/* Management Response & Recommendations Tracker */}
                <div>
                  <h4 className="text-xs font-bold text-neutral-700 uppercase tracking-wider mb-2">
                    Actionable Recommendations & Management Responses
                  </h4>
                  <div className="space-y-2">
                    {selectedEval.recommendations.map((rec, i) => (
                      <div key={i} className="p-3 bg-white rounded border border-neutral-200 flex items-start gap-2.5 text-xs">
                        <span className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">
                          {i + 1}
                        </span>
                        <div className="flex-1">
                          <p className="text-neutral-800 font-medium">{rec}</p>
                          <span className="text-[10px] text-emerald-700 font-semibold mt-1 inline-block">
                            Status: Tracked in Management Response Plan
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>
            ) : (
              <Card className="text-center py-12">
                <p className="text-neutral-500 text-sm">Select an evaluation from the list or register a new one to view its dossier.</p>
              </Card>
            )}
          </div>
        </div>
      )}

      {/* Create / Edit Evaluation Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full p-6 space-y-4 my-8">
            <h3 className="text-base font-bold text-neutral-800">
              {editingEvalId ? 'Edit Evaluation Dossier' : 'Commission / Register New Evaluation'}
            </h3>
            {modalError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-md">
                {modalError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Project *</label>
              <select
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm bg-white"
                value={formProjectId}
                onChange={(e) => setFormProjectId(e.target.value)}
                disabled={Boolean(editingEvalId)}
              >
                {availableProjects.map(p => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Study Title *</label>
              <input
                type="text"
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g., Endline Impact Assessment of Maternal Care Voucher System"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Evaluation Type</label>
                <select
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-sm bg-white"
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as any)}
                >
                  <option value="baseline">Baseline Survey</option>
                  <option value="midterm">Mid-Term Evaluation</option>
                  <option value="endline">Endline Evaluation</option>
                  <option value="impact">Impact Assessment</option>
                  <option value="thematic">Thematic Review</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Status</label>
                <select
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-sm bg-white"
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value as any)}
                >
                  <option value="planned">Planned</option>
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Lead Evaluator / Institution</label>
                <input
                  type="text"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-sm"
                  value={newLead}
                  onChange={(e) => setNewLead(e.target.value)}
                  placeholder="e.g., Independent M&E Firm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Budget (Optional)</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-sm"
                  value={newBudget}
                  onChange={(e) => setNewBudget(e.target.value)}
                  placeholder="e.g., 25000"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Start Date</label>
                <input
                  type="date"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-sm"
                  value={newStartDate}
                  onChange={(e) => setNewStartDate(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">End Date</label>
                <input
                  type="date"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-sm"
                  value={newEndDate}
                  onChange={(e) => setNewEndDate(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">OECD-DAC Criteria to Evaluate</label>
              <div className="grid grid-cols-3 gap-2 text-xs">
                {OECD_DAC_CRITERIA.map(crit => (
                  <label key={crit} className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedCriteria.includes(crit)}
                      onChange={(e) => {
                        if (e.target.checked) setSelectedCriteria(prev => [...prev, crit]);
                        else setSelectedCriteria(prev => prev.filter(c => c !== crit));
                      }}
                      className="text-primary rounded"
                    />
                    {crit}
                  </label>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Summary Findings / Terms of Reference</label>
              <textarea
                rows={3}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary"
                value={newFindings}
                onChange={(e) => setNewFindings(e.target.value)}
                placeholder="Scope of work, methodology (mixed-methods, quasi-experimental), or initial key findings..."
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Recommendations (one per line)</label>
              <textarea
                rows={2}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary"
                value={newRecommendationsText}
                onChange={(e) => setNewRecommendationsText(e.target.value)}
                placeholder="Enter each recommendation on a new line..."
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Report URL (Optional)</label>
              <input
                type="url"
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm"
                value={newReportUrl}
                onChange={(e) => setNewReportUrl(e.target.value)}
                placeholder="https://..."
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t">
              <Button variant="secondary" size="sm" onClick={() => setIsModalOpen(false)} disabled={isSaving}>Cancel</Button>
              <Button size="sm" onClick={handleSaveEvaluation} disabled={isSaving}>
                {isSaving ? 'Saving to Supabase...' : (editingEvalId ? 'Update Evaluation' : 'Save Evaluation')}
              </Button>
            </div>
          </div>
        </div>
      )}
      {selectedEval && (
        <DocumentVersionHistoryDrawer
          isOpen={isHistoryOpen}
          onClose={() => setIsHistoryOpen(false)}
          entityType="evaluation"
          entityId={selectedEval.id}
          entityTitle={selectedEval.title}
          currentLiveSnapshot={selectedEval}
          canRestore={canManage}
          onRestoreSnapshot={async (snap) => {
            const restored: Evaluation = { ...snap, id: selectedEval.id, projectId: selectedEval.projectId } as Evaluation;
            const res = await mealApiClient.saveEvaluation(restored);
            if (res.success) {
              await loadEvaluations();
              setSelectedEval(restored);
            }
            return res.success;
          }}
        />
      )}
    </div>
  );
};

export default EvaluationManagementView;
