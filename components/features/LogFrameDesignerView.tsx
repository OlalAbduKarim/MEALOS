import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Indicator,
  IndicatorDataType,
  LogFrameFramework,
  LogframeItem,
  Project
} from '../../types';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import Button from '../ui/Button';
import DocumentVersionHistoryDrawer from '../ui/DocumentVersionHistoryDrawer';
import { AiFrameworkApplyMode, AiFrameworkGeneratorModal } from './AiFrameworkGeneratorModal';
import { GeneratedFrameworkDraft } from '../../services/aiClient';
import { DeleteIcon, EditIcon, FrameworkIcon, PlusIcon, SparklesIcon } from '../../constants';
import { DEFAULT_STATUS_THRESHOLDS } from '../../constants';

interface LogFrameDesignerViewProps {
  activeProject: Project | null;
  frameworkData: LogFrameFramework | null;
  projectIndicators?: Indicator[];
  onSaveFramework: (data: LogFrameFramework) => Promise<void>;
  onSaveIndicator?: (indicator: Indicator) => Promise<Indicator | void>;
  onAddIndicatorForItem?: (logframeItem: LogframeItem) => void;
  isLoading: boolean;
}

const LEVEL_TYPES = [
  { value: 'goal', label: 'Goal / Impact', badgeBg: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  { value: 'outcome', label: 'Outcome', badgeBg: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  { value: 'output', label: 'Output', badgeBg: 'bg-sky-50 text-sky-800 border-sky-200' },
  { value: 'activity', label: 'Activity', badgeBg: 'bg-amber-50 text-amber-800 border-amber-200' },
  { value: 'custom', label: 'Custom Level', badgeBg: 'bg-slate-100 text-slate-800 border-slate-300' }
];

const NEXT_CHILD_LEVEL: Record<string, string> = {
  goal: 'outcome',
  outcome: 'output',
  output: 'activity',
  activity: 'activity',
  custom: 'outcome'
};

const LogFrameDesignerView: React.FC<LogFrameDesignerViewProps> = ({
  activeProject,
  frameworkData,
  projectIndicators = [],
  onSaveFramework,
  onSaveIndicator,
  isLoading: appIsLoading
}) => {
  const [items, setItems] = useState<LogframeItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Add/Edit Node Modal / Inline Editor State
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [draftParentId, setDraftParentId] = useState<string | null>(null);
  const [draftLevelType, setDraftLevelType] = useState<string>('goal');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftAssumptions, setDraftAssumptions] = useState('');
  const [isComposerOpen, setIsComposerOpen] = useState(false);
  const [savingItem, setSavingItem] = useState(false);

  // Quick attach indicator state
  const [attachingToItemId, setAttachingToItemId] = useState<string | null>(null);
  const [selectedExistingIndicatorId, setSelectedExistingIndicatorId] = useState<string>('');
  const [quickIndName, setQuickIndName] = useState('');
  const [quickIndUnit, setQuickIndUnit] = useState('%');
  const [quickIndTarget, setQuickIndTarget] = useState('80');
  const [quickIndBaseline, setQuickIndBaseline] = useState('0');
  const [quickIndDirection, setQuickIndDirection] = useState<'increase' | 'decrease' | 'maintain'>('increase');

  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);

  const canEdit = accessControl.canMutateIndicator();

  const loadItems = useCallback(async () => {
    if (!activeProject) return;
    setLoadingItems(true);
    setErrorMsg(null);
    const res = await mealApiClient.getLogframeItems(activeProject.id);
    if (!res.success) {
      setErrorMsg(res.error || 'Could not load logframe hierarchy.');
      setItems([]);
    } else {
      setItems(res.data || []);
    }
    setLoadingItems(false);
  }, [activeProject]);

  useEffect(() => {
    loadItems();
  }, [loadItems]);

  const openAddComposer = (parentId: string | null, suggestedLevel: string) => {
    setEditingItemId(null);
    setDraftParentId(parentId);
    setDraftLevelType(suggestedLevel);
    setDraftTitle('');
    setDraftDescription('');
    setDraftAssumptions('');
    setIsComposerOpen(true);
  };

  const openEditComposer = (item: LogframeItem) => {
    setEditingItemId(item.id);
    setDraftParentId(item.parentId);
    setDraftLevelType(item.levelType);
    setDraftTitle(item.title);
    setDraftDescription(item.description || '');
    setDraftAssumptions(item.assumptions || '');
    setIsComposerOpen(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !draftTitle.trim() || savingItem) return;
    setSavingItem(true);
    setErrorMsg(null);
    setNoticeMsg(null);

    const siblings = items.filter((i) => i.parentId === draftParentId);
    const existing = editingItemId ? items.find((i) => i.id === editingItemId) : null;

    const res = await mealApiClient.saveLogframeItem({
      id: editingItemId || undefined,
      projectId: activeProject.id,
      parentId: draftParentId,
      levelType: draftLevelType,
      title: draftTitle.trim(),
      description: draftDescription.trim(),
      assumptions: draftAssumptions.trim(),
      sortOrder: existing ? existing.sortOrder : siblings.length
    });

    setSavingItem(false);
    if (!res.success || !res.data) {
      setErrorMsg(res.error || 'Failed to save logframe item.');
      return;
    }

    setItems((prev) => {
      const idx = prev.findIndex((x) => x.id === res.data!.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = res.data!;
        return next;
      }
      return [...prev, res.data!];
    });
    setIsComposerOpen(false);
    setNoticeMsg(editingItemId ? 'Logframe node updated.' : 'Logframe node added.');
  };

  const handleDeleteItem = async (item: LogframeItem) => {
    setErrorMsg(null);
    setNoticeMsg(null);
    const res = await mealApiClient.deleteLogframeItem(item.id);
    if (!res.success) {
      setErrorMsg(res.error || 'Failed to delete logframe node.');
      return;
    }
    // Remove item and any descendants locally
    const toRemove = new Set<string>([item.id]);
    let added = true;
    while (added) {
      added = false;
      for (const candidate of items) {
        if (candidate.parentId && toRemove.has(candidate.parentId) && !toRemove.has(candidate.id)) {
          toRemove.add(candidate.id);
          added = true;
        }
      }
    }
    setItems((prev) => prev.filter((x) => !toRemove.has(x.id)));
    setNoticeMsg('Logframe node removed.');
  };

  const handleMoveItem = async (item: LogframeItem, direction: 'up' | 'down') => {
    const siblings = items
      .filter((i) => i.parentId === item.parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const currentIndex = siblings.findIndex((s) => s.id === item.id);
    const swapIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (swapIndex < 0 || swapIndex >= siblings.length) return;

    const targetSibling = siblings[swapIndex];
    const updatedCurrent = { ...item, sortOrder: swapIndex };
    const updatedTarget = { ...targetSibling, sortOrder: currentIndex };

    setErrorMsg(null);
    setItems((prev) =>
      prev.map((x) =>
        x.id === updatedCurrent.id ? updatedCurrent : x.id === updatedTarget.id ? updatedTarget : x
      )
    );

    const [resA, resB] = await Promise.all([
      mealApiClient.saveLogframeItem(updatedCurrent),
      mealApiClient.saveLogframeItem(updatedTarget)
    ]);
    if (!resA.success || !resB.success) {
      setErrorMsg(resA.error || resB.error || 'Failed to persist logframe node order.');
      await loadItems();
    }
  };

  const handleAttachExistingIndicator = async (logframeItemId: string) => {
    if (!selectedExistingIndicatorId) return;
    const ind = projectIndicators.find((i) => i.id === selectedExistingIndicatorId);
    if (!ind) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    const updated: Indicator = { ...ind, logframeItemId };
    try {
      let savedInd: Indicator | undefined;
      if (onSaveIndicator) {
        const res = await onSaveIndicator(updated);
        if (res) savedInd = res;
      } else {
        const res = await mealApiClient.saveIndicator(updated);
        if (!res.success) {
          setErrorMsg(res.error || 'Failed to link indicator to logframe node.');
          return;
        }
        savedInd = res.data;
      }

      if (savedInd && savedInd.logframeItemId !== logframeItemId) {
        setErrorMsg(
          'Indicator updated, but logframe link was not saved because indicators.logframe_item_id is missing in Supabase. Run supabase_migrations_v3_flexible_meal.sql.'
        );
        return;
      }

      setSelectedExistingIndicatorId('');
      setAttachingToItemId(null);
      setNoticeMsg(`Linked indicator "${ind.name}" to logframe node.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to link indicator to logframe node.');
    }
  };

  const handleQuickCreateIndicator = async (logframeItem: LogframeItem) => {
    if (!activeProject || !quickIndName.trim()) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    const newInd: Indicator = {
      id: `ind_${Date.now()}`,
      projectId: activeProject.id,
      logframeItemId: logframeItem.id,
      name: quickIndName.trim(),
      description: '',
      unitOfMeasure: quickIndUnit.trim() || '%',
      unit: quickIndUnit.trim() || '%',
      dataType: quickIndUnit.trim() === '%' ? IndicatorDataType.Percentage : IndicatorDataType.Numeric,
      targetValue: Number(quickIndTarget) || 0,
      baselineValue: Number(quickIndBaseline) || 0,
      directionality:
        quickIndDirection === 'decrease'
          ? 'lower_is_better'
          : quickIndDirection === 'maintain'
          ? 'target_range'
          : 'higher_is_better',
      direction: quickIndDirection,
      calculationMode: 'manual_aggregate',
      statusThresholds: { ...DEFAULT_STATUS_THRESHOLDS }
    };
    try {
      let savedInd: Indicator | undefined;
      if (onSaveIndicator) {
        const res = await onSaveIndicator(newInd);
        if (res) savedInd = res;
      } else {
        const res = await mealApiClient.saveIndicator(newInd);
        if (!res.success) {
          setErrorMsg(res.error || 'Failed to create indicator.');
          return;
        }
        savedInd = res.data;
      }

      setQuickIndName('');
      setAttachingToItemId(null);
      if (savedInd && savedInd.logframeItemId !== logframeItem.id) {
        setErrorMsg(
          `Created indicator "${newInd.name}", but the logframe node link did not persist because indicators.logframe_item_id is missing in Supabase. Run supabase_migrations_v3_flexible_meal.sql.`
        );
        return;
      }
      setNoticeMsg(`Created and linked indicator "${newInd.name}".`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to create indicator.');
    }
  };

  const handleImportLegacyLogframe = async () => {
    if (!activeProject || !frameworkData) return;
    const parseLines = (text?: string) =>
      (text || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);

    const rowsToCreate: Array<{ level: string; title: string; assumptions: string; parentIdx?: number }> = [];
    parseLines(frameworkData.goal).forEach((t) =>
      rowsToCreate.push({ level: 'goal', title: t, assumptions: frameworkData.goalAssumptions || '' })
    );
    parseLines(frameworkData.outcomes).forEach((t) =>
      rowsToCreate.push({ level: 'outcome', title: t, assumptions: frameworkData.outcomeAssumptions || '' })
    );
    parseLines(frameworkData.outputs).forEach((t) =>
      rowsToCreate.push({ level: 'output', title: t, assumptions: frameworkData.outputAssumptions || '' })
    );
    parseLines(frameworkData.activities).forEach((t) =>
      rowsToCreate.push({ level: 'activity', title: t, assumptions: frameworkData.activityAssumptions || '' })
    );

    if (rowsToCreate.length === 0) {
      setErrorMsg('No legacy logframe text found to import.');
      return;
    }

    setSavingItem(true);
    let lastGoalId: string | null = null;
    let lastOutcomeId: string | null = null;
    let lastOutputId: string | null = null;
    const created: LogframeItem[] = [];

    for (let i = 0; i < rowsToCreate.length; i++) {
      const entry = rowsToCreate[i];
      const parentId =
        entry.level === 'outcome'
          ? lastGoalId
          : entry.level === 'output'
          ? lastOutcomeId || lastGoalId
          : entry.level === 'activity'
          ? lastOutputId || lastOutcomeId || lastGoalId
          : null;

      const res = await mealApiClient.saveLogframeItem({
        projectId: activeProject.id,
        parentId,
        levelType: entry.level,
        title: entry.title,
        description: '',
        assumptions: entry.assumptions,
        sortOrder: i
      });
      if (res.success && res.data) {
        created.push(res.data);
        if (entry.level === 'goal') lastGoalId = res.data.id;
        if (entry.level === 'outcome') lastOutcomeId = res.data.id;
        if (entry.level === 'output') lastOutputId = res.data.id;
      }
    }
    setSavingItem(false);
    setItems((prev) => [...prev, ...created]);
    setNoticeMsg(`Imported ${created.length} flexible logframe items.`);
  };

  const handleApplyAiDraft = useCallback(async (draft: GeneratedFrameworkDraft, mode: AiFrameworkApplyMode = 'replace') => {
    if (!activeProject) return;
    const isMerge = mode === 'merge';
    const mergeText = (existing?: string, incoming?: string) => {
      const a = (existing || '').trim();
      const b = (incoming || '').trim();
      if (!isMerge) return b;
      if (!a) return b;
      if (!b) return a;
      return `${a}\n${b}`;
    };

    const lf = draft.logframe;
    const nextFramework: LogFrameFramework = {
      ...(frameworkData || { projectId: activeProject.id, lastUpdated: '' }),
      projectId: activeProject.id,
      goal: mergeText(frameworkData?.goal, lf.goal),
      goalIndicators: mergeText(frameworkData?.goalIndicators, lf.goalIndicators),
      goalMov: mergeText(frameworkData?.goalMov, lf.goalMov),
      goalAssumptions: mergeText(frameworkData?.goalAssumptions, lf.goalAssumptions),
      outcomes: mergeText(frameworkData?.outcomes, lf.outcomes),
      outcomeIndicators: mergeText(frameworkData?.outcomeIndicators, lf.outcomeIndicators),
      outcomeMov: mergeText(frameworkData?.outcomeMov, lf.outcomeMov),
      outcomeAssumptions: mergeText(frameworkData?.outcomeAssumptions, lf.outcomeAssumptions),
      outputs: mergeText(frameworkData?.outputs, lf.outputs),
      outputIndicators: mergeText(frameworkData?.outputIndicators, lf.outputIndicators),
      outputMov: mergeText(frameworkData?.outputMov, lf.outputMov),
      outputAssumptions: mergeText(frameworkData?.outputAssumptions, lf.outputAssumptions),
      activities: mergeText(frameworkData?.activities, lf.activities),
      activityIndicators: mergeText(frameworkData?.activityIndicators, lf.activityIndicators),
      activityMov: mergeText(frameworkData?.activityMov, lf.activityMov),
      activityAssumptions: mergeText(frameworkData?.activityAssumptions, lf.activityAssumptions),
      lastUpdated: new Date().toISOString()
    };

    await onSaveFramework(nextFramework);

    if (!isMerge && items.length > 0) {
      for (const oldItem of items) {
        await mealApiClient.deleteLogframeItem(oldItem.id).catch(() => {});
      }
    }

    const parseLines = (text?: string) =>
      (text || '')
        .split('\n')
        .map((l) => l.replace(/^[-*\d.)\s]+/, '').trim())
        .filter(Boolean);

    const rowsToCreate: Array<{ level: string; title: string; description: string; assumptions: string }> = [];
    parseLines(lf.goal).forEach((t) =>
      rowsToCreate.push({ level: 'goal', title: t, description: lf.goalMov || '', assumptions: lf.goalAssumptions || '' })
    );
    parseLines(lf.outcomes).forEach((t) =>
      rowsToCreate.push({ level: 'outcome', title: t, description: lf.outcomeMov || '', assumptions: lf.outcomeAssumptions || '' })
    );
    parseLines(lf.outputs).forEach((t) =>
      rowsToCreate.push({ level: 'output', title: t, description: lf.outputMov || '', assumptions: lf.outputAssumptions || '' })
    );
    parseLines(lf.activities).forEach((t) =>
      rowsToCreate.push({ level: 'activity', title: t, description: lf.activityMov || '', assumptions: lf.activityAssumptions || '' })
    );

    if (rowsToCreate.length > 0) {
      setSavingItem(true);
      let lastGoalId: string | null = null;
      let lastOutcomeId: string | null = null;
      let lastOutputId: string | null = null;
      const baseSort = isMerge ? items.length : 0;
      const created: LogframeItem[] = [];

      for (let i = 0; i < rowsToCreate.length; i++) {
        const entry = rowsToCreate[i];
        const parentId =
          entry.level === 'outcome'
            ? lastGoalId
            : entry.level === 'output'
            ? lastOutcomeId || lastGoalId
            : entry.level === 'activity'
            ? lastOutputId || lastOutcomeId || lastGoalId
            : null;

        const res = await mealApiClient.saveLogframeItem({
          projectId: activeProject.id,
          parentId,
          levelType: entry.level,
          title: entry.title,
          description: entry.description,
          assumptions: entry.assumptions,
          sortOrder: baseSort + i
        });
        if (res.success && res.data) {
          created.push(res.data);
          if (entry.level === 'goal') lastGoalId = res.data.id;
          if (entry.level === 'outcome') lastOutcomeId = res.data.id;
          if (entry.level === 'output') lastOutputId = res.data.id;
        }
      }
      setSavingItem(false);
      setItems((prev) => (isMerge ? [...prev, ...created] : created));
      setNoticeMsg(
        isMerge
          ? `Added ${created.length} AI-generated logframe node${created.length === 1 ? '' : 's'} to your workspace.`
          : `Replaced draft with ${created.length} editable logframe node${created.length === 1 ? '' : 's'}.`
      );
    } else {
      setNoticeMsg('AI draft saved to project logframe.');
    }
  }, [activeProject, frameworkData, items, onSaveFramework]);

  const childrenMap = useMemo(() => {
    const map = new Map<string, LogframeItem[]>();
    const sorted = [...items].sort((a, b) => a.sortOrder - b.sortOrder);
    for (const item of sorted) {
      const key = item.parentId || '__ROOT__';
      const list = map.get(key) || [];
      list.push(item);
      map.set(key, list);
    }
    return map;
  }, [items]);

  const unlinkedIndicators = useMemo(
    () => projectIndicators.filter((ind) => !ind.logframeItemId),
    [projectIndicators]
  );

  const renderNodeTree = (item: LogframeItem, depth: number, siblingsCount: number, index: number): React.ReactNode => {
    const levelMeta = LEVEL_TYPES.find((l) => l.value === item.levelType) || {
      value: item.levelType,
      label: item.levelType,
      badgeBg: 'bg-slate-100 text-slate-800 border-slate-300'
    };
    const children = childrenMap.get(item.id) || [];
    const linkedIndicators = projectIndicators.filter((ind) => ind.logframeItemId === item.id);
    const nextLevel = NEXT_CHILD_LEVEL[item.levelType] || 'activity';

    return (
      <div key={item.id} className="space-y-2">
        <div
          className="bg-white border border-slate-200 rounded-md p-3.5 hover:border-slate-300 transition-colors"
          style={{ marginLeft: `${Math.min(depth, 5) * 24}px` }}
        >
          <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
            <div className="space-y-1 flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded border ${levelMeta.badgeBg}`}>
                  {levelMeta.label}
                </span>
                <h4 className="text-sm font-semibold text-slate-900 break-words">{item.title}</h4>
              </div>
              {item.description && <p className="text-xs text-slate-600 leading-relaxed">{item.description}</p>}
              {item.assumptions && (
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 inline-block mt-1">
                  Assumption: {item.assumptions}
                </p>
              )}

              {/* Linked Indicators List */}
              {linkedIndicators.length > 0 && (
                <div className="mt-2.5 pt-2 border-t border-slate-100 space-y-1">
                  <div className="text-[11px] font-medium text-slate-500">Linked Indicators ({linkedIndicators.length})</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {linkedIndicators.map((ind) => (
                      <div
                        key={ind.id}
                        className="flex items-center justify-between gap-2 text-xs bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5"
                      >
                        <span className="font-medium text-slate-800 truncate">{ind.name}</span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-600 shrink-0">
                          Target: {ind.targetValue} {ind.unit || ind.unitOfMeasure}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {canEdit && (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={index === 0}
                  onClick={() => handleMoveItem(item, 'up')}
                  className="px-2 py-1 text-[11px] border border-slate-200 rounded text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  title="Move Up"
                >
                  Up
                </button>
                <button
                  type="button"
                  disabled={index === siblingsCount - 1}
                  onClick={() => handleMoveItem(item, 'down')}
                  className="px-2 py-1 text-[11px] border border-slate-200 rounded text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  title="Move Down"
                >
                  Down
                </button>
                <button
                  type="button"
                  onClick={() => openAddComposer(item.id, nextLevel)}
                  className="px-2 py-1 text-[11px] font-medium border border-slate-300 rounded text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  + Add {LEVEL_TYPES.find((l) => l.value === nextLevel)?.label.split(' ')[0] || 'Child'}
                </button>
                <button
                  type="button"
                  onClick={() => setAttachingToItemId(attachingToItemId === item.id ? null : item.id)}
                  className="px-2 py-1 text-[11px] font-medium border border-sky-200 bg-sky-50 text-sky-800 rounded hover:bg-sky-100 cursor-pointer whitespace-nowrap"
                >
                  + Indicator
                </button>
                <button
                  type="button"
                  onClick={() => openEditComposer(item)}
                  className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                  title="Edit Node"
                >
                  <EditIcon className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteItem(item)}
                  className="p-1 text-rose-500 hover:text-rose-700 cursor-pointer"
                  title="Delete Node"
                >
                  <DeleteIcon className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Inline Indicator Attachment Drawer */}
          {attachingToItemId === item.id && canEdit && (
            <div className="mt-3 pt-3 border-t border-slate-200 bg-slate-50 rounded p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">Attach Indicator to "{item.title}"</span>
                <button
                  type="button"
                  onClick={() => setAttachingToItemId(null)}
                  className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Close
                </button>
              </div>

              {unlinkedIndicators.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={selectedExistingIndicatorId}
                    onChange={(e) => setSelectedExistingIndicatorId(e.target.value)}
                    className="flex-1 min-w-[200px] border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                  >
                    <option value="">Link an existing unattached indicator...</option>
                    {unlinkedIndicators.map((ind) => (
                      <option key={ind.id} value={ind.id}>
                        {ind.name} ({ind.targetValue} {ind.unit || ind.unitOfMeasure})
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!selectedExistingIndicatorId}
                    onClick={() => handleAttachExistingIndicator(item.id)}
                  >
                    Link Existing
                  </Button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-6 gap-2 items-end">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Or Create New Indicator</label>
                  <input
                    type="text"
                    value={quickIndName}
                    onChange={(e) => setQuickIndName(e.target.value)}
                    placeholder="Indicator name..."
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Unit</label>
                  <input
                    type="text"
                    value={quickIndUnit}
                    onChange={(e) => setQuickIndUnit(e.target.value)}
                    placeholder="%"
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Baseline</label>
                  <input
                    type="number"
                    value={quickIndBaseline}
                    onChange={(e) => setQuickIndBaseline(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Target</label>
                  <input
                    type="number"
                    value={quickIndTarget}
                    onChange={(e) => setQuickIndTarget(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!quickIndName.trim()}
                    onClick={() => handleQuickCreateIndicator(item)}
                    className="w-full whitespace-nowrap"
                  >
                    Create & Link
                  </Button>
                </div>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-600">
                <span>Direction:</span>
                {(['increase', 'decrease', 'maintain'] as const).map((dir) => (
                  <label key={dir} className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="radio"
                      name={`dir_${item.id}`}
                      checked={quickIndDirection === dir}
                      onChange={() => setQuickIndDirection(dir)}
                    />
                    <span className="capitalize">{dir}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        {children.map((child, idx) => renderNodeTree(child, depth + 1, children.length, idx))}
      </div>
    );
  };

  if (!activeProject) {
    return (
      <div className="p-8 bg-white border border-slate-200 rounded-lg text-center m-6">
        <p className="text-sm text-slate-600">Select an active project to design its flexible Logframe.</p>
      </div>
    );
  }

  const rootItems = childrenMap.get('__ROOT__') || [];
  const hasLegacyContent = Boolean(
    frameworkData && (frameworkData.goal || frameworkData.outcomes || frameworkData.outputs || frameworkData.activities)
  );

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FrameworkIcon className="w-5 h-5 text-slate-700" />
            <h2 className="text-lg font-semibold text-slate-900">Flexible Logical Framework</h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Build unlimited Goals, Outcomes, Outputs, and Activities at any hierarchy depth and attach indicators directly.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasLegacyContent && items.length === 0 && canEdit && (
            <Button variant="secondary" size="sm" onClick={handleImportLegacyLogframe} disabled={savingItem}>
              Import Existing Matrix
            </Button>
          )}
          {canEdit && (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<SparklesIcon className="w-3.5 h-3.5 text-indigo-600" />}
              onClick={() => setIsAiModalOpen(true)}
              disabled={typeof navigator !== 'undefined' && !navigator.onLine}
              title={
                typeof navigator !== 'undefined' && !navigator.onLine
                  ? 'Connect to internet to use AI Generator — manual editing works offline'
                  : 'Optional: generate a Logical Framework from your project description'
              }
              className="whitespace-nowrap shrink-0"
            >
              Generate from Project Description
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => setIsHistoryOpen(true)}>
            History
          </Button>
          {canEdit && (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<PlusIcon className="w-4 h-4" />}
              onClick={() => openAddComposer(null, 'goal')}
              className="whitespace-nowrap shrink-0"
            >
              Add Top-Level Item
            </Button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-md px-4 py-2.5 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-md px-4 py-2.5 text-xs text-emerald-800">
          {noticeMsg}
        </div>
      )}

      {/* Composer Card */}
      {isComposerOpen && canEdit && (
        <form onSubmit={handleSaveItem} className="bg-white border border-slate-300 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h3 className="text-sm font-semibold text-slate-900">
              {editingItemId ? 'Edit Logframe Node' : draftParentId ? 'Add Child Logframe Node' : 'Add Top-Level Logframe Node'}
            </h3>
            <button
              type="button"
              onClick={() => setIsComposerOpen(false)}
              className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Level Type</label>
              <select
                value={draftLevelType}
                onChange={(e) => setDraftLevelType(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
              >
                {LEVEL_TYPES.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">Title / Statement *</label>
              <input
                type="text"
                required
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="e.g., Outcome 1.2: Adolescents report improved coping resilience"
                className="w-full border border-slate-300 rounded px-3 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Description / Means of Verification</label>
              <textarea
                rows={2}
                value={draftDescription}
                onChange={(e) => setDraftDescription(e.target.value)}
                placeholder="Verification method, scope, or notes..."
                className="w-full border border-slate-300 rounded px-3 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Assumptions & Risks</label>
              <textarea
                rows={2}
                value={draftAssumptions}
                onChange={(e) => setDraftAssumptions(e.target.value)}
                placeholder="Key external conditions required for success..."
                className="w-full border border-slate-300 rounded px-3 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setIsComposerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={savingItem}>
              {savingItem ? 'Saving...' : editingItemId ? 'Update Node' : 'Save Node'}
            </Button>
          </div>
        </form>
      )}

      {/* Hierarchy View */}
      {loadingItems || (appIsLoading && items.length === 0) ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
          <div className="h-10 bg-slate-100 rounded animate-pulse" />
          <div className="h-10 bg-slate-100 rounded animate-pulse" />
          <div className="h-10 bg-slate-100 rounded animate-pulse" />
        </div>
      ) : rootItems.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-800">No logframe nodes created yet</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Add as many Goals, Outcomes, Outputs, and Activities as your program requires without fixed slot limits.
          </p>
          {canEdit && (
            <div className="pt-1 flex justify-center gap-2">
              <Button size="sm" variant="primary" onClick={() => openAddComposer(null, 'goal')}>
                Add First Goal
              </Button>
              <Button size="sm" variant="secondary" onClick={() => openAddComposer(null, 'outcome')}>
                Add First Outcome
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {rootItems.map((root, idx) => renderNodeTree(root, 0, rootItems.length, idx))}
        </div>
      )}

      <DocumentVersionHistoryDrawer
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        entityType="logical_framework"
        entityId={frameworkData?.id || `lf_${activeProject.id}`}
        entityTitle={`${activeProject.name} — Logical Framework`}
        currentLiveSnapshot={frameworkData}
        canRestore={canEdit}
        onRestoreSnapshot={async (snap) => {
          await onSaveFramework({ ...snap, projectId: activeProject.id } as LogFrameFramework);
          return true;
        }}
      />

      {canEdit && (
        <AiFrameworkGeneratorModal
          isOpen={isAiModalOpen}
          onClose={() => setIsAiModalOpen(false)}
          project={activeProject}
          focusMode="logframe"
          onApplyDraft={handleApplyAiDraft}
        />
      )}
    </div>
  );
};

export default LogFrameDesignerView;
