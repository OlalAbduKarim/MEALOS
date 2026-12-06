import React, { useState, useEffect, useCallback } from 'react';
import { Project, RiskItem } from '../../types';
import Card from '../ui/Card';
import Button from '../ui/Button';
import { PlusIcon, ShieldCheckIcon, DeleteIcon } from '../../constants';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';

interface RiskRegisterViewProps {
  activeProject: Project | null;
}

export const RiskRegisterView: React.FC<RiskRegisterViewProps> = ({ activeProject }) => {
  const [risks, setRisks] = useState<RiskItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [isAdding, setIsAdding] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [deletingRiskId, setDeletingRiskId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<RiskItem['category']>('Operational');
  const [likelihood, setLikelihood] = useState<number>(3);
  const [impact, setImpact] = useState<number>(3);
  const [mitigation, setMitigation] = useState('');
  const [earlyWarning, setEarlyWarning] = useState('');
  const [owner, setOwner] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);

  const canManage = !accessControl.isReadOnly() && accessControl.getCurrentRole() !== 'enumerator';

  const loadRisks = useCallback(async () => {
    if (!activeProject?.id) {
      setRisks([]);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const res = await mealApiClient.getRiskItems(activeProject.id);
      if (!res.success) {
        setError(res.error || 'Failed to retrieve risk register from Supabase.');
      } else {
        setRisks(res.data || []);
      }
    } catch (e: any) {
      setError(e?.message || 'Error querying risk register from Supabase.');
    } finally {
      setIsLoading(false);
    }
  }, [activeProject?.id]);

  useEffect(() => {
    loadRisks();
  }, [loadRisks]);

  const handleSaveRisk = async () => {
    if (!activeProject || !title.trim() || !mitigation.trim()) {
      setModalError('Risk title and mitigation plan are required.');
      return;
    }
    setModalError(null);
    setIsSaving(true);

    const rating = likelihood * impact;
    const newRisk: RiskItem = {
      id: `risk_${Date.now()}`,
      projectId: activeProject.id,
      title: title.trim(),
      category,
      likelihood,
      impact,
      rating,
      earlyWarningIndicator: earlyWarning.trim() || undefined,
      mitigation: mitigation.trim(),
      owner: owner.trim() || 'Project Lead',
      status: 'active',
      reviewDate: new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0]
    };

    try {
      const res = await mealApiClient.saveRiskItem(newRisk);
      if (!res.success) {
        setModalError(res.error || 'Failed to save risk entry to Supabase.');
        return;
      }

      const currentUser = accessControl.getCurrentUser();
      await mealApiClient.logAudit({
        organisationId: activeProject.organisationId,
        projectId: activeProject.id,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        action: 'CREATE',
        entityType: 'risk_item',
        entityId: newRisk.id,
        details: `Created risk entry "${newRisk.title}" (Rating: ${newRisk.rating})`
      });

      await loadRisks();
      setIsAdding(false);
      setTitle('');
      setMitigation('');
      setEarlyWarning('');
      setOwner('');
    } catch (e: any) {
      setModalError(e?.message || 'Unexpected error saving risk entry.');
    } finally {
      setIsSaving(false);
    }
  };

  const confirmDeleteRisk = async () => {
    if (!deletingRiskId || !activeProject) return;
    setIsDeleting(true);
    setError(null);
    try {
      const res = await mealApiClient.deleteRiskItem(deletingRiskId);
      if (!res.success) {
        setError(res.error || 'Failed to delete risk entry from Supabase.');
        return;
      }

      const currentUser = accessControl.getCurrentUser();
      await mealApiClient.logAudit({
        organisationId: activeProject.organisationId,
        projectId: activeProject.id,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        action: 'DELETE',
        entityType: 'risk_item',
        entityId: deletingRiskId,
        details: `Deleted risk entry ${deletingRiskId}`
      });

      await loadRisks();
    } catch (e: any) {
      setError(e?.message || 'Failed to delete risk entry.');
    } finally {
      setIsDeleting(false);
      setDeletingRiskId(null);
    }
  };

  if (!activeProject) {
    return (
      <div className="p-8 text-center bg-white rounded-lg border border-neutral-200">
        <p className="text-neutral-600">Please select an active project to view Risk & Adaptive Management.</p>
      </div>
    );
  }

  // Count risk severity
  const highRisks = risks.filter(r => r.rating >= 15).length;
  const mediumRisks = risks.filter(r => r.rating >= 8 && r.rating < 15).length;
  const lowRisks = risks.filter(r => r.rating < 8).length;

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center justify-between">
          <div>
            <span className="font-bold">Database Error: </span>
            <span>{error}</span>
          </div>
          <button onClick={loadRisks} className="underline font-semibold hover:text-red-900">
            Retry
          </button>
        </div>
      )}

      {/* Header */}
      <div className="bg-white p-5 rounded-lg border border-neutral-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 bg-amber-50 text-amber-700 rounded-md">
              <ShieldCheckIcon className="w-6 h-6" />
            </span>
            <div>
              <h2 className="text-xl font-bold text-neutral-800">Risk, Assumptions & Adaptive Management</h2>
              <p className="text-xs text-neutral-500">
                5x5 Risk matrix, early-warning indicator links, mitigation strategies, and adaptive pivoting.
              </p>
            </div>
          </div>
        </div>

        {canManage && (
          <Button onClick={() => { setModalError(null); setIsAdding(true); }} leftIcon={<PlusIcon />}>
            Add New Risk / Assumption
          </Button>
        )}
      </div>

      {/* Heat Matrix Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4 border-l-4 border-l-rose-500 bg-white">
          <span className="text-xs font-semibold text-neutral-500 uppercase tracking-wider block">High / Extreme Severity (15-25)</span>
          <span className="text-2xl font-bold text-rose-600 mt-1 block">{highRisks}</span>
          <span className="text-xs text-neutral-400 mt-0.5 block">Requires immediate senior escalation</span>
        </Card>

        <Card className="p-4 border-l-4 border-l-amber-500 bg-white">
          <span className="text-xs font-semibold text-neutral-500 uppercase tracking-wider block">Medium Severity (8-14)</span>
          <span className="text-2xl font-bold text-amber-600 mt-1 block">{mediumRisks}</span>
          <span className="text-xs text-neutral-400 mt-0.5 block">Tracked via monthly early-warning indicators</span>
        </Card>

        <Card className="p-4 border-l-4 border-l-emerald-500 bg-white">
          <span className="text-xs font-semibold text-neutral-500 uppercase tracking-wider block">Low Severity (1-7)</span>
          <span className="text-2xl font-bold text-emerald-600 mt-1 block">{lowRisks}</span>
          <span className="text-xs text-neutral-400 mt-0.5 block">Standard routine operational mitigation</span>
        </Card>
      </div>

      {/* Risk Table */}
      <div className="bg-white rounded-lg border border-neutral-200 shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="p-10 text-center text-xs text-neutral-500">
            <div className="animate-spin rounded-full h-7 w-7 border-b-2 border-primary mx-auto mb-2"></div>
            Loading risk register from Supabase...
          </div>
        ) : risks.length === 0 ? (
          <div className="p-10 text-center text-sm text-neutral-500">
            No risk entries recorded for &ldquo;{activeProject.name}&rdquo; yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-neutral-50 text-neutral-600 text-xs uppercase font-semibold border-b">
                <tr>
                  <th className="py-3 px-4">Rating</th>
                  <th className="py-3 px-4">Risk Statement & Category</th>
                  <th className="py-3 px-4">Likelihood × Impact</th>
                  <th className="py-3 px-4">Mitigation & Adaptive Action</th>
                  <th className="py-3 px-4">Owner</th>
                  {canManage && <th className="py-3 px-4 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {risks.map(r => {
                  const badgeColor = r.rating >= 15 ? 'bg-rose-100 text-rose-800' : r.rating >= 8 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800';
                  return (
                    <tr key={r.id} className="hover:bg-neutral-50 transition">
                      <td className="py-3.5 px-4 font-bold">
                        <span className={`px-2.5 py-1 rounded text-xs font-black ${badgeColor}`}>
                          Score {r.rating}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-neutral-800 text-xs">{r.title}</div>
                        <div className="text-[11px] text-neutral-400 font-medium">{r.category} · Status: {r.status}</div>
                        {r.earlyWarningIndicator && (
                          <div className="text-[11px] text-primary mt-1">
                            <strong>Early Warning:</strong> {r.earlyWarningIndicator}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-mono">
                        L: {r.likelihood} × I: {r.impact}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-neutral-700 max-w-md leading-relaxed">
                        {r.mitigation}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-neutral-600">
                        {r.owner}
                      </td>
                      {canManage && (
                        <td className="py-3.5 px-4 text-right">
                          <button
                            onClick={() => setDeletingRiskId(r.id)}
                            className="p-1.5 text-neutral-400 hover:text-red-600 transition"
                            title="Delete entry"
                          >
                            <DeleteIcon className="w-4 h-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {deletingRiskId && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-neutral-800">Confirm Risk Deletion</h3>
            <p className="text-xs text-neutral-600">
              Delete this risk register entry permanently from Supabase?
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => setDeletingRiskId(null)} disabled={isDeleting}>
                Cancel
              </Button>
              <Button size="sm" onClick={confirmDeleteRisk} disabled={isDeleting} className="bg-red-600 hover:bg-red-700 text-white">
                {isDeleting ? 'Deleting...' : 'Delete Entry'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Add Risk Modal */}
      {isAdding && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-neutral-800">Add Risk or Critical Assumption</h3>
            {modalError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-md">
                {modalError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Risk Statement *</label>
              <input
                type="text"
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Extreme seasonal flooding damages clinic solar refrigerators"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Category</label>
                <select className="w-full px-2 py-2 border border-neutral-300 rounded text-xs bg-white" value={category} onChange={(e) => setCategory(e.target.value as any)}>
                  <option value="Operational">Operational</option>
                  <option value="Financial">Financial</option>
                  <option value="Contextual">Contextual</option>
                  <option value="Security">Security</option>
                  <option value="Environmental">Environmental</option>
                  <option value="Safeguarding">Safeguarding</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Likelihood (1-5)</label>
                <select className="w-full px-2 py-2 border border-neutral-300 rounded text-xs bg-white" value={likelihood} onChange={(e) => setLikelihood(parseInt(e.target.value, 10))}>
                  <option value={1}>1 - Rare</option>
                  <option value={2}>2 - Unlikely</option>
                  <option value={3}>3 - Possible</option>
                  <option value={4}>4 - Likely</option>
                  <option value={5}>5 - Almost Certain</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Impact (1-5)</label>
                <select className="w-full px-2 py-2 border border-neutral-300 rounded text-xs bg-white" value={impact} onChange={(e) => setImpact(parseInt(e.target.value, 10))}>
                  <option value={1}>1 - Negligible</option>
                  <option value={2}>2 - Minor</option>
                  <option value={3}>3 - Moderate</option>
                  <option value={4}>4 - Major</option>
                  <option value={5}>5 - Catastrophic</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Early Warning Indicator / Trigger</label>
              <input
                type="text"
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
                value={earlyWarning}
                onChange={(e) => setEarlyWarning(e.target.value)}
                placeholder="e.g., Weekly rainfall forecast exceeding 80mm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Mitigation Plan & Adaptive Strategy *</label>
              <textarea
                rows={2}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs focus:ring-2 focus:ring-primary"
                value={mitigation}
                onChange={(e) => setMitigation(e.target.value)}
                placeholder="Concrete actions to prevent or lessen the impact..."
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Designated Owner</label>
              <input
                type="text"
                className="w-full px-3 py-1.5 border border-neutral-300 rounded text-xs"
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                placeholder="e.g., District Operations Officer"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t">
              <Button size="sm" variant="secondary" onClick={() => setIsAdding(false)} disabled={isSaving}>Cancel</Button>
              <Button size="sm" onClick={handleSaveRisk} disabled={isSaving}>
                {isSaving ? 'Saving to Supabase...' : 'Save Risk Entry'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RiskRegisterView;
