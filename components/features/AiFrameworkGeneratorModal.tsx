import React, { useState } from 'react';
import { Project } from '../../types';
import { aiClient, GeneratedFrameworkDraft } from '../../services/aiClient';
import Button from '../ui/Button';
import { SparklesIcon } from '../../constants';

export type AiFrameworkApplyMode = 'merge' | 'replace';

interface AiFrameworkGeneratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: Project;
  focusMode: 'toc' | 'logframe';
  onApplyDraft: (draft: GeneratedFrameworkDraft, mode: AiFrameworkApplyMode) => Promise<void> | void;
}

export const AiFrameworkGeneratorModal: React.FC<AiFrameworkGeneratorModalProps> = ({
  isOpen,
  onClose,
  project,
  focusMode,
  onApplyDraft
}) => {
  const [problemStatement, setProblemStatement] = useState(project.description || '');
  const [targetGroup, setTargetGroup] = useState('');
  const [geography, setGeography] = useState(project.location || '');
  const [sector, setSector] = useState(project.sector || '');
  const [timeframe, setTimeframe] = useState(
    project.startDate && project.endDate ? `${project.startDate} to ${project.endDate}` : ''
  );

  const [isGenerating, setIsGenerating] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<GeneratedFrameworkDraft | null>(null);

  if (!isOpen) return null;

  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;

  const handleGenerate = async () => {
    setError(null);
    if (isOffline) {
      setError('AI drafting requires an internet connection. You can still edit everything manually offline.');
      return;
    }
    if (problemStatement.trim().length < 10) {
      setError('Please describe the problem you are addressing (at least 10 characters).');
      return;
    }

    setIsGenerating(true);
    try {
      const res = await aiClient.generateFramework({
        project: {
          id: project.id,
          organisationId: project.organisationId,
          name: project.name,
          description: project.description,
          sector: sector.trim() || project.sector,
          location: geography.trim() || project.location
        },
        problemStatement: problemStatement.trim(),
        targetGroup: targetGroup.trim() || undefined,
        geography: geography.trim() || undefined,
        sector: sector.trim() || undefined,
        timeframe: timeframe.trim() || undefined
      });

      if (!res.success || !res.data) {
        setError(res.error || 'Could not generate framework draft.');
        return;
      }
      setDraft(res.data);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleApply = async (mode: AiFrameworkApplyMode) => {
    if (!draft) return;
    setIsApplying(true);
    setError(null);
    try {
      await onApplyDraft(draft, mode);
      setDraft(null);
      onClose();
    } catch (e: any) {
      setError(e?.message || 'Failed to apply generated draft.');
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between bg-indigo-50/70">
          <div className="flex items-center gap-2.5">
            <span className="p-1.5 rounded-lg bg-indigo-600 text-white">
              <SparklesIcon className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-neutral-900">
                Optional AI {focusMode === 'toc' ? 'Theory of Change' : 'Logical Framework'} Draft Generator
              </h3>
              <p className="text-[11px] text-neutral-600">
                Review before applying — never overwrites your manual edits unless you click Apply.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-neutral-500 hover:text-neutral-800 text-lg font-bold px-2 cursor-pointer"
          >
            &times;
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-4 text-xs">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg">
              {error}
            </div>
          )}

          {!draft ? (
            <div className="space-y-3">
              <div>
                <label className="block font-semibold text-neutral-700 mb-1">
                  Problem Statement &amp; Desired Change *
                </label>
                <textarea
                  rows={4}
                  value={problemStatement}
                  onChange={e => setProblemStatement(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
                  placeholder="Describe the core challenge this project addresses and the change you aim to achieve..."
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Target Group</label>
                  <input
                    type="text"
                    value={targetGroup}
                    onChange={e => setTargetGroup(e.target.value)}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                    placeholder="Optional"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Sector / Domain</label>
                  <input
                    type="text"
                    value={sector}
                    onChange={e => setSector(e.target.value)}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                    placeholder="e.g., WASH, Education, Agriculture"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Location / Geography</label>
                  <input
                    type="text"
                    value={geography}
                    onChange={e => setGeography(e.target.value)}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                    placeholder="Optional"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Project Timeframe</label>
                  <input
                    type="text"
                    value={timeframe}
                    onChange={e => setTimeframe(e.target.value)}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                    placeholder="e.g., 2026–2028"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded text-emerald-800 font-medium">
                Draft generated from your prompt. Review below before applying to your editor.
              </div>
              {focusMode === 'toc' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(['impact', 'outcomes', 'outputs', 'activities', 'inputs', 'assumptions'] as const).map(key => (
                    <div key={key} className="p-3 bg-neutral-50 border border-neutral-200 rounded-lg">
                      <div className="font-bold uppercase tracking-wider text-[10px] text-primary mb-1">{key}</div>
                      <p className="whitespace-pre-line text-neutral-800">{draft.toc[key]}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-2">
                  {[
                    ['Goal / Impact', draft.logframe.goal, draft.logframe.goalIndicators],
                    ['Outcomes', draft.logframe.outcomes, draft.logframe.outcomeIndicators],
                    ['Outputs', draft.logframe.outputs, draft.logframe.outputIndicators],
                    ['Activities', draft.logframe.activities, draft.logframe.activityIndicators]
                  ].map(([label, desc, inds]) => (
                    <div key={label} className="p-3 bg-neutral-50 border border-neutral-200 rounded-lg">
                      <div className="font-bold uppercase tracking-wider text-[10px] text-primary mb-1">{label}</div>
                      <p className="text-neutral-800 whitespace-pre-line">{desc}</p>
                      <div className="mt-1.5 text-[11px] text-neutral-600 whitespace-pre-line">
                        <strong>Draft Indicators:</strong> {inds}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-neutral-200 bg-neutral-50 flex items-center justify-between">
          <div>
            {draft && (
              <Button size="sm" variant="secondary" onClick={() => setDraft(null)} disabled={isApplying}>
                Edit Prompt
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={onClose} disabled={isGenerating || isApplying}>
              Cancel
            </Button>
            {!draft ? (
              <Button size="sm" onClick={handleGenerate} disabled={isGenerating || isOffline}>
                {isGenerating ? 'Drafting...' : 'Generate Draft'}
              </Button>
            ) : (
              <>
                <Button size="sm" variant="secondary" onClick={() => handleApply('merge')} disabled={isApplying}>
                  {isApplying ? 'Applying...' : 'Add to Current Workspace'}
                </Button>
                <Button size="sm" onClick={() => handleApply('replace')} disabled={isApplying}>
                  {isApplying ? 'Applying...' : 'Replace Current Draft'}
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
