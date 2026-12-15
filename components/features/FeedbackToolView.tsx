import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AccountabilityComplaint, FeatureViewType, Project } from '../../types';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { ChatAlt2Icon, PlusIcon, ShieldCheckIcon } from '../../constants';

interface FeedbackToolViewProps {
  activeProject: Project | null;
  onNavigateView?: (view: FeatureViewType) => void;
}

const FEEDBACK_CHANNEL = 'Project Feedback Board';

export const FeedbackToolView: React.FC<FeedbackToolViewProps> = ({
  activeProject,
  onNavigateView
}) => {
  const [items, setItems] = useState<AccountabilityComplaint[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'addressed'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Composer state
  const [authorName, setAuthorName] = useState(() => accessControl.getCurrentUser().name || '');
  const [sourceType, setSourceType] = useState<'Community Consultation' | 'Partner Review' | 'Field Team Note' | 'Stakeholder Meeting'>('Community Consultation');
  const [commentText, setCommentText] = useState('');
  const [isPosting, setIsPosting] = useState(false);

  // Reply / Action state
  const [replyTarget, setReplyTarget] = useState<AccountabilityComplaint | null>(null);
  const [replyText, setReplyText] = useState('');
  const [isSavingReply, setIsSavingReply] = useState(false);

  const canPost = !accessControl.isReadOnly();
  const canRespond = !accessControl.isReadOnly() && accessControl.getCurrentRole() !== 'enumerator';

  const loadFeedback = useCallback(async () => {
    if (!activeProject?.id) {
      setItems([]);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const res = await mealApiClient.getSafeguardingComplaints(activeProject.id);
      if (!res.success) {
        setError(res.error || 'Failed to load project feedback.');
        return;
      }
      const feedbackRows = (res.data || []).filter(
        c =>
          !c.isSafeguardingSensitive &&
          (c.channel === FEEDBACK_CHANNEL || c.category === 'Feedback')
      );
      setItems(feedbackRows);
    } finally {
      setIsLoading(false);
    }
  }, [activeProject?.id]);

  useEffect(() => {
    loadFeedback();
  }, [loadFeedback]);

  const handlePostFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !commentText.trim()) return;
    setIsPosting(true);
    setError(null);
    setNotice(null);

    const cleanAuthor = authorName.trim() || accessControl.getCurrentUser().name || 'Project Collaborator';
    const refCode = `FBK-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`;

    const record: AccountabilityComplaint = {
      id: `fbk_${Date.now()}`,
      projectId: activeProject.id,
      referenceCode: refCode,
      category: 'Feedback',
      channel: FEEDBACK_CHANNEL,
      isAnonymous: false,
      complainantName: `${cleanAuthor} (${sourceType})`,
      description: commentText.trim(),
      isSafeguardingSensitive: false,
      status: 'received',
      assignedTo: cleanAuthor,
      dateReceived: new Date().toISOString().split('T')[0]
    };

    try {
      const res = await mealApiClient.saveSafeguardingComplaint(record);
      if (!res.success) {
        setError(res.error || 'Failed to post feedback to Supabase.');
        return;
      }
      const cu = accessControl.getCurrentUser();
      await mealApiClient.logAudit({
        organisationId: activeProject.organisationId,
        projectId: activeProject.id,
        actorName: cu.name,
        actorRole: cu.role,
        action: 'CREATE',
        entityType: 'project_feedback',
        entityId: record.id,
        details: `Posted project feedback (${refCode})`
      });
      setCommentText('');
      setNotice(`Posted feedback entry ${refCode}.`);
      await loadFeedback();
    } finally {
      setIsPosting(false);
    }
  };

  const handleSaveResponse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !replyTarget || !replyText.trim()) return;
    setIsSavingReply(true);
    setError(null);

    const updated: AccountabilityComplaint = {
      ...replyTarget,
      status: 'resolved',
      resolutionSummary: replyText.trim(),
      resolvedAt: new Date().toISOString()
    };

    try {
      const res = await mealApiClient.saveSafeguardingComplaint(updated);
      if (!res.success) {
        setError(res.error || 'Failed to save feedback response.');
        return;
      }
      setReplyTarget(null);
      setReplyText('');
      setNotice(`Marked ${updated.referenceCode} as addressed.`);
      await loadFeedback();
    } finally {
      setIsSavingReply(false);
    }
  };

  const filteredItems = useMemo(() => {
    return items.filter(item => {
      const isAddressed = item.status === 'resolved' || item.status === 'closed';
      if (statusFilter === 'open' && isAddressed) return false;
      if (statusFilter === 'addressed' && !isAddressed) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.description.toLowerCase().includes(q) ||
          (item.complainantName || '').toLowerCase().includes(q) ||
          item.referenceCode.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, statusFilter, searchQuery]);

  if (!activeProject) {
    return (
      <div className="p-8 text-center bg-white rounded-lg border border-neutral-200">
        <p className="text-neutral-600">Select an active project to view and post stakeholder feedback.</p>
      </div>
    );
  }

  const openCount = items.filter(i => i.status !== 'resolved' && i.status !== 'closed').length;
  const addressedCount = items.length - openCount;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white p-5 rounded-lg border border-neutral-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="p-2 bg-sky-50 text-sky-700 rounded-md">
            <ChatAlt2Icon className="w-6 h-6" />
          </span>
          <div>
            <h2 className="text-xl font-bold text-neutral-800">
              Stakeholder &amp; Community Feedback Board
            </h2>
            <p className="text-xs text-neutral-500">
              Capture field listening notes, partner suggestions, and non-sensitive programme feedback for{' '}
              <strong>{activeProject.name}</strong>.
            </p>
          </div>
        </div>

        {onNavigateView && (
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<ShieldCheckIcon className="w-4 h-4 text-rose-600" />}
            onClick={() => onNavigateView('accountability_safeguarding')}
          >
            Open Confidential Safeguarding / FCM
          </Button>
        )}
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg text-xs flex justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Post New Feedback */}
        <Card className="p-5 bg-white border border-neutral-200 h-fit space-y-4">
          <div>
            <h3 className="text-sm font-bold text-neutral-900">Post Feedback or Comment</h3>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              For confidential complaints or safeguarding issues, use the Accountability / FCM channel instead.
            </p>
          </div>

          <form onSubmit={handlePostFeedback} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold text-neutral-700 mb-1">Contributor / Team Member</label>
              <input
                type="text"
                value={authorName}
                onChange={e => setAuthorName(e.target.value)}
                disabled={!canPost}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
                placeholder="Your name or partner organisation"
              />
            </div>

            <div>
              <label className="block font-semibold text-neutral-700 mb-1">Feedback Context</label>
              <select
                value={sourceType}
                onChange={e => setSourceType(e.target.value as any)}
                disabled={!canPost}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs bg-white"
              >
                <option value="Community Consultation">Community Consultation</option>
                <option value="Partner Review">Partner Review</option>
                <option value="Field Team Note">Field Team Note</option>
                <option value="Stakeholder Meeting">Stakeholder Meeting</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-neutral-700 mb-1">Observation / Comment *</label>
              <textarea
                rows={4}
                required
                disabled={!canPost}
                value={commentText}
                onChange={e => setCommentText(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
                placeholder="Document community feedback, delivery suggestions, or team review notes..."
              />
            </div>

            <Button
              type="submit"
              size="sm"
              className="w-full"
              disabled={!canPost || isPosting || !commentText.trim()}
              leftIcon={<PlusIcon className="w-4 h-4" />}
            >
              {isPosting ? 'Posting...' : 'Post to Feedback Board'}
            </Button>
          </form>
        </Card>

        {/* Feedback Stream */}
        <div className="lg:col-span-2 space-y-4">
          <div className="bg-white p-3.5 rounded-lg border border-neutral-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`px-3 py-1.5 rounded font-semibold cursor-pointer ${
                  statusFilter === 'all' ? 'bg-slate-900 text-white' : 'bg-neutral-100 text-neutral-700'
                }`}
              >
                All ({items.length})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('open')}
                className={`px-3 py-1.5 rounded font-semibold cursor-pointer ${
                  statusFilter === 'open' ? 'bg-amber-600 text-white' : 'bg-neutral-100 text-neutral-700'
                }`}
              >
                Open ({openCount})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('addressed')}
                className={`px-3 py-1.5 rounded font-semibold cursor-pointer ${
                  statusFilter === 'addressed' ? 'bg-emerald-600 text-white' : 'bg-neutral-100 text-neutral-700'
                }`}
              >
                Addressed ({addressedCount})
              </button>
            </div>

            <input
              type="search"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search feedback..."
              className="px-3 py-1.5 border border-neutral-300 rounded text-xs w-full sm:w-56"
            />
          </div>

          {isLoading ? (
            <div className="p-10 text-center bg-white rounded-lg border border-neutral-200 text-xs text-neutral-500">
              Loading project feedback from Supabase...
            </div>
          ) : filteredItems.length === 0 ? (
            <Card className="p-10 text-center text-xs text-neutral-500">
              No stakeholder feedback entries match your filter yet.
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredItems.map(item => {
                const isAddressed = item.status === 'resolved' || item.status === 'closed';
                return (
                  <Card key={item.id} className="p-4 bg-white border border-neutral-200 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] font-bold text-primary">
                          {item.referenceCode}
                        </span>
                        <span className="font-semibold text-neutral-800">
                          {item.complainantName || item.assignedTo || 'Contributor'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-neutral-400 font-mono">{item.dateReceived}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            isAddressed
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {isAddressed ? 'Addressed' : 'Open'}
                        </span>
                      </div>
                    </div>

                    <p className="text-xs text-neutral-800 leading-relaxed whitespace-pre-wrap">
                      {item.description}
                    </p>

                    {item.resolutionSummary ? (
                      <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-950">
                        <span className="font-bold">Team Response: </span>
                        {item.resolutionSummary}
                      </div>
                    ) : (
                      canRespond && (
                        <div className="flex justify-end pt-1">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setReplyTarget(item);
                              setReplyText('');
                            }}
                          >
                            Log Response &amp; Mark Addressed
                          </Button>
                        </div>
                      )
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {replyTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveResponse}
            className="bg-white rounded-xl shadow-2xl max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-neutral-800">
              Respond to {replyTarget.referenceCode}
            </h3>
            <p className="text-xs text-neutral-600 bg-neutral-50 p-3 rounded border border-neutral-200">
              {replyTarget.description}
            </p>
            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">
                Action Taken / Response *
              </label>
              <textarea
                rows={3}
                required
                value={replyText}
                onChange={e => setReplyText(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
                placeholder="Summarize how the feedback was addressed or communicated back..."
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t">
              <Button type="button" size="sm" variant="secondary" onClick={() => setReplyTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isSavingReply}>
                {isSavingReply ? 'Saving...' : 'Save Response'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default FeedbackToolView;
