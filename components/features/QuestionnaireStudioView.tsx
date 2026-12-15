import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  GridRowDefinition,
  OptionRouteAction,
  OptionRouteRule,
  Project,
  Questionnaire,
  QuestionnaireQuestion,
  QuestionnaireQuestionType,
  QuestionnaireSection,
  QuestionnaireStatus,
  SkipLogicCondition,
  SkipLogicGroup,
  SkipLogicOperator,
  StudioFormSubmission,
  FeatureViewType
} from '../../types';
import {
  DEFAULT_QUESTIONNAIRE_SETTINGS,
  fieldStudioService
} from '../../services/fieldStudioService';
import { fieldOfflineSync } from '../../services/fieldOfflineDb';
import {
  applySmartValidationDefaults,
  getQuestionDirectory,
  sanitizeQuestionKey
} from '../../utils/questionnaireEngine';
import { accessControl } from '../../services/authService';
import { useUnsavedChanges } from '../../hooks/useUnsavedChanges';
import Button from '../ui/Button';
import { FieldCollectorView } from './FieldCollectorView';
import { CollectionDashboardTab } from './CollectionDashboardTab';

interface QuestionnaireStudioViewProps {
  activeProject: Project | null;
  initialSubTab?: 'design' | 'collect' | 'dashboard';
  initialSelectedQuestionnaireId?: string | null;
  onInitialQuestionnaireConsumed?: () => void;
  onNavigateView?: (view: FeatureViewType) => void;
}

type StudioSubTab = 'design' | 'collect' | 'dashboard';

const QUESTION_TYPE_CATALOG: Array<{
  type: QuestionnaireQuestionType;
  label: string;
  group: 'Text & Identity' | 'Numeric & Temporal' | 'Choices & Scales' | 'Media & Spatial';
}> = [
  { type: 'short_text', label: 'Short Text', group: 'Text & Identity' },
  { type: 'long_text', label: 'Long Text', group: 'Text & Identity' },
  { type: 'email', label: 'Email', group: 'Text & Identity' },
  { type: 'phone', label: 'Phone', group: 'Text & Identity' },
  { type: 'number', label: 'Whole Number', group: 'Numeric & Temporal' },
  { type: 'decimal', label: 'Decimal', group: 'Numeric & Temporal' },
  { type: 'age', label: 'Age (0–120)', group: 'Numeric & Temporal' },
  { type: 'year', label: 'Year (YYYY)', group: 'Numeric & Temporal' },
  { type: 'date', label: 'Date', group: 'Numeric & Temporal' },
  { type: 'single_choice', label: 'Single Choice', group: 'Choices & Scales' },
  { type: 'multiple_choice', label: 'Multiple Choice', group: 'Choices & Scales' },
  { type: 'multiple_choice_grid', label: 'Multiple Choice Grid', group: 'Choices & Scales' },
  { type: 'rating', label: 'Rating / Likert', group: 'Choices & Scales' },
  { type: 'gps', label: 'GPS Location', group: 'Media & Spatial' },
  { type: 'image', label: 'Image / Photo', group: 'Media & Spatial' },
  { type: 'audio', label: 'Audio Recording', group: 'Media & Spatial' }
];

const GRID_COLUMN_PRESETS: Array<{ label: string; columns: string[] }> = [
  {
    label: '5-Point Likert',
    columns: ['Strongly Disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly Agree']
  },
  {
    label: 'Yes / No / N/A',
    columns: ['Yes', 'No', 'N/A']
  },
  {
    label: 'Frequency',
    columns: ['Never', 'Rarely', 'Sometimes', 'Often', 'Always']
  }
];

const createDefaultGridData = (): { gridRows: GridRowDefinition[]; gridColumns: string[] } => ({
  gridRows: [
    { id: crypto.randomUUID(), key: 'row_1', label: 'Statement 1' },
    { id: crypto.randomUUID(), key: 'row_2', label: 'Statement 2' },
    { id: crypto.randomUUID(), key: 'row_3', label: 'Statement 3' }
  ],
  gridColumns: ['Strongly Disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly Agree']
});

const SKIP_OPERATORS: Array<{ value: SkipLogicOperator; label: string; needsValue: boolean }> = [
  { value: 'equals', label: 'equals', needsValue: true },
  { value: 'not_equals', label: 'does not equal', needsValue: true },
  { value: 'contains', label: 'contains', needsValue: true },
  { value: 'greater_than', label: 'is greater than', needsValue: true },
  { value: 'less_than', label: 'is less than', needsValue: true },
  { value: 'is_answered', label: 'is answered', needsValue: false },
  { value: 'is_empty', label: 'is blank / empty', needsValue: false }
];

const createBlankQuestionnaire = (projectId: string): Questionnaire => ({
  id: crypto.randomUUID(),
  projectId,
  title: 'New Field Questionnaire',
  description: '',
  status: 'draft',
  schema: {
    sections: [
      {
        id: crypto.randomUUID(),
        title: 'Section 1: Respondent & Context',
        description: '',
        questions: [
          {
            id: crypto.randomUUID(),
            key: 'location_community',
            label: 'Community / Site Name',
            type: 'short_text',
            required: true,
            helperText: 'Enter the community, facility, or site name'
          }
        ]
      }
    ]
  },
  settings: { ...DEFAULT_QUESTIONNAIRE_SETTINGS }
});

interface SourceQuestionOption {
  question: QuestionnaireQuestion;
  displayLabel: string;
}

const getSmartSourceChoices = (sourceQ?: QuestionnaireQuestion): string[] | null => {
  if (!sourceQ) return null;
  if (
    (sourceQ.type === 'single_choice' || sourceQ.type === 'multiple_choice') &&
    sourceQ.options &&
    sourceQ.options.length > 0
  ) {
    return sourceQ.options;
  }
  if (
    sourceQ.type === 'multiple_choice_grid' &&
    sourceQ.gridColumns &&
    sourceQ.gridColumns.length > 0
  ) {
    return sourceQ.gridColumns;
  }
  if (sourceQ.type === 'rating') {
    const maxR = Math.min(10, Math.max(3, sourceQ.ratingMax || 5));
    return Array.from({ length: maxR }, (_, i) => String(i + 1));
  }
  return null;
};

const SkipLogicEditor: React.FC<{
  skipLogic?: SkipLogicGroup;
  availableSourceQuestions: SourceQuestionOption[];
  onChange: (next: SkipLogicGroup) => void;
}> = ({ skipLogic, availableSourceQuestions, onChange }) => {
  const current: SkipLogicGroup = skipLogic || {
    enabled: false,
    matchType: 'all',
    conditions: []
  };

  const addCondition = () => {
    const firstSource = availableSourceQuestions[0]?.question.id || '';
    const nextCond: SkipLogicCondition = {
      id: crypto.randomUUID(),
      sourceQuestionId: firstSource,
      operator: 'equals',
      value: ''
    };
    onChange({
      ...current,
      enabled: true,
      conditions: [...current.conditions, nextCond]
    });
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
          <input
            type="checkbox"
            checked={current.enabled}
            onChange={e => {
              const checked = e.target.checked;
              if (checked && current.conditions.length === 0 && availableSourceQuestions.length > 0) {
                onChange({
                  enabled: true,
                  matchType: current.matchType || 'all',
                  conditions: [
                    {
                      id: crypto.randomUUID(),
                      sourceQuestionId: availableSourceQuestions[0].question.id,
                      operator: 'equals',
                      value: ''
                    }
                  ]
                });
              } else {
                onChange({ ...current, enabled: checked });
              }
            }}
            className="rounded text-primary"
          />
          Show Only If... (Conditional Logic)
        </label>

        {current.enabled && (
          <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
            <span>Show this only when</span>
            <select
              value={current.matchType}
              onChange={e =>
                onChange({ ...current, matchType: e.target.value === 'any' ? 'any' : 'all' })
              }
              className="px-2 py-0.5 rounded border border-slate-300 bg-white text-xs font-semibold"
            >
              <option value="all">ALL conditions match</option>
              <option value="any">ANY condition matches</option>
            </select>
          </div>
        )}
      </div>

      {current.enabled && (
        <div className="space-y-2">
          {availableSourceQuestions.length === 0 ? (
            <div className="text-[11px] text-slate-500">
              Add at least one preceding question to define skip conditions.
            </div>
          ) : (
            <>
              {current.conditions.map(cond => {
                const sourceEntry = availableSourceQuestions.find(
                  sq => sq.question.id === cond.sourceQuestionId
                );
                const sourceQ = sourceEntry?.question;
                const opMeta = SKIP_OPERATORS.find(o => o.value === cond.operator);
                const smartChoices = getSmartSourceChoices(sourceQ);
                const isNumericSource =
                  sourceQ &&
                  (sourceQ.type === 'number' ||
                    sourceQ.type === 'decimal' ||
                    sourceQ.type === 'age' ||
                    sourceQ.type === 'year');

                return (
                  <div key={cond.id} className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center">
                    <select
                      value={cond.sourceQuestionId}
                      onChange={e =>
                        onChange({
                          ...current,
                          conditions: current.conditions.map(c =>
                            c.id === cond.id
                              ? { ...c, sourceQuestionId: e.target.value, value: '' }
                              : c
                          )
                        })
                      }
                      className="sm:col-span-5 px-2 py-1.5 text-xs rounded border border-slate-300 bg-white"
                    >
                      {availableSourceQuestions.map(sq => (
                        <option key={sq.question.id} value={sq.question.id}>
                          {sq.displayLabel}
                        </option>
                      ))}
                    </select>

                    <select
                      value={cond.operator}
                      onChange={e =>
                        onChange({
                          ...current,
                          conditions: current.conditions.map(c =>
                            c.id === cond.id
                              ? { ...c, operator: e.target.value as SkipLogicOperator }
                              : c
                          )
                        })
                      }
                      className="sm:col-span-3 px-2 py-1.5 text-xs rounded border border-slate-300 bg-white"
                    >
                      {SKIP_OPERATORS.map(op => (
                        <option key={op.value} value={op.value}>
                          {op.label}
                        </option>
                      ))}
                    </select>

                    {opMeta?.needsValue ? (
                      smartChoices &&
                      smartChoices.length > 0 &&
                      (cond.operator === 'equals' ||
                        cond.operator === 'not_equals' ||
                        cond.operator === 'contains') ? (
                        <select
                          value={String(cond.value ?? '')}
                          onChange={e =>
                            onChange({
                              ...current,
                              conditions: current.conditions.map(c =>
                                c.id === cond.id ? { ...c, value: e.target.value } : c
                              )
                            })
                          }
                          className="sm:col-span-3 px-2 py-1.5 text-xs rounded border border-slate-300 bg-white"
                        >
                          <option value="">Select value...</option>
                          {smartChoices.map(opt => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={isNumericSource ? 'number' : 'text'}
                          value={String(cond.value ?? '')}
                          onChange={e =>
                            onChange({
                              ...current,
                              conditions: current.conditions.map(c =>
                                c.id === cond.id ? { ...c, value: e.target.value } : c
                              )
                            })
                          }
                          placeholder="Target value"
                          className="sm:col-span-3 px-2 py-1.5 text-xs rounded border border-slate-300 bg-white"
                        />
                      )
                    ) : (
                      <div className="sm:col-span-3 text-[11px] text-slate-400 px-2">No value needed</div>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...current,
                          conditions: current.conditions.filter(c => c.id !== cond.id)
                        })
                      }
                      className="sm:col-span-1 text-xs text-rose-600 hover:text-rose-800 font-semibold px-1.5 py-1 cursor-pointer"
                    >
                      &times;
                    </button>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={addCondition}
                className="text-xs font-semibold text-primary hover:underline cursor-pointer"
              >
                + Add Condition
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export const QuestionnaireStudioView: React.FC<QuestionnaireStudioViewProps> = ({
  activeProject,
  initialSubTab = 'design',
  initialSelectedQuestionnaireId = null,
  onInitialQuestionnaireConsumed,
  onNavigateView
}) => {
  const { setIsDirty } = useUnsavedChanges();
  const canDesign = accessControl.canMutateIndicator();

  const [questionnaires, setQuestionnaires] = useState<Questionnaire[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedQuestionnaireId);
  const [draft, setDraft] = useState<Questionnaire | null>(null);
  const [subTab, setSubTab] = useState<StudioSubTab>(initialSubTab);
  const [previewFrame, setPreviewFrame] = useState<'mobile' | 'desktop'>('mobile');
  const [expandedQuestionId, setExpandedQuestionId] = useState<string | null>(null);
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false);

  const [submissions, setSubmissions] = useState<StudioFormSubmission[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isLoadingSubs, setIsLoadingSubs] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'info' | 'success' | 'error'; text: string } | null>(null);

  // Drag state for question reordering
  const [draggedQuestion, setDraggedQuestion] = useState<{ sectionId: string; questionId: string } | null>(null);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const loadQuestionnaires = useCallback(async () => {
    if (!activeProject?.id) {
      setQuestionnaires([]);
      setSelectedId(null);
      setDraft(null);
      return;
    }

    setIsLoadingList(true);
    try {
      const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (isOnline) {
        const res = await fieldStudioService.listQuestionnaires(activeProject.id);
        if (res.success && res.data) {
          setQuestionnaires(res.data);
          await fieldOfflineSync.cacheQuestionnaires(activeProject.id, res.data);
          const preferred =
            (initialSelectedQuestionnaireId &&
              res.data.find(q => q.id === initialSelectedQuestionnaireId)) ||
            (selectedId && res.data.find(q => q.id === selectedId)) ||
            res.data[0] ||
            null;
          if (preferred) {
            setSelectedId(preferred.id);
            setDraft(JSON.parse(JSON.stringify(preferred)));
            if (initialSelectedQuestionnaireId && preferred.id === initialSelectedQuestionnaireId) {
              onInitialQuestionnaireConsumed?.();
            }
          } else {
            setSelectedId(null);
            setDraft(null);
          }
          setBanner(null);
          return;
        }
        // Fallback cleanly to Dexie cache if offline or network error
        const cached = await fieldOfflineSync.getCachedQuestionnaires(activeProject.id);
        setQuestionnaires(cached);
        if (cached.length > 0) {
          const preferred =
            (initialSelectedQuestionnaireId &&
              cached.find(q => q.id === initialSelectedQuestionnaireId)) ||
            cached[0];
          setSelectedId(preferred.id);
          setDraft(JSON.parse(JSON.stringify(preferred)));
        }
        if (res.error) {
          setBanner({ type: 'error', text: res.error });
        }
      } else {
        const cached = await fieldOfflineSync.getCachedQuestionnaires(activeProject.id);
        setQuestionnaires(cached);
        if (cached.length > 0 && !selectedId) {
          const preferred =
            (initialSelectedQuestionnaireId &&
              cached.find(q => q.id === initialSelectedQuestionnaireId)) ||
            cached[0];
          setSelectedId(preferred.id);
          setDraft(JSON.parse(JSON.stringify(preferred)));
        }
      }
    } finally {
      setIsLoadingList(false);
    }
  }, [activeProject?.id, initialSelectedQuestionnaireId, onInitialQuestionnaireConsumed]);

  useEffect(() => {
    loadQuestionnaires();
  }, [loadQuestionnaires]);

  const loadSubmissionsForActive = useCallback(async () => {
    if (!selectedId || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return;
    }
    setIsLoadingSubs(true);
    try {
      const res = await fieldStudioService.listSubmissionsWithFlags(selectedId);
      if (res.success && res.data) {
        setSubmissions(res.data);
      }
    } finally {
      setIsLoadingSubs(false);
    }
  }, [selectedId]);

  useEffect(() => {
    if (selectedId && (subTab === 'dashboard' || subTab === 'collect')) {
      loadSubmissionsForActive();
    }
  }, [selectedId, subTab, loadSubmissionsForActive]);

  const selectQuestionnaire = (q: Questionnaire) => {
    setSelectedId(q.id);
    setDraft(JSON.parse(JSON.stringify(q)));
    setExpandedQuestionId(null);
    setIsDirty(false);
  };

  const updateDraft = (updater: (prev: Questionnaire) => Questionnaire) => {
    setDraft(prev => {
      if (!prev) return prev;
      const next = updater(prev);
      setIsDirty(true);
      return next;
    });
  };

  const handleCreateQuestionnaire = async () => {
    if (!activeProject?.id) return;
    const fresh = createBlankQuestionnaire(activeProject.id);
    setIsSaving(true);
    setBanner(null);
    try {
      const res = await fieldStudioService.saveQuestionnaire(fresh);
      if (!res.success || !res.data) {
        setBanner({ type: 'error', text: res.error || 'Failed to create questionnaire.' });
        return;
      }
      const nextList = [res.data, ...questionnaires];
      setQuestionnaires(nextList);
      await fieldOfflineSync.cacheQuestionnaires(activeProject.id, nextList);
      selectQuestionnaire(res.data);
      setSubTab('design');
      setBanner({ type: 'success', text: `Created "${res.data.title}".` });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveDraft = async (overrideStatus?: QuestionnaireStatus) => {
    if (!draft || !activeProject?.id) return;
    setIsSaving(true);
    setBanner(null);
    try {
      const toSave: Questionnaire = overrideStatus
        ? { ...draft, status: overrideStatus }
        : draft;
      const res = await fieldStudioService.saveQuestionnaire(toSave);
      if (!res.success || !res.data) {
        setBanner({ type: 'error', text: res.error || 'Failed to save questionnaire.' });
        return;
      }
      const saved = res.data;
      const updatedList = questionnaires.some(q => q.id === saved.id)
        ? questionnaires.map(q => (q.id === saved.id ? saved : q))
        : [saved, ...questionnaires];
      setQuestionnaires(updatedList);
      setDraft(JSON.parse(JSON.stringify(saved)));
      await fieldOfflineSync.cacheQuestionnaires(activeProject.id, updatedList);
      setIsDirty(false);
      setBanner({
        type: 'success',
        text: `Saved "${saved.title}" (${saved.status}) and updated offline cache.`
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteQuestionnaire = async (id: string) => {
    setIsSaving(true);
    try {
      const res = await fieldStudioService.deleteQuestionnaire(id);
      if (!res.success) {
        setBanner({ type: 'error', text: res.error || 'Failed to delete questionnaire.' });
        return;
      }
      const remaining = questionnaires.filter(q => q.id !== id);
      setQuestionnaires(remaining);
      if (activeProject?.id) {
        await fieldOfflineSync.cacheQuestionnaires(activeProject.id, remaining);
      }
      if (selectedId === id) {
        if (remaining.length > 0) selectQuestionnaire(remaining[0]);
        else {
          setSelectedId(null);
          setDraft(null);
        }
      }
    } finally {
      setIsSaving(false);
    }
  };

  // -------------------- SCHEMA EDITORS --------------------
  const allExistingKeys = useMemo(
    () => (draft?.schema.sections || []).flatMap(s => s.questions.map(q => q.key)),
    [draft?.schema.sections]
  );

  const allQuestionsFlat = useMemo(
    () => (draft?.schema.sections || []).flatMap(s => s.questions),
    [draft?.schema.sections]
  );

  const questionDirectory = useMemo(
    () => (draft?.schema ? getQuestionDirectory(draft.schema) : []),
    [draft?.schema]
  );

  const addSection = () => {
    updateDraft(prev => ({
      ...prev,
      schema: {
        ...prev.schema,
        sections: [
          ...prev.schema.sections,
          {
            id: crypto.randomUUID(),
            title: `Section ${prev.schema.sections.length + 1}`,
            description: '',
            questions: []
          }
        ]
      }
    }));
  };

  const updateSection = (sectionId: string, patch: Partial<QuestionnaireSection>) => {
    updateDraft(prev => ({
      ...prev,
      schema: {
        ...prev.schema,
        sections: prev.schema.sections.map(s => (s.id === sectionId ? { ...s, ...patch } : s))
      }
    }));
  };

  const moveSection = (idx: number, dir: -1 | 1) => {
    updateDraft(prev => {
      const list = [...prev.schema.sections];
      const target = idx + dir;
      if (target < 0 || target >= list.length) return prev;
      [list[idx], list[target]] = [list[target], list[idx]];
      return { ...prev, schema: { ...prev.schema, sections: list } };
    });
  };

  const deleteSection = (sectionId: string) => {
    updateDraft(prev => ({
      ...prev,
      schema: {
        ...prev.schema,
        sections: prev.schema.sections.filter(s => s.id !== sectionId)
      }
    }));
  };

  const addQuestionToSection = (sectionId: string, type: QuestionnaireQuestionType) => {
    const typeLabel = QUESTION_TYPE_CATALOG.find(c => c.type === type)?.label || 'Question';
    const gridDefaults = type === 'multiple_choice_grid' ? createDefaultGridData() : undefined;
    const baseQ: QuestionnaireQuestion = {
      id: crypto.randomUUID(),
      key: sanitizeQuestionKey(typeLabel, allExistingKeys),
      label: type === 'age' ? 'Respondent Age' : type === 'year' ? 'Year' : `New ${typeLabel}`,
      type,
      required: false,
      options:
        type === 'single_choice' || type === 'multiple_choice'
          ? ['Option 1', 'Option 2']
          : undefined,
      displayVariant: type === 'single_choice' ? 'radio' : undefined,
      gridRows: gridDefaults?.gridRows,
      gridColumns: gridDefaults?.gridColumns,
      allowMultiplePerRow: type === 'multiple_choice_grid' ? false : undefined,
      requireResponsePerRow: type === 'multiple_choice_grid' ? false : undefined,
      limitOneResponsePerColumn: type === 'multiple_choice_grid' ? false : undefined,
      ratingMax: type === 'rating' ? 5 : undefined
    };
    baseQ.validation = applySmartValidationDefaults(baseQ, true);

    updateDraft(prev => ({
      ...prev,
      schema: {
        ...prev.schema,
        sections: prev.schema.sections.map(s =>
          s.id === sectionId ? { ...s, questions: [...s.questions, baseQ] } : s
        )
      }
    }));
    setExpandedQuestionId(baseQ.id);
  };

  const updateQuestion = (
    sectionId: string,
    questionId: string,
    patch: Partial<QuestionnaireQuestion>,
    recalculateSmart = false
  ) => {
    updateDraft(prev => ({
      ...prev,
      schema: {
        ...prev.schema,
        sections: prev.schema.sections.map(sec => {
          if (sec.id !== sectionId) return sec;
          return {
            ...sec,
            questions: sec.questions.map(q => {
              if (q.id !== questionId) return q;
              const merged = { ...q, ...patch };
              if (recalculateSmart) {
                merged.validation = applySmartValidationDefaults(merged, false);
              }
              return merged;
            })
          };
        })
      }
    }));
  };

  const duplicateQuestion = (sectionId: string, q: QuestionnaireQuestion) => {
    const clone: QuestionnaireQuestion = {
      ...JSON.parse(JSON.stringify(q)),
      id: crypto.randomUUID(),
      key: sanitizeQuestionKey(`${q.key}_copy`, allExistingKeys),
      label: `${q.label} (Copy)`
    };
    updateDraft(prev => ({
      ...prev,
      schema: {
        ...prev.schema,
        sections: prev.schema.sections.map(sec => {
          if (sec.id !== sectionId) return sec;
          const idx = sec.questions.findIndex(item => item.id === q.id);
          const nextQs = [...sec.questions];
          nextQs.splice(idx + 1, 0, clone);
          return { ...sec, questions: nextQs };
        })
      }
    }));
    setExpandedQuestionId(clone.id);
  };

  const moveQuestion = (sectionId: string, qIdx: number, dir: -1 | 1) => {
    updateDraft(prev => ({
      ...prev,
      schema: {
        ...prev.schema,
        sections: prev.schema.sections.map(sec => {
          if (sec.id !== sectionId) return sec;
          const nextQs = [...sec.questions];
          const target = qIdx + dir;
          if (target < 0 || target >= nextQs.length) return sec;
          [nextQs[qIdx], nextQs[target]] = [nextQs[target], nextQs[qIdx]];
          return { ...sec, questions: nextQs };
        })
      }
    }));
  };

  const handleQuestionDrop = (targetSectionId: string, targetQuestionId: string) => {
    if (!draggedQuestion || draggedQuestion.questionId === targetQuestionId) return;
    if (draggedQuestion.sectionId !== targetSectionId) return;

    updateDraft(prev => ({
      ...prev,
      schema: {
        ...prev.schema,
        sections: prev.schema.sections.map(sec => {
          if (sec.id !== targetSectionId) return sec;
          const list = [...sec.questions];
          const fromIdx = list.findIndex(q => q.id === draggedQuestion.questionId);
          const toIdx = list.findIndex(q => q.id === targetQuestionId);
          if (fromIdx < 0 || toIdx < 0) return sec;
          const [moved] = list.splice(fromIdx, 1);
          list.splice(toIdx, 0, moved);
          return { ...sec, questions: list };
        })
      }
    }));
    setDraggedQuestion(null);
  };

  const deleteQuestion = (sectionId: string, questionId: string) => {
    updateDraft(prev => ({
      ...prev,
      schema: {
        ...prev.schema,
        sections: prev.schema.sections.map(sec =>
          sec.id === sectionId
            ? { ...sec, questions: sec.questions.filter(q => q.id !== questionId) }
            : sec
        )
      }
    }));
  };

  if (!activeProject) {
    return (
      <div className="p-8 max-w-4xl mx-auto">
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <h2 className="text-lg font-bold text-slate-900">Select a Project First</h2>
          <p className="text-sm text-slate-500 mt-1">
            Choose or create a project from the workspace header to design questionnaires and collect field data.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-[1600px] mx-auto space-y-5">
      {/* Studio Top Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Field Data Collection & Questionnaire Studio · {activeProject.name}
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <select
                aria-label="Select Questionnaire"
                value={selectedId || ''}
                onChange={e => {
                  const found = questionnaires.find(q => q.id === e.target.value);
                  if (found) selectQuestionnaire(found);
                }}
                className="min-h-[38px] px-3 py-1.5 text-sm font-semibold rounded-lg border border-slate-300 bg-white text-slate-900 min-w-[240px]"
              >
                {questionnaires.length === 0 && <option value="">No questionnaires yet</option>}
                {questionnaires.map(q => (
                  <option key={q.id} value={q.id}>
                    {q.title} ({q.status})
                  </option>
                ))}
              </select>
              {canDesign && (
                <Button size="sm" variant="primary" onClick={handleCreateQuestionnaire} disabled={isSaving}>
                  + New Questionnaire
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Studio Mode Tabs */}
        {draft && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1">
              {(
                [
                  { id: 'design', label: 'Design' },
                  { id: 'collect', label: 'Collect Data' },
                  { id: 'dashboard', label: 'Collection Dashboard' }
                ] as Array<{ id: StudioSubTab; label: string }>
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubTab(tab.id)}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                    subTab === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {subTab === 'design' && canDesign && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setShowSettingsDrawer(s => !s)}
                >
                  Quality & GPS Settings
                </Button>
                {draft.status !== 'active' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleSaveDraft('active')}
                    disabled={isSaving}
                  >
                    Publish Active
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => handleSaveDraft()}
                  disabled={isSaving}
                >
                  {isSaving ? 'Saving...' : 'Save Form'}
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      {banner && (
        <div
          className={`p-3 rounded-lg border text-xs font-medium ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : banner.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : 'bg-sky-50 border-sky-200 text-sky-900'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Empty State */}
      {!isLoadingList && !draft && (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3">
          <h3 className="text-base font-bold text-slate-900">
            Create Your First Field Questionnaire
          </h3>
          <p className="text-sm text-slate-500 max-w-lg mx-auto">
            Design structured surveys with skip logic, smart validations, audio interviews, and field photos — ready for online and offline collection.
          </p>
          {canDesign && (
            <div className="pt-2">
              <Button variant="primary" onClick={handleCreateQuestionnaire} disabled={isSaving}>
                + Create Questionnaire
              </Button>
            </div>
          )}
        </div>
      )}

      {/* TAB 1: SPLIT-PANE DESIGNER */}
      {draft && subTab === 'design' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* LEFT PANE: SECTION & QUESTION BUILDER */}
          <div className="xl:col-span-7 space-y-4">
            {/* Questionnaire Meta Card */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-8">
                  <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
                    Questionnaire Title
                  </label>
                  <input
                    type="text"
                    value={draft.title}
                    onChange={e => updateDraft(p => ({ ...p, title: e.target.value }))}
                    className="w-full px-3 py-2 text-sm font-semibold rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-primary"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
                    Lifecycle Status
                  </label>
                  <select
                    value={draft.status}
                    onChange={e =>
                      updateDraft(p => ({ ...p, status: e.target.value as QuestionnaireStatus }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="draft">Draft</option>
                    <option value="active">Active (Live & Offline)</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
                  Collector Instructions / Description
                </label>
                <input
                  type="text"
                  value={draft.description}
                  onChange={e => updateDraft(p => ({ ...p, description: e.target.value }))}
                  placeholder="Optional guidance displayed at the top of the questionnaire"
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                />
              </div>

              {/* Quality & GPS Settings Panel */}
              {showSettingsDrawer && (
                <div className="mt-2 pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label className="flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.settings.capture_gps}
                      onChange={e =>
                        updateDraft(p => ({
                          ...p,
                          settings: { ...p.settings, capture_gps: e.target.checked }
                        }))
                      }
                      className="rounded text-primary"
                    />
                    Auto-capture GPS coordinates silently
                  </label>
                  <label className="flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.settings.flag_odd_hours}
                      onChange={e =>
                        updateDraft(p => ({
                          ...p,
                          settings: { ...p.settings, flag_odd_hours: e.target.checked }
                        }))
                      }
                      className="rounded text-primary"
                    />
                    Flag odd-hour submissions (23:00–05:00)
                  </label>
                  <label className="flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!draft.settings.allow_duplicate_gps}
                      onChange={e =>
                        updateDraft(p => ({
                          ...p,
                          settings: { ...p.settings, allow_duplicate_gps: !e.target.checked }
                        }))
                      }
                      className="rounded text-primary"
                    />
                    Flag GPS duplicate clusters (&le;15m within 10m)
                  </label>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-700 font-medium">Min sec / question:</span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={draft.settings.min_expected_seconds_per_question}
                      onChange={e =>
                        updateDraft(p => ({
                          ...p,
                          settings: {
                            ...p.settings,
                            min_expected_seconds_per_question: Math.max(1, Number(e.target.value) || 4)
                          }
                        }))
                      }
                      className="w-20 px-2 py-1 rounded border border-slate-300 tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-2 flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleDeleteQuestionnaire(draft.id)}
                      className="text-xs text-rose-600 hover:underline font-semibold cursor-pointer"
                    >
                      Delete Questionnaire
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Sections & Questions */}
            {draft.schema.sections.map((section, secIdx) => {
              const priorQuestionEntries: SourceQuestionOption[] = questionDirectory
                .filter(entry => entry.sectionIndex < secIdx)
                .map(entry => ({
                  question: entry.question,
                  displayLabel: entry.displayLabel
                }));

              return (
                <div key={section.id} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  {/* Section Header */}
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                        <span className="text-xs font-bold text-slate-400 tabular-nums">
                          S{secIdx + 1}
                        </span>
                        <input
                          type="text"
                          value={section.title}
                          onChange={e => updateSection(section.id, { title: e.target.value })}
                          className="flex-1 px-2.5 py-1 text-sm font-bold rounded border border-slate-300 bg-white"
                        />
                      </div>
                      <div className="flex items-center gap-1.5 text-xs">
                        <button
                          type="button"
                          onClick={() => moveSection(secIdx, -1)}
                          disabled={secIdx === 0}
                          className="px-2 py-1 rounded border border-slate-300 bg-white disabled:opacity-40 cursor-pointer"
                          title="Move section up"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          onClick={() => moveSection(secIdx, 1)}
                          disabled={secIdx === draft.schema.sections.length - 1}
                          className="px-2 py-1 rounded border border-slate-300 bg-white disabled:opacity-40 cursor-pointer"
                          title="Move section down"
                        >
                          ↓
                        </button>
                        {draft.schema.sections.length > 1 && (
                          <button
                            type="button"
                            onClick={() => deleteSection(section.id)}
                            className="px-2 py-1 rounded border border-rose-200 text-rose-700 bg-white hover:bg-rose-50 cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>

                    <input
                      type="text"
                      value={section.description || ''}
                      onChange={e => updateSection(section.id, { description: e.target.value })}
                      placeholder="Optional section subtitle / guidance"
                      className="w-full px-2.5 py-1 text-xs rounded border border-slate-200 bg-white"
                    />

                    {secIdx > 0 && (
                      <SkipLogicEditor
                        skipLogic={section.skipLogic}
                        availableSourceQuestions={priorQuestionEntries}
                        onChange={nextSkip => updateSection(section.id, { skipLogic: nextSkip })}
                      />
                    )}
                  </div>

                  {/* Section Questions */}
                  <div className="divide-y divide-slate-200">
                    {section.questions.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-400">
                        No questions in this section yet. Choose a question type below to add one.
                      </div>
                    ) : (
                      section.questions.map((q, qIdx) => {
                        const isExpanded = expandedQuestionId === q.id;
                        const dirItem = questionDirectory.find(entry => entry.question.id === q.id);
                        const globalNumber = dirItem?.questionNumber ?? qIdx + 1;
                        const priorQuestionsForQ: SourceQuestionOption[] = questionDirectory
                          .filter(entry => entry.questionNumber < globalNumber)
                          .map(entry => ({
                            question: entry.question,
                            displayLabel: entry.displayLabel
                          }));
                        const dateCandidates = allQuestionsFlat.filter(
                          cand => cand.id !== q.id && cand.type === 'date'
                        );

                        return (
                          <div
                            key={q.id}
                            draggable
                            onDragStart={() =>
                              setDraggedQuestion({ sectionId: section.id, questionId: q.id })
                            }
                            onDragOver={e => e.preventDefault()}
                            onDrop={() => handleQuestionDrop(section.id, q.id)}
                            className="p-3.5 bg-white hover:bg-slate-50/60 transition-colors"
                          >
                            {/* Collapsed / Summary Row */}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div
                                className="flex items-center gap-2.5 flex-1 min-w-[200px] cursor-pointer"
                                onClick={() =>
                                  setExpandedQuestionId(isExpanded ? null : q.id)
                                }
                              >
                                <span
                                  className="text-slate-400 cursor-grab select-none text-xs"
                                  title="Drag to reorder"
                                >
                                  ⋮⋮
                                </span>
                                <span className="text-xs font-bold text-slate-400 tabular-nums">
                                  Q{globalNumber}
                                </span>
                                <span className="text-sm font-semibold text-slate-900 truncate">
                                  {q.label || 'Untitled Question'}
                                </span>
                                {q.required && (
                                  <span className="text-[11px] font-semibold text-rose-600">
                                    Required
                                  </span>
                                )}
                                <span className="text-[11px] text-slate-500">
                                  · {QUESTION_TYPE_CATALOG.find(c => c.type === q.type)?.label || q.type}
                                </span>
                                {q.validation?.smartRuleTag && (
                                  <span className="text-[11px] font-medium text-emerald-700">
                                    · Smart Check ({q.validation.smartRuleTag})
                                  </span>
                                )}
                                {q.skipLogic?.enabled && (
                                  <span className="text-[11px] font-medium text-sky-700">
                                    · Conditional
                                  </span>
                                )}
                                {q.type === 'single_choice' && q.enableOptionRouting && (
                                  <span className="text-[11px] font-medium text-indigo-700">
                                    · Answer Routing
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1 text-xs">
                                <button
                                  type="button"
                                  onClick={() => moveQuestion(section.id, qIdx, -1)}
                                  disabled={qIdx === 0}
                                  className="px-2 py-1 rounded border border-slate-200 bg-white disabled:opacity-40 cursor-pointer"
                                >
                                  ↑
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveQuestion(section.id, qIdx, 1)}
                                  disabled={qIdx === section.questions.length - 1}
                                  className="px-2 py-1 rounded border border-slate-200 bg-white disabled:opacity-40 cursor-pointer"
                                >
                                  ↓
                                </button>
                                <button
                                  type="button"
                                  onClick={() => duplicateQuestion(section.id, q)}
                                  className="px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                                >
                                  Duplicate
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedQuestionId(isExpanded ? null : q.id)
                                  }
                                  className="px-2.5 py-1 rounded border border-slate-300 bg-white font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                                >
                                  {isExpanded ? 'Done' : 'Edit'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteQuestion(section.id, q.id)}
                                  className="px-2 py-1 rounded border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  &times;
                                </button>
                              </div>
                            </div>

                            {/* Expanded Question Configurator */}
                            {isExpanded && (
                              <div className="mt-3 pt-3 border-t border-slate-200 space-y-3">
                                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                                  <div className="sm:col-span-6">
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                      Question Prompt
                                    </label>
                                    <input
                                      type="text"
                                      value={q.label}
                                      onChange={e => {
                                        const nextLabel = e.target.value;
                                        updateQuestion(
                                          section.id,
                                          q.id,
                                          { label: nextLabel },
                                          true
                                        );
                                      }}
                                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 bg-white"
                                    />
                                  </div>

                                  <div className="sm:col-span-3">
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                      Field Type
                                    </label>
                                    <select
                                      value={q.type}
                                      onChange={e => {
                                        const nextType = e.target.value as QuestionnaireQuestionType;
                                        const patch: Partial<QuestionnaireQuestion> = { type: nextType };
                                        if (
                                          (nextType === 'single_choice' || nextType === 'multiple_choice') &&
                                          (!q.options || q.options.length === 0)
                                        ) {
                                          patch.options = ['Option 1', 'Option 2'];
                                        }
                                        if (nextType === 'multiple_choice_grid') {
                                          if (!q.gridRows || q.gridRows.length === 0 || !q.gridColumns || q.gridColumns.length === 0) {
                                            const defaults = createDefaultGridData();
                                            if (!q.gridRows || q.gridRows.length === 0) patch.gridRows = defaults.gridRows;
                                            if (!q.gridColumns || q.gridColumns.length === 0) patch.gridColumns = defaults.gridColumns;
                                          }
                                        }
                                        if (nextType === 'rating' && !q.ratingMax) {
                                          patch.ratingMax = 5;
                                        }
                                        updateQuestion(section.id, q.id, patch, true);
                                      }}
                                      className="w-full px-2 py-1.5 text-xs rounded border border-slate-300 bg-white"
                                    >
                                      {QUESTION_TYPE_CATALOG.map(c => (
                                        <option key={c.type} value={c.type}>
                                          {c.label}
                                        </option>
                                      ))}
                                    </select>
                                  </div>

                                  <div className="sm:col-span-3">
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                      Column Key (CSV/Sheet)
                                    </label>
                                    <input
                                      type="text"
                                      value={q.key}
                                      onChange={e =>
                                        updateQuestion(section.id, q.id, {
                                          key: e.target.value.replace(/[^a-zA-Z0-9_]/g, '_')
                                        })
                                      }
                                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 bg-white"
                                    />
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                                  <div className="sm:col-span-6">
                                    <input
                                      type="text"
                                      value={q.helperText || ''}
                                      onChange={e =>
                                        updateQuestion(section.id, q.id, { helperText: e.target.value })
                                      }
                                      placeholder="Helper hint for collector..."
                                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 bg-white"
                                    />
                                  </div>
                                  <div className="sm:col-span-3">
                                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={q.required}
                                        onChange={e =>
                                          updateQuestion(section.id, q.id, {
                                            required: e.target.checked
                                          })
                                        }
                                        className="rounded text-primary"
                                      />
                                      Required field
                                    </label>
                                  </div>
                                  {q.type === 'single_choice' && (
                                    <div className="sm:col-span-3">
                                      <select
                                        value={q.displayVariant || 'radio'}
                                        onChange={e =>
                                          updateQuestion(section.id, q.id, {
                                            displayVariant:
                                              e.target.value === 'dropdown' ? 'dropdown' : 'radio'
                                          })
                                        }
                                        className="w-full px-2 py-1.5 text-xs rounded border border-slate-300 bg-white"
                                      >
                                        <option value="radio">Display: Radio List</option>
                                        <option value="dropdown">Display: Dropdown</option>
                                      </select>
                                    </div>
                                  )}
                                  {q.type === 'rating' && (
                                    <div className="sm:col-span-3 flex items-center gap-2 text-xs">
                                      <span>Max Scale:</span>
                                      <input
                                        type="number"
                                        min={3}
                                        max={10}
                                        value={q.ratingMax || 5}
                                        onChange={e =>
                                          updateQuestion(section.id, q.id, {
                                            ratingMax: Math.min(10, Math.max(3, Number(e.target.value) || 5))
                                          })
                                        }
                                        className="w-16 px-2 py-1 rounded border border-slate-300"
                                      />
                                    </div>
                                  )}
                                </div>

                                {/* Choices Editor + Option-Based Routing */}
                                {(q.type === 'single_choice' || q.type === 'multiple_choice') && (
                                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="text-[11px] font-semibold text-slate-700">
                                        Answer Choices
                                      </div>
                                      {q.type === 'single_choice' && (
                                        <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700 cursor-pointer">
                                          <input
                                            type="checkbox"
                                            checked={Boolean(q.enableOptionRouting)}
                                            onChange={e =>
                                              updateQuestion(section.id, q.id, {
                                                enableOptionRouting: e.target.checked
                                              })
                                            }
                                            className="rounded text-primary"
                                          />
                                          Go to section / end form based on answer
                                        </label>
                                      )}
                                    </div>

                                    {(q.options || []).map((opt, optIdx) => {
                                      const routeRule: OptionRouteRule =
                                        q.optionRouting?.[opt] || { action: 'next' };
                                      const selectVal =
                                        routeRule.action === 'end_early'
                                          ? 'end_early'
                                          : routeRule.action === 'section' && routeRule.targetId
                                            ? `section:${routeRule.targetId}`
                                            : routeRule.action === 'question' && routeRule.targetId
                                              ? `question:${routeRule.targetId}`
                                              : 'next';

                                      return (
                                        <div key={optIdx} className="flex flex-wrap items-center gap-2">
                                          <input
                                            type="text"
                                            value={opt}
                                            onChange={e => {
                                              const prevOpt = opt;
                                              const nextVal = e.target.value;
                                              const nextOpts = [...(q.options || [])];
                                              nextOpts[optIdx] = nextVal;
                                              const nextRouting = { ...(q.optionRouting || {}) };
                                              if (prevOpt !== nextVal && nextRouting[prevOpt]) {
                                                nextRouting[nextVal] = nextRouting[prevOpt];
                                                delete nextRouting[prevOpt];
                                              }
                                              updateQuestion(section.id, q.id, {
                                                options: nextOpts,
                                                optionRouting: nextRouting
                                              });
                                            }}
                                            className="flex-1 min-w-[140px] px-2.5 py-1 text-xs rounded border border-slate-300 bg-white"
                                          />

                                          {q.type === 'single_choice' && q.enableOptionRouting && (
                                            <select
                                              aria-label={`Routing for ${opt}`}
                                              value={selectVal}
                                              onChange={e => {
                                                const raw = e.target.value;
                                                let rule: OptionRouteRule = { action: 'next' };
                                                if (raw === 'end_early') {
                                                  rule = { action: 'end_early' };
                                                } else if (raw.startsWith('section:')) {
                                                  rule = {
                                                    action: 'section',
                                                    targetId: raw.slice('section:'.length)
                                                  };
                                                } else if (raw.startsWith('question:')) {
                                                  rule = {
                                                    action: 'question',
                                                    targetId: raw.slice('question:'.length)
                                                  };
                                                }
                                                updateQuestion(section.id, q.id, {
                                                  optionRouting: {
                                                    ...(q.optionRouting || {}),
                                                    [opt]: rule
                                                  }
                                                });
                                              }}
                                              className="w-full sm:w-64 px-2 py-1 text-xs rounded border border-slate-300 bg-white text-slate-700"
                                            >
                                              <option value="next">Continue to next question/section</option>
                                              <option value="end_early">End Interview &amp; Submit Early</option>
                                              {draft.schema.sections.filter(s => s.id !== section.id).length > 0 && (
                                                <optgroup label="Jump to Section">
                                                  {draft.schema.sections.map((s, sIdx) =>
                                                    s.id === section.id ? null : (
                                                      <option key={s.id} value={`section:${s.id}`}>
                                                        Jump to Section: S{sIdx + 1} - {s.title}
                                                      </option>
                                                    )
                                                  )}
                                                </optgroup>
                                              )}
                                              {questionDirectory.filter(entry => entry.question.id !== q.id).length > 0 && (
                                                <optgroup label="Jump to Question">
                                                  {questionDirectory
                                                    .filter(entry => entry.question.id !== q.id)
                                                    .map(entry => (
                                                      <option
                                                        key={entry.question.id}
                                                        value={`question:${entry.question.id}`}
                                                      >
                                                        Jump to Question: {entry.displayLabel}
                                                      </option>
                                                    ))}
                                                </optgroup>
                                              )}
                                            </select>
                                          )}

                                          <button
                                            type="button"
                                            onClick={() => {
                                              const nextRouting = { ...(q.optionRouting || {}) };
                                              delete nextRouting[opt];
                                              updateQuestion(section.id, q.id, {
                                                options: (q.options || []).filter((_, i) => i !== optIdx),
                                                optionRouting: nextRouting
                                              });
                                            }}
                                            className="text-xs text-rose-600 px-2 py-1 cursor-pointer"
                                          >
                                            &times;
                                          </button>
                                        </div>
                                      );
                                    })}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateQuestion(section.id, q.id, {
                                          options: [
                                            ...(q.options || []),
                                            `Option ${(q.options?.length || 0) + 1}`
                                          ]
                                        })
                                      }
                                      className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                                    >
                                      + Add Choice
                                    </button>
                                  </div>
                                )}

                                {/* Multiple Choice Grid Editor */}
                                {q.type === 'multiple_choice_grid' && (
                                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="text-[11px] font-semibold text-slate-700">
                                        Multiple Choice Grid Matrix
                                      </div>
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-[10px] text-slate-500 uppercase tracking-wider">
                                          Quick Column Presets:
                                        </span>
                                        {GRID_COLUMN_PRESETS.map(preset => (
                                          <button
                                            key={preset.label}
                                            type="button"
                                            onClick={() =>
                                              updateQuestion(section.id, q.id, {
                                                gridColumns: [...preset.columns]
                                              })
                                            }
                                            className="px-2 py-0.5 rounded border border-slate-300 bg-white hover:border-primary hover:text-primary text-[11px] font-medium text-slate-700 cursor-pointer"
                                          >
                                            {preset.label}
                                          </button>
                                        ))}
                                      </div>
                                    </div>

                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                      {/* Grid Rows */}
                                      <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2">
                                        <div className="text-[11px] font-semibold text-slate-700">
                                          Rows (Items / Statements)
                                        </div>
                                        {(q.gridRows || []).map((row, rIdx) => (
                                          <div key={row.id} className="flex items-center gap-1.5">
                                            <span className="text-[10px] font-bold text-slate-400 tabular-nums w-5">
                                              R{rIdx + 1}
                                            </span>
                                            <input
                                              type="text"
                                              value={row.label}
                                              onChange={e => {
                                                const nextLabel = e.target.value;
                                                const nextRows = [...(q.gridRows || [])];
                                                nextRows[rIdx] = {
                                                  ...row,
                                                  label: nextLabel,
                                                  key: sanitizeQuestionKey(
                                                    nextLabel || `row_${rIdx + 1}`,
                                                    nextRows
                                                      .filter((_, idx) => idx !== rIdx)
                                                      .map(r => r.key)
                                                  )
                                                };
                                                updateQuestion(section.id, q.id, { gridRows: nextRows });
                                              }}
                                              className="flex-1 px-2 py-1 text-xs rounded border border-slate-300 bg-white"
                                            />
                                            <button
                                              type="button"
                                              disabled={rIdx === 0}
                                              onClick={() => {
                                                const nextRows = [...(q.gridRows || [])];
                                                [nextRows[rIdx], nextRows[rIdx - 1]] = [
                                                  nextRows[rIdx - 1],
                                                  nextRows[rIdx]
                                                ];
                                                updateQuestion(section.id, q.id, { gridRows: nextRows });
                                              }}
                                              className="px-1.5 py-0.5 text-[11px] rounded border border-slate-200 disabled:opacity-35 cursor-pointer"
                                              title="Move row up"
                                            >
                                              ↑
                                            </button>
                                            <button
                                              type="button"
                                              disabled={rIdx === (q.gridRows?.length || 0) - 1}
                                              onClick={() => {
                                                const nextRows = [...(q.gridRows || [])];
                                                [nextRows[rIdx], nextRows[rIdx + 1]] = [
                                                  nextRows[rIdx + 1],
                                                  nextRows[rIdx]
                                                ];
                                                updateQuestion(section.id, q.id, { gridRows: nextRows });
                                              }}
                                              className="px-1.5 py-0.5 text-[11px] rounded border border-slate-200 disabled:opacity-35 cursor-pointer"
                                              title="Move row down"
                                            >
                                              ↓
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                updateQuestion(section.id, q.id, {
                                                  gridRows: (q.gridRows || []).filter((_, i) => i !== rIdx)
                                                })
                                              }
                                              className="text-xs text-rose-600 px-1.5 py-0.5 cursor-pointer"
                                            >
                                              &times;
                                            </button>
                                          </div>
                                        ))}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const currentRows = q.gridRows || [];
                                            const nextNum = currentRows.length + 1;
                                            const nextLabel = `Statement ${nextNum}`;
                                            updateQuestion(section.id, q.id, {
                                              gridRows: [
                                                ...currentRows,
                                                {
                                                  id: crypto.randomUUID(),
                                                  key: sanitizeQuestionKey(
                                                    nextLabel,
                                                    currentRows.map(r => r.key)
                                                  ),
                                                  label: nextLabel
                                                }
                                              ]
                                            });
                                          }}
                                          className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                                        >
                                          + Add Row
                                        </button>
                                      </div>

                                      {/* Grid Columns */}
                                      <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2">
                                        <div className="text-[11px] font-semibold text-slate-700">
                                          Columns (Response Choices)
                                        </div>
                                        {(q.gridColumns || []).map((colLabel, cIdx) => (
                                          <div key={cIdx} className="flex items-center gap-1.5">
                                            <span className="text-[10px] font-bold text-slate-400 tabular-nums w-5">
                                              C{cIdx + 1}
                                            </span>
                                            <input
                                              type="text"
                                              value={colLabel}
                                              onChange={e => {
                                                const nextCols = [...(q.gridColumns || [])];
                                                nextCols[cIdx] = e.target.value;
                                                updateQuestion(section.id, q.id, { gridColumns: nextCols });
                                              }}
                                              className="flex-1 px-2 py-1 text-xs rounded border border-slate-300 bg-white"
                                            />
                                            <button
                                              type="button"
                                              disabled={cIdx === 0}
                                              onClick={() => {
                                                const nextCols = [...(q.gridColumns || [])];
                                                [nextCols[cIdx], nextCols[cIdx - 1]] = [
                                                  nextCols[cIdx - 1],
                                                  nextCols[cIdx]
                                                ];
                                                updateQuestion(section.id, q.id, { gridColumns: nextCols });
                                              }}
                                              className="px-1.5 py-0.5 text-[11px] rounded border border-slate-200 disabled:opacity-35 cursor-pointer"
                                              title="Move column left"
                                            >
                                              ↑
                                            </button>
                                            <button
                                              type="button"
                                              disabled={cIdx === (q.gridColumns?.length || 0) - 1}
                                              onClick={() => {
                                                const nextCols = [...(q.gridColumns || [])];
                                                [nextCols[cIdx], nextCols[cIdx + 1]] = [
                                                  nextCols[cIdx + 1],
                                                  nextCols[cIdx]
                                                ];
                                                updateQuestion(section.id, q.id, { gridColumns: nextCols });
                                              }}
                                              className="px-1.5 py-0.5 text-[11px] rounded border border-slate-200 disabled:opacity-35 cursor-pointer"
                                              title="Move column right"
                                            >
                                              ↓
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                updateQuestion(section.id, q.id, {
                                                  gridColumns: (q.gridColumns || []).filter(
                                                    (_, i) => i !== cIdx
                                                  )
                                                })
                                              }
                                              className="text-xs text-rose-600 px-1.5 py-0.5 cursor-pointer"
                                            >
                                              &times;
                                            </button>
                                          </div>
                                        ))}
                                        <button
                                          type="button"
                                          onClick={() =>
                                            updateQuestion(section.id, q.id, {
                                              gridColumns: [
                                                ...(q.gridColumns || []),
                                                `Choice ${(q.gridColumns?.length || 0) + 1}`
                                              ]
                                            })
                                          }
                                          className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                                        >
                                          + Add Column
                                        </button>
                                      </div>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-700">
                                      <label className="flex items-center gap-2 cursor-pointer font-medium">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(q.allowMultiplePerRow)}
                                          onChange={e =>
                                            updateQuestion(section.id, q.id, {
                                              allowMultiplePerRow: e.target.checked
                                            })
                                          }
                                          className="rounded text-primary"
                                        />
                                        Allow multiple selections per row (Checkbox Grid)
                                      </label>
                                      <label className="flex items-center gap-2 cursor-pointer font-medium">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(q.requireResponsePerRow)}
                                          onChange={e =>
                                            updateQuestion(section.id, q.id, {
                                              requireResponsePerRow: e.target.checked
                                            })
                                          }
                                          className="rounded text-primary"
                                        />
                                        Require a response in each row
                                      </label>
                                      <label className="flex items-center gap-2 cursor-pointer font-medium">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(q.limitOneResponsePerColumn)}
                                          onChange={e =>
                                            updateQuestion(section.id, q.id, {
                                              limitOneResponsePerColumn: e.target.checked
                                            })
                                          }
                                          className="rounded text-primary"
                                        />
                                        Limit to one response per column
                                      </label>
                                    </div>
                                  </div>
                                )}

                                {/* Validation Controls */}
                                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[11px] font-semibold text-slate-700">
                                      Validation Rules {q.validation?.smartRuleTag ? `(Smart Auto: ${q.validation.smartRuleTag})` : ''}
                                    </span>
                                  </div>

                                  {(q.type === 'number' ||
                                    q.type === 'decimal' ||
                                    q.type === 'age' ||
                                    q.type === 'year') && (
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                                      <div>
                                        <label className="text-[10px] text-slate-500 block">Min Value</label>
                                        <input
                                          type="number"
                                          value={q.validation?.min ?? ''}
                                          onChange={e =>
                                            updateQuestion(section.id, q.id, {
                                              validation: {
                                                ...q.validation,
                                                min: e.target.value === '' ? undefined : Number(e.target.value)
                                              }
                                            })
                                          }
                                          className="w-full px-2 py-1 rounded border border-slate-300 bg-white"
                                        />
                                      </div>
                                      <div>
                                        <label className="text-[10px] text-slate-500 block">Max Value</label>
                                        <input
                                          type="number"
                                          value={q.validation?.max ?? ''}
                                          onChange={e =>
                                            updateQuestion(section.id, q.id, {
                                              validation: {
                                                ...q.validation,
                                                max: e.target.value === '' ? undefined : Number(e.target.value)
                                              }
                                            })
                                          }
                                          className="w-full px-2 py-1 rounded border border-slate-300 bg-white"
                                        />
                                      </div>
                                      <div>
                                        <label className="text-[10px] text-slate-500 block">Soft Warn &gt;</label>
                                        <input
                                          type="number"
                                          value={q.validation?.softWarningMax ?? ''}
                                          onChange={e =>
                                            updateQuestion(section.id, q.id, {
                                              validation: {
                                                ...q.validation,
                                                softWarningMax:
                                                  e.target.value === '' ? undefined : Number(e.target.value)
                                              }
                                            })
                                          }
                                          className="w-full px-2 py-1 rounded border border-slate-300 bg-white"
                                        />
                                      </div>
                                      <label className="flex items-center gap-1.5 pt-3 cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(q.validation?.integerOnly)}
                                          onChange={e =>
                                            updateQuestion(section.id, q.id, {
                                              validation: {
                                                ...q.validation,
                                                integerOnly: e.target.checked
                                              }
                                            })
                                          }
                                        />
                                        Integer only
                                      </label>
                                    </div>
                                  )}

                                  {(q.type === 'short_text' || q.type === 'long_text') && (
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                                      <div>
                                        <label className="text-[10px] text-slate-500 block">Min Chars</label>
                                        <input
                                          type="number"
                                          value={q.validation?.minLength ?? ''}
                                          onChange={e =>
                                            updateQuestion(section.id, q.id, {
                                              validation: {
                                                ...q.validation,
                                                minLength:
                                                  e.target.value === '' ? undefined : Number(e.target.value)
                                              }
                                            })
                                          }
                                          className="w-full px-2 py-1 rounded border border-slate-300 bg-white"
                                        />
                                      </div>
                                      <div>
                                        <label className="text-[10px] text-slate-500 block">Max Chars</label>
                                        <input
                                          type="number"
                                          value={q.validation?.maxLength ?? ''}
                                          onChange={e =>
                                            updateQuestion(section.id, q.id, {
                                              validation: {
                                                ...q.validation,
                                                maxLength:
                                                  e.target.value === '' ? undefined : Number(e.target.value)
                                              }
                                            })
                                          }
                                          className="w-full px-2 py-1 rounded border border-slate-300 bg-white"
                                        />
                                      </div>
                                      <div className="col-span-2">
                                        <label className="text-[10px] text-slate-500 block">Custom Regex</label>
                                        <input
                                          type="text"
                                          value={q.validation?.regexPattern || ''}
                                          onChange={e =>
                                            updateQuestion(section.id, q.id, {
                                              validation: {
                                                ...q.validation,
                                                regexPattern: e.target.value || undefined
                                              }
                                            })
                                          }
                                          placeholder="Optional pattern"
                                          className="w-full px-2 py-1 font-mono rounded border border-slate-300 bg-white"
                                        />
                                      </div>
                                    </div>
                                  )}

                                  {q.type === 'date' && dateCandidates.length > 0 && (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                                      <div>
                                        <label className="text-[10px] text-slate-500 block">
                                          Must be ON OR AFTER Date Question
                                        </label>
                                        <select
                                          value={q.validation?.mustBeOnOrAfterQuestionId || ''}
                                          onChange={e =>
                                            updateQuestion(section.id, q.id, {
                                              validation: {
                                                ...q.validation,
                                                mustBeOnOrAfterQuestionId: e.target.value || undefined
                                              }
                                            })
                                          }
                                          className="w-full px-2 py-1 rounded border border-slate-300 bg-white"
                                        >
                                          <option value="">None</option>
                                          {dateCandidates.map(dc => (
                                            <option key={dc.id} value={dc.id}>
                                              {dc.label}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                      <div>
                                        <label className="text-[10px] text-slate-500 block">
                                          Must be ON OR BEFORE Date Question
                                        </label>
                                        <select
                                          value={q.validation?.mustBeOnOrBeforeQuestionId || ''}
                                          onChange={e =>
                                            updateQuestion(section.id, q.id, {
                                              validation: {
                                                ...q.validation,
                                                mustBeOnOrBeforeQuestionId: e.target.value || undefined
                                              }
                                            })
                                          }
                                          className="w-full px-2 py-1 rounded border border-slate-300 bg-white"
                                        >
                                          <option value="">None</option>
                                          {dateCandidates.map(dc => (
                                            <option key={dc.id} value={dc.id}>
                                              {dc.label}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                    </div>
                                  )}
                                </div>

                                {/* Question Skip Logic */}
                                <SkipLogicEditor
                                  skipLogic={q.skipLogic}
                                  availableSourceQuestions={priorQuestionsForQ}
                                  onChange={nextSkip =>
                                    updateQuestion(section.id, q.id, { skipLogic: nextSkip })
                                  }
                                />
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Quick Add Question Palette inside Section */}
                  {canDesign && (
                    <div className="p-3 bg-slate-50 border-t border-slate-200 space-y-2">
                      <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                        + Add Question to {section.title}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {QUESTION_TYPE_CATALOG.map(item => (
                          <button
                            key={item.type}
                            type="button"
                            onClick={() => addQuestionToSection(section.id, item.type)}
                            className="px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:border-primary hover:text-primary text-xs font-medium text-slate-700 cursor-pointer transition-colors"
                          >
                            + {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {canDesign && (
              <div className="flex justify-start">
                <Button variant="secondary" onClick={addSection}>
                  + Add New Section (Page Break)
                </Button>
              </div>
            )}
          </div>

          {/* RIGHT PANE: LIVE INTERACTIVE PREVIEW */}
          <div className="xl:col-span-5 xl:sticky xl:top-4 space-y-3">
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">
                Live Interactive Preview (Skip Logic & Validations Active)
              </span>
              <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setPreviewFrame('mobile')}
                  className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                    previewFrame === 'mobile' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Mobile
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewFrame('desktop')}
                  className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                    previewFrame === 'desktop' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Desktop
                </button>
              </div>
            </div>

            <FieldCollectorView
              key={`${draft.id}_${previewFrame}`}
              questionnaire={draft}
              mode="preview"
              previewFrame={previewFrame}
            />
          </div>
        </div>
      )}

      {/* TAB 2: REAL FIELD COLLECTOR */}
      {draft && subTab === 'collect' && (
        <div className="py-2">
          <FieldCollectorView
            questionnaire={draft}
            mode="collect"
            existingSubmissions={submissions}
            onSubmissionCompleted={() => {
              loadSubmissionsForActive();
            }}
            onExitCollector={() => setSubTab('dashboard')}
          />
        </div>
      )}

      {/* TAB 3: COLLECTION & QUALITY DASHBOARD */}
      {draft && subTab === 'dashboard' && (
        <CollectionDashboardTab
          questionnaire={draft}
          submissions={submissions}
          isLoading={isLoadingSubs}
          onRefresh={loadSubmissionsForActive}
          onNavigateView={onNavigateView}
        />
      )}
    </div>
  );
};
