import React, { useState, useEffect, useCallback } from 'react';
import { Project, FormSubmission, CollectionForm, Indicator, DataPoint } from '../../types';
import Card from '../ui/Card';
import Button from '../ui/Button';
import { ClipboardListIcon } from '../../constants';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import { koboClient } from '../../services/koboClient';

interface FormSubmissionsViewProps {
  activeProject: Project | null;
  projectIndicators: Indicator[];
  onAddDataPoint?: (dataPoint: Omit<DataPoint, 'id'>) => Promise<void> | void;
}

export const FormSubmissionsView: React.FC<FormSubmissionsViewProps> = ({ 
  activeProject,
  projectIndicators = [],
  onAddDataPoint
}) => {
  const [submissions, setSubmissions] = useState<FormSubmission[]>([]);
  const [forms, setForms] = useState<CollectionForm[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [page, setPage] = useState<number>(1);
  const pageSize = 25;
  const [totalCount, setTotalCount] = useState<number>(0);
  const [hasMore, setHasMore] = useState<boolean>(false);

  const [selectedSub, setSelectedSub] = useState<FormSubmission | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [activeProject?.id, statusFilter]);

  const loadData = useCallback(async () => {
    if (!activeProject?.id) return;
    setIsLoading(true);
    setLoadError(null);
    try {
      const [subsRes, formsRes] = await Promise.all([
        mealApiClient.getFormSubmissionsPage({
          projectId: activeProject.id,
          status: statusFilter,
          page,
          pageSize
        }),
        mealApiClient.getCollectionForms(activeProject.id)
      ]);

      if (subsRes.error) {
        setLoadError(`Database query error: ${subsRes.error}`);
      } else if (subsRes.data) {
        setSubmissions(subsRes.data.items);
        setTotalCount(subsRes.data.totalCount);
        setHasMore(subsRes.data.hasMore);
      }

      if (formsRes.data) {
        setForms(formsRes.data);
      }
    } catch (e: any) {
      setLoadError(e.message || 'Failed to load form submissions from Supabase.');
    } finally {
      setIsLoading(false);
    }
  }, [activeProject?.id, statusFilter, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleUpdateStatus = async (sub: FormSubmission, newStatus: FormSubmission['status']) => {
    setActionError(null);
    setActionSuccess(null);

    const currentUser = accessControl.getCurrentUser();

    // 1. Enforce Separation of Duties
    if (newStatus === 'approved') {
      if (sub.enumeratorId === currentUser.id && currentUser.id !== 'guest') {
        setActionError('Separation of Duties Violation: You cannot approve your own submission. An independent MEAL Officer or Reviewer must verify this record.');
        return;
      }

      const approvalCheck = accessControl.canApproveSubmission(sub);
      if (!approvalCheck.allowed) {
        setActionError(`Access Denied: ${approvalCheck.reason}`);
        return;
      }
    }

    setIsProcessing(true);
    try {
      const updatedSub: FormSubmission = {
        ...sub,
        status: newStatus,
        reviewNotes: reviewNote.trim() || undefined,
        reviewerName: currentUser.name || 'MEAL Officer',
        approvedAt: newStatus === 'approved' ? new Date().toISOString() : sub.approvedAt
      };

      const res = await mealApiClient.saveFormSubmission(updatedSub);
      if (res.error) {
        setActionError(`Database update failed: ${res.error}`);
        setIsProcessing(false);
        return;
      }

      // If approved, commit any linked indicator values into the indicator tracking table
      if (newStatus === 'approved' && onAddDataPoint) {
        const parentForm = forms.find(f => f.id === sub.formId);
        if (parentForm) {
          for (const field of parentForm.fields) {
            if (field.mappedIndicatorId && sub.data[field.id] !== undefined) {
              const rawVal = sub.data[field.id];
              const numVal = typeof rawVal === 'number' ? rawVal : parseFloat(String(rawVal));
              const actualVal = !isNaN(numVal) ? numVal : String(rawVal);

              await onAddDataPoint({
                indicatorId: field.mappedIndicatorId,
                projectId: activeProject?.id,
                actualValue: actualVal,
                collectionDate: (sub.submissionDate || new Date().toISOString()).split('T')[0],
                notes: `Auto-verified from Form Submission #${sub.id} (${parentForm.title}). Review: ${reviewNote || 'Approved'}`,
                verificationStatus: 'verified',
                verifiedBy: currentUser.name || 'MEAL Reviewer',
                submissionId: sub.id,
                koboSubmissionId: sub.externalSubmissionId,
                sourceType: sub.externalSource === 'kobo' ? 'kobo' : 'native_form',
                tags: { source: sub.externalSource || 'digital_form', enumerator: sub.enumeratorName }
              });
            }
          }
        }
      }

      // Log to Immutable Audit Trail
      if (activeProject) {
        await mealApiClient.logAudit({
          organisationId: activeProject.organisationId,
          projectId: activeProject.id,
          actorName: currentUser.name,
          actorRole: currentUser.role,
          action: 'VERIFY_SUBMISSION',
          entityType: 'form_submission',
          entityId: sub.id,
          details: `Submission #${sub.id} status transitioned to "${newStatus}" by ${currentUser.name} (${currentUser.role}). Notes: ${reviewNote || 'N/A'}`
        });
      }

      setActionSuccess(`Submission successfully updated to "${newStatus.replace('_', ' ')}".`);
      await loadData();
      setTimeout(() => {
        setSelectedSub(null);
        setReviewNote('');
        setActionSuccess(null);
      }, 1000);
    } catch (e: any) {
      setActionError(e.message || 'An error occurred during submission verification.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleResolveConflict = async (
    sub: FormSubmission,
    resolution: 'accept_upstream' | 'keep_local'
  ) => {
    setActionError(null);
    setActionSuccess(null);
    setIsProcessing(true);
    try {
      const res = await koboClient.resolveSubmissionConflict({
        submissionId: sub.id,
        resolution
      });
      if (!res.success) {
        setActionError(res.error || 'Failed to resolve KoboToolbox conflict.');
        return;
      }
      setActionSuccess(
        resolution === 'accept_upstream'
          ? 'Upstream Kobo payload accepted and submission placed under review.'
          : 'Local submission retained and sync conflict marked resolved.'
      );
      await loadData();
      setTimeout(() => {
        setSelectedSub(null);
        setActionSuccess(null);
      }, 1000);
    } catch (e: any) {
      setActionError(e?.message || 'Conflict resolution failed.');
    } finally {
      setIsProcessing(false);
    }
  };

  const filtered = submissions;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  if (!activeProject) {
    return (
      <div className="p-8 text-center bg-white rounded-lg border border-neutral-200">
        <p className="text-neutral-600">Please select an active project to view submissions.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Database Error Banner */}
      {loadError && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center justify-between">
          <div>
            <span className="font-bold">Database Error: </span>
            <span>{loadError}</span>
          </div>
          <button onClick={() => loadData()} className="underline font-semibold hover:text-red-900">
            Retry
          </button>
        </div>
      )}

      {/* Header */}
      <div className="bg-white p-5 rounded-lg border border-neutral-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-neutral-800">Field Submissions & Verification Queue</h2>
          <p className="text-xs text-neutral-500">
            Review raw field survey records, inspect GPS metadata, and approve verified data into MEAL indicators.
          </p>
        </div>

        {/* Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 bg-neutral-100 p-1 rounded-lg">
          {['all', 'submitted', 'under_review', 'approved', 'returned'].map(status => (
            <button
              key={status}
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1 rounded text-xs font-semibold capitalize transition ${
                statusFilter === status 
                  ? 'bg-white text-primary shadow-xs' 
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              {status.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      {/* Submissions List */}
      {isLoading ? (
        <div className="p-12 text-center bg-white rounded-lg border border-neutral-200">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-2"></div>
          <p className="text-xs text-neutral-500">Querying submissions from Supabase PostgreSQL...</p>
        </div>
      ) : filtered.length === 0 ? (
        <Card className="text-center py-12">
          <ClipboardListIcon className="w-12 h-12 text-neutral-400 mx-auto mb-2" />
          <h3 className="text-base font-semibold text-neutral-700">No Submissions Found</h3>
          <p className="text-xs text-neutral-500 mt-1">
            {statusFilter === 'all' 
              ? 'No field forms have been filled yet. Use the Form Builder to collect field records.'
              : `No submissions currently in "${statusFilter}" status.`}
          </p>
        </Card>
      ) : (
        <div className="bg-white rounded-lg border border-neutral-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-neutral-50 text-neutral-600 border-b border-neutral-200 text-xs uppercase tracking-wider font-semibold">
                <tr>
                  <th className="py-3 px-4">Submission Ref</th>
                  <th className="py-3 px-4">Form Title</th>
                  <th className="py-3 px-4">Enumerator</th>
                  <th className="py-3 px-4">Date Submitted</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {filtered.map(sub => {
                  const form = forms.find(f => f.id === sub.formId);
                  const statusColors: Record<string, string> = {
                    submitted: 'bg-blue-100 text-blue-800',
                    under_review: 'bg-amber-100 text-amber-800',
                    approved: 'bg-emerald-100 text-emerald-800',
                    returned: 'bg-rose-100 text-rose-800',
                    draft: 'bg-neutral-100 text-neutral-600'
                  };
                  const hasConflict =
                    sub.syncConflictStatus === 'upstream_modified' ||
                    sub.syncConflictStatus === 'upstream_deleted';

                  return (
                    <tr key={sub.id} className={`hover:bg-neutral-50 transition ${hasConflict ? 'bg-amber-50/40' : ''}`}>
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-neutral-800">
                        <div>{sub.id.substring(0, 16)}</div>
                        <div className="flex flex-wrap items-center gap-1 mt-1 font-sans">
                          {sub.externalSource === 'kobo' ? (
                            <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-semibold">
                              KoboCollect {sub.externalSubmissionId ? `#${sub.externalSubmissionId}` : ''}
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-600 text-[10px] font-medium">
                              Native
                            </span>
                          )}
                          {sub.syncConflictStatus === 'upstream_modified' && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                              Upstream Edited
                            </span>
                          )}
                          {sub.syncConflictStatus === 'upstream_deleted' && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                              Deleted Upstream
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-medium text-neutral-800">
                        {form?.title || 'Unknown Form'}
                      </td>
                      <td className="py-3 px-4 text-neutral-600 text-xs">
                        {sub.enumeratorName}
                      </td>
                      <td className="py-3 px-4 text-neutral-500 text-xs">
                        {new Date(sub.submissionDate).toLocaleDateString()}
                      </td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded text-xs font-semibold capitalize ${statusColors[sub.status] || 'bg-neutral-100 text-neutral-700'}`}>
                          {sub.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Button 
                          size="sm" 
                          variant="secondary"
                          onClick={() => { 
                            setSelectedSub(sub); 
                            setReviewNote(sub.reviewNotes || ''); 
                            setActionError(null);
                            setActionSuccess(null);
                          }}
                        >
                          {hasConflict ? 'Resolve & Verify' : 'Inspect & Verify'}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {totalCount > 0 && (
            <div className="px-4 py-3 bg-neutral-50 border-t border-neutral-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-neutral-600">
              <span>
                Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, totalCount)} of{' '}
                <strong>{totalCount.toLocaleString()}</strong> submissions (Page {page} of {totalPages})
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  disabled={page <= 1 || isLoading}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setPage(p => p + 1)}
                  disabled={!hasMore || isLoading}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Inspect & Review Modal */}
      {selectedSub && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="p-4 bg-neutral-900 text-white flex items-center justify-between">
              <div>
                <span className="text-xs uppercase text-neutral-400">Submission Verification</span>
                <h3 className="text-base font-bold">Ref: {selectedSub.id}</h3>
              </div>
              <button 
                onClick={() => setSelectedSub(null)}
                className="text-neutral-400 hover:text-white text-lg font-bold"
              >
                ✕
              </button>
            </div>

            {actionError && (
              <div className="p-3 bg-red-50 border-b border-red-200 text-xs text-red-700 font-semibold">
                {actionError}
              </div>
            )}

            {actionSuccess && (
              <div className="p-3 bg-emerald-50 border-b border-emerald-200 text-xs text-emerald-800 font-semibold">
                {actionSuccess}
              </div>
            )}

            <div className="p-6 overflow-y-auto space-y-5 flex-1">
              {/* Metadata strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-neutral-50 p-3 rounded-lg border border-neutral-200 text-xs">
                <div>
                  <span className="text-neutral-400 block">Enumerator / Source:</span>
                  <strong className="text-neutral-700">
                    {selectedSub.enumeratorName} ({selectedSub.externalSource === 'kobo' ? `Kobo #${selectedSub.externalSubmissionId || 'sync'}` : 'Native'})
                  </strong>
                </div>
                <div>
                  <span className="text-neutral-400 block">Submitted:</span>
                  <strong className="text-neutral-700">{new Date(selectedSub.submissionDate).toLocaleString()}</strong>
                </div>
                <div>
                  <span className="text-neutral-400 block">Current Status:</span>
                  <span className="font-bold capitalize text-primary">{selectedSub.status.replace('_', ' ')}</span>
                </div>
                <div>
                  <span className="text-neutral-400 block">GPS Coordinates:</span>
                  <strong className="text-neutral-700">
                    {selectedSub.gpsLocation ? `${selectedSub.gpsLocation.latitude.toFixed(3)}, ${selectedSub.gpsLocation.longitude.toFixed(3)}` : 'N/A'}
                  </strong>
                </div>
              </div>

              {(selectedSub.syncConflictStatus === 'upstream_modified' ||
                selectedSub.syncConflictStatus === 'upstream_deleted') && (
                <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-lg space-y-2 text-xs">
                  <div className="font-bold text-amber-900">
                    KoboToolbox Upstream Conflict Detected ({selectedSub.syncConflictStatus.replace('_', ' ')})
                  </div>
                  <p className="text-amber-800">
                    {selectedSub.syncConflictStatus === 'upstream_modified'
                      ? 'This submission was edited on KoboToolbox after its initial sync. Choose whether to adopt the upstream payload (places record back Under Review) or keep the existing local record.'
                      : 'This submission no longer appears on the remote KoboToolbox server. You may keep the local MEAL audit record and mark the conflict resolved.'}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {selectedSub.syncConflictStatus === 'upstream_modified' && (
                      <Button
                        size="sm"
                        onClick={() => handleResolveConflict(selectedSub, 'accept_upstream')}
                        disabled={isProcessing}
                      >
                        Accept Upstream Payload
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleResolveConflict(selectedSub, 'keep_local')}
                      disabled={isProcessing}
                    >
                      Keep Local Record &amp; Mark Resolved
                    </Button>
                  </div>
                </div>
              )}

              {/* Submitted Answers */}
              <div>
                <h4 className="text-sm font-bold text-neutral-800 mb-2">Submitted Field Observations</h4>
                <div className="space-y-2 border border-neutral-200 rounded-lg p-3 bg-neutral-50 text-xs">
                  {Object.entries(selectedSub.data).map(([key, value]) => {
                    const form = forms.find(f => f.id === selectedSub.formId);
                    const field = form?.fields.find(f => f.id === key);
                    const label = field?.label || key;

                    return (
                      <div key={key} className="p-2.5 bg-white rounded border border-neutral-200 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1">
                        <div>
                          <span className="font-semibold text-neutral-800">{label}</span>
                          {field?.mappedIndicatorId && (
                            <span className="ml-2 px-1.5 py-0.5 bg-blue-50 text-blue-700 rounded text-[10px] font-bold">
                              Linked to Indicator
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-neutral-700 bg-neutral-50 px-2 py-0.5 rounded border border-neutral-200">
                          {Array.isArray(value) ? value.join(', ') : String(value)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Reviewer Notes input */}
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">
                  MEAL Reviewer Notes / Justification:
                </label>
                <textarea 
                  rows={2}
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-xs focus:ring-2 focus:ring-primary"
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder="Record verification check results, ledger corroborations, or reasons for return..."
                />
              </div>
            </div>

            {/* Actions */}
            <div className="p-4 border-t border-neutral-200 bg-neutral-50 flex items-center justify-between">
              <Button 
                variant="secondary"
                size="sm"
                disabled={isProcessing}
                onClick={() => handleUpdateStatus(selectedSub, 'returned')}
              >
                Return to Enumerator
              </Button>

              <div className="flex items-center gap-2">
                <Button 
                  variant="secondary" 
                  size="sm"
                  disabled={isProcessing}
                  onClick={() => handleUpdateStatus(selectedSub, 'under_review')}
                >
                  Mark Under Review
                </Button>
                {(() => {
                  const currentUser = accessControl.getCurrentUser();
                  const isSelf = selectedSub.enumeratorId === currentUser.id && currentUser.id !== 'guest';
                  const check = accessControl.canApproveSubmission(selectedSub);
                  const canApprove = check.allowed && !isSelf;
                  const reason = isSelf ? 'Separation of duties violation: Submitter cannot approve own record.' : check.reason;

                  return (
                    <Button 
                      size="sm"
                      onClick={() => handleUpdateStatus(selectedSub, 'approved')}
                      disabled={!canApprove || isProcessing}
                      title={reason}
                    >
                      {isProcessing ? 'Processing...' : canApprove ? 'Approve & Commit to Indicators' : 'Approval Prohibited (Policy Guard)'}
                    </Button>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FormSubmissionsView;
