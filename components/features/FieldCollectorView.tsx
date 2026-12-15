import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  GpsCoordinateAnswer,
  Questionnaire,
  QuestionnaireQuestion,
  StudioFormSubmission
} from '../../types';
import {
  clearSkippedAnswers,
  computeQuestionnaireFlow,
  evaluateSkipLogic,
  evaluateSubmissionQualityFlags,
  getGridValidationDetails,
  getVisibleQuestionsForSection,
  resolveSectionNavigationAction,
  stripHiddenAnswers,
  validateFullSubmission,
  validateQuestionAnswer,
  validateSectionAnswers
} from '../../utils/questionnaireEngine';
import { AudioRecorderControl } from '../ui/AudioRecorderControl';
import { FieldPhotoCapture } from '../ui/FieldPhotoCapture';
import { fieldOfflineSync } from '../../services/fieldOfflineDb';
import { fieldStudioService } from '../../services/fieldStudioService';
import { accessControl } from '../../services/authService';
import Button from '../ui/Button';

interface FieldCollectorViewProps {
  questionnaire: Questionnaire;
  mode?: 'collect' | 'preview';
  previewFrame?: 'mobile' | 'desktop';
  existingSubmissions?: StudioFormSubmission[];
  onSubmissionCompleted?: (submission: StudioFormSubmission, queuedOffline: boolean) => void;
  onExitCollector?: () => void;
}

interface HistoryStep {
  sectionIndex: number;
  entryQuestionId?: string | null;
}

const getFirstVisibleSectionIndex = (questionnaire: Questionnaire, answers: Record<string, any>): number => {
  const sections = questionnaire.schema?.sections || [];
  const idx = sections.findIndex(sec => evaluateSkipLogic(sec.skipLogic, answers));
  return idx >= 0 ? idx : 0;
};

export const FieldCollectorView: React.FC<FieldCollectorViewProps> = ({
  questionnaire,
  mode = 'collect',
  previewFrame = 'desktop',
  existingSubmissions = [],
  onSubmissionCompleted,
  onExitCollector
}) => {
  const currentUser = accessControl.getCurrentUser();
  const [recordId, setRecordId] = useState<string>(() => crypto.randomUUID());
  const startedAtRef = useRef<string>(new Date().toISOString());

  const [collectorName, setCollectorName] = useState<string>(
    currentUser?.name || currentUser?.email || 'Field Collector'
  );
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [historyStack, setHistoryStack] = useState<HistoryStep[]>(() => [
    { sectionIndex: getFirstVisibleSectionIndex(questionnaire, {}), entryQuestionId: null }
  ]);
  const [earlyTerminatedScreen, setEarlyTerminatedScreen] = useState<{
    triggered: boolean;
    reason: string;
  } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [fieldWarnings, setFieldWarnings] = useState<Record<string, string[]>>({});
  const [submitBanner, setSubmitBanner] = useState<{
    type: 'success' | 'offline' | 'error';
    message: string;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Automatic silent GPS state
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'acquiring' | 'captured' | 'unavailable'>('idle');
  const [gpsCoords, setGpsCoords] = useState<GpsCoordinateAnswer | null>(null);

  const captureSilentGps = () => {
    if (mode === 'preview') return;
    if (!questionnaire.settings?.capture_gps) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('unavailable');
      return;
    }

    setGpsStatus('acquiring');
    navigator.geolocation.getCurrentPosition(
      pos => {
        setGpsCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy),
          capturedAt: new Date().toISOString()
        });
        setGpsStatus('captured');
      },
      () => {
        // Fallback lower-accuracy request if high-accuracy timed out
        navigator.geolocation.getCurrentPosition(
          pos => {
            setGpsCoords({
              lat: Number(pos.coords.latitude.toFixed(6)),
              lng: Number(pos.coords.longitude.toFixed(6)),
              accuracy: Math.round(pos.coords.accuracy),
              capturedAt: new Date().toISOString()
            });
            setGpsStatus('captured');
          },
          () => setGpsStatus('unavailable'),
          { enableHighAccuracy: false, timeout: 6000, maximumAge: 60000 }
        );
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
    );
  };

  useEffect(() => {
    startedAtRef.current = new Date().toISOString();
    setHistoryStack([
      { sectionIndex: getFirstVisibleSectionIndex(questionnaire, {}), entryQuestionId: null }
    ]);
    setEarlyTerminatedScreen(null);
    captureSilentGps();
  }, [questionnaire.id, mode]);

  const sectionsList = questionnaire.schema?.sections || [];
  const currentStep = historyStack[historyStack.length - 1] || {
    sectionIndex: 0,
    entryQuestionId: null
  };
  const safeSectionIndex =
    currentStep.sectionIndex >= 0 && currentStep.sectionIndex < sectionsList.length
      ? currentStep.sectionIndex
      : 0;
  const activeSection = sectionsList[safeSectionIndex] || null;

  const flowState = useMemo(
    () => computeQuestionnaireFlow(questionnaire.schema, answers),
    [questionnaire.schema, answers]
  );

  const visibleSections = flowState.visibleSections;
  const visibleQuestions = useMemo(
    () =>
      activeSection
        ? getVisibleQuestionsForSection(
            activeSection,
            answers,
            questionnaire.schema,
            currentStep.entryQuestionId
          )
        : [],
    [activeSection, answers, questionnaire.schema, currentStep.entryQuestionId]
  );

  const nextNavigation = useMemo(
    () =>
      resolveSectionNavigationAction(
        questionnaire.schema,
        safeSectionIndex,
        answers,
        currentStep.entryQuestionId
      ),
    [questionnaire.schema, safeSectionIndex, answers, currentStep.entryQuestionId]
  );

  const activeVisibleStepIdx = useMemo(() => {
    if (!activeSection) return 0;
    const idx = visibleSections.findIndex(s => s.id === activeSection.id);
    return idx >= 0 ? idx : 0;
  }, [visibleSections, activeSection]);

  const handleAnswerChange = (question: QuestionnaireQuestion, nextValue: any) => {
    const rawUpdated = { ...answers, [question.id]: nextValue };
    // Auto-clear any answers in questions/sections that are now skipped or bypassed
    const updatedAnswers = clearSkippedAnswers(questionnaire.schema, rawUpdated);
    setAnswers(updatedAnswers);

    const nextFlow = computeQuestionnaireFlow(questionnaire.schema, updatedAnswers);
    const validation = validateQuestionAnswer(
      question,
      nextValue,
      updatedAnswers,
      questionnaire.schema
    );

    setFieldErrors(prev => {
      const next: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(prev) as Array<[string, string[]]>) {
        if (nextFlow.visibleQuestionIds.has(k) && k !== question.id) {
          next[k] = v;
        }
      }
      if (validation.errors.length > 0 && nextFlow.visibleQuestionIds.has(question.id)) {
        next[question.id] = validation.errors;
      }
      return next;
    });

    setFieldWarnings(prev => {
      const next: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(prev) as Array<[string, string[]]>) {
        if (nextFlow.visibleQuestionIds.has(k) && k !== question.id) {
          next[k] = v;
        }
      }
      if (validation.warnings.length > 0 && nextFlow.visibleQuestionIds.has(question.id)) {
        next[question.id] = validation.warnings;
      }
      return next;
    });
  };

  const handleNextSection = () => {
    if (!activeSection) return;
    const summary = validateSectionAnswers(
      activeSection,
      answers,
      questionnaire.schema,
      currentStep.entryQuestionId
    );
    if (!summary.valid) {
      setFieldErrors(prev => ({ ...prev, ...summary.errorsByQuestionId }));
      setFieldWarnings(prev => ({ ...prev, ...summary.warningsByQuestionId }));
      return;
    }

    if (nextNavigation.action === 'end_early') {
      setEarlyTerminatedScreen({
        triggered: true,
        reason:
          nextNavigation.terminationReason ||
          flowState.earlyTermination?.reason ||
          'Screening rule concluded interview early.'
      });
      return;
    }

    if (nextNavigation.nextSectionIndex !== null) {
      setHistoryStack(prev => [
        ...prev,
        {
          sectionIndex: nextNavigation.nextSectionIndex!,
          entryQuestionId: nextNavigation.targetQuestionId || null
        }
      ]);
    }
  };

  const handlePrevSection = () => {
    if (earlyTerminatedScreen) {
      setEarlyTerminatedScreen(null);
      return;
    }
    setHistoryStack(prev => (prev.length > 1 ? prev.slice(0, -1) : prev));
  };

  const handleResetForm = () => {
    setAnswers({});
    setFieldErrors({});
    setFieldWarnings({});
    setEarlyTerminatedScreen(null);
    setHistoryStack([
      { sectionIndex: getFirstVisibleSectionIndex(questionnaire, {}), entryQuestionId: null }
    ]);
    setRecordId(crypto.randomUUID());
    startedAtRef.current = new Date().toISOString();
    setSubmitBanner(null);
    captureSilentGps();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitBanner(null);

    if (
      questionnaire.settings?.require_collector_name !== false &&
      !collectorName.trim() &&
      mode === 'collect'
    ) {
      setSubmitBanner({ type: 'error', message: 'Collector Name is required before submitting.' });
      return;
    }

    const fullValidation = validateFullSubmission(questionnaire.schema, answers);
    setFieldErrors(fullValidation.errorsByQuestionId);
    setFieldWarnings(fullValidation.warningsByQuestionId);

    if (!fullValidation.valid) {
      // Jump directly to first section in flow with an error
      const firstErrorSec = visibleSections.find(sec =>
        getVisibleQuestionsForSection(sec, answers, questionnaire.schema).some(
          q => fullValidation.errorsByQuestionId[q.id]?.length
        )
      );
      if (firstErrorSec) {
        const targetIdx = sectionsList.findIndex(s => s.id === firstErrorSec.id);
        if (targetIdx >= 0) {
          setEarlyTerminatedScreen(null);
          setHistoryStack([{ sectionIndex: targetIdx, entryQuestionId: null }]);
        }
      }
      setSubmitBanner({
        type: 'error',
        message: 'Please fix the highlighted validation errors before submitting.'
      });
      return;
    }

    const cleanedAnswers = stripHiddenAnswers(questionnaire.schema, answers);
    const isTerminatedEarly = Boolean(
      earlyTerminatedScreen?.triggered || flowState.earlyTermination?.triggered
    );
    const terminationReason =
      earlyTerminatedScreen?.reason || flowState.earlyTermination?.reason || null;

    if (mode === 'preview') {
      setSubmitBanner({
        type: 'success',
        message: isTerminatedEarly
          ? `Preview early termination passed cleanly (${terminationReason}). Skipped questions were exempted and cleared.`
          : 'Preview validation passed cleanly! Hidden and skipped answers were stripped automatically.'
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const submittedAt = new Date().toISOString();
      const startedMs = Date.parse(startedAtRef.current);
      const endedMs = Date.parse(submittedAt);
      const durationSeconds =
        !Number.isNaN(startedMs) && !Number.isNaN(endedMs)
          ? Math.max(1, Math.round((endedMs - startedMs) / 1000))
          : 1;

      // Also check if there is a standalone GPS question answer if silent GPS failed
      let finalLat = gpsCoords?.lat ?? null;
      let finalLng = gpsCoords?.lng ?? null;
      let finalAcc = gpsCoords?.accuracy ?? null;
      if (finalLat === null || finalLng === null) {
        for (const q of flowState.visibleQuestions) {
          if (q.type === 'gps' && cleanedAnswers[q.id]?.lat && cleanedAnswers[q.id]?.lng) {
            finalLat = cleanedAnswers[q.id].lat;
            finalLng = cleanedAnswers[q.id].lng;
            finalAcc = cleanedAnswers[q.id].accuracy ?? null;
            break;
          }
        }
      }

      const submission: StudioFormSubmission = {
        id: recordId,
        questionnaireId: questionnaire.id,
        projectId: questionnaire.projectId,
        submittedBy: currentUser?.id || null,
        collectorName: collectorName.trim() || 'Field Collector',
        answers: cleanedAnswers,
        startedAt: startedAtRef.current,
        submittedAt,
        durationSeconds,
        gpsLat: finalLat,
        gpsLng: finalLng,
        gpsAccuracyMeters: finalAcc,
        collectedOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
        syncedAt: null,
        reviewStatus: 'pending',
        terminatedEarly: isTerminatedEarly,
        terminationReason
      };

      const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (!isOnline) {
        await fieldOfflineSync.queueSubmission(submission);
        setSubmitBanner({
          type: 'offline',
          message:
            'Saved offline in IndexedDB with media blobs. It will upload automatically when back online.'
        });
        onSubmissionCompleted?.(submission, true);
        handleResetForm();
        return;
      }

      // Online flow: upload any local media blobs first, then compute flags & persist
      const uploadedBlobIds: string[] = [];
      const mediaUploadRes = await fieldOfflineSync.uploadLocalMediaReferences({
        projectId: questionnaire.projectId,
        recordId: submission.id,
        answers: submission.answers,
        uploadedTokenIds: uploadedBlobIds
      });

      if (mediaUploadRes.error) {
        // Fallback safely to offline queue instead of failing/losing data
        await fieldOfflineSync.queueSubmission(submission);
        setSubmitBanner({
          type: 'offline',
          message: `Connection interrupted during media upload (${mediaUploadRes.error}). Safely queued offline for retry.`
        });
        onSubmissionCompleted?.(submission, true);
        handleResetForm();
        return;
      }

      const readySubmission: StudioFormSubmission = {
        ...submission,
        answers: mediaUploadRes.resolvedAnswers,
        syncedAt: new Date().toISOString()
      };

      const flags = evaluateSubmissionQualityFlags({
        submission: readySubmission,
        questionnaire,
        existingSubmissions
      });

      const saveRes = await fieldStudioService.saveSubmissionWithFlags(readySubmission, flags);
      if (!saveRes.success || !saveRes.data) {
        // Save offline instead of dropping submission
        await fieldOfflineSync.queueSubmission({
          ...submission,
          answers: mediaUploadRes.resolvedAnswers
        });
        setSubmitBanner({
          type: 'offline',
          message: `Server save deferred (${saveRes.error || 'network'}). Safely queued offline for sync.`
        });
        onSubmissionCompleted?.(submission, true);
        handleResetForm();
        return;
      }

      // Clean up temporary Dexie media blobs only after confirmed DB save
      if (uploadedBlobIds.length > 0) {
        const { fieldOfflineDb } = await import('../../services/fieldOfflineDb');
        await fieldOfflineDb.mediaBlobs.bulkDelete(uploadedBlobIds);
      }

      setSubmitBanner({
        type: 'success',
        message:
          flags.length > 0
            ? `Submission saved & flagged with ${flags.length} quality check alert(s). Ready for next entry.`
            : isTerminatedEarly
              ? 'Early-terminated interview saved cleanly. Ready for next entry.'
              : 'Submission saved and verified cleanly! Ready for next entry.'
      });
      onSubmissionCompleted?.(saveRes.data, false);
      handleResetForm();
    } catch (err: any) {
      setSubmitBanner({
        type: 'error',
        message: err?.message || 'Unexpected error while saving submission.'
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const isForcedMobile = mode === 'preview' && previewFrame === 'mobile';

  const renderMultipleChoiceGrid = (q: QuestionnaireQuestion) => {
    const rows = q.gridRows || [];
    const cols = q.gridColumns || [];
    const gridObj: Record<string, string | string[]> =
      answers[q.id] && typeof answers[q.id] === 'object' && !Array.isArray(answers[q.id])
        ? answers[q.id]
        : {};
    const allowMultiple = Boolean(q.allowMultiplePerRow);
    const details = getGridValidationDetails(q, gridObj);
    const missingSet = new Set(details.missingRowIds);
    const duplicateColSet = new Set(details.duplicateColumns);
    const hasSubmittedErrors = Boolean(fieldErrors[q.id]?.length);

    if (rows.length === 0 || cols.length === 0) {
      return (
        <div className="p-3 rounded-lg border border-dashed border-slate-300 text-xs text-slate-500">
          Add at least one row and one column to this Multiple Choice Grid.
        </div>
      );
    }

    const toggleGridCell = (rowId: string, colLabel: string) => {
      const nextGrid = { ...gridObj };
      if (allowMultiple) {
        const prevArr = Array.isArray(nextGrid[rowId]) ? (nextGrid[rowId] as string[]) : [];
        const exists = prevArr.includes(colLabel);
        nextGrid[rowId] = exists ? prevArr.filter(c => c !== colLabel) : [...prevArr, colLabel];
      } else {
        nextGrid[rowId] = colLabel;
      }
      handleAnswerChange(q, nextGrid);
    };

    const isCellSelected = (rowId: string, colLabel: string): boolean => {
      const val = gridObj[rowId];
      if (Array.isArray(val)) return val.includes(colLabel);
      return val === colLabel;
    };

    return (
      <div className="space-y-2">
        {/* Desktop & Tablet Matrix Table */}
        {!isForcedMobile && (
          <div className="hidden sm:block overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10">
                <tr>
                  <th className="text-left px-3 py-2.5 font-semibold text-slate-700 min-w-[160px]">
                    Item
                  </th>
                  {cols.map((col, cIdx) => (
                    <th
                      key={cIdx}
                      className={`text-center px-2.5 py-2.5 font-semibold min-w-[84px] ${
                        hasSubmittedErrors && duplicateColSet.has(col)
                          ? 'text-rose-700 bg-rose-50'
                          : 'text-slate-700'
                      }`}
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rows.map((row, rIdx) => {
                  const rowMissing = hasSubmittedErrors && missingSet.has(row.id);
                  return (
                    <tr
                      key={row.id}
                      className={
                        rowMissing
                          ? 'bg-rose-50/70'
                          : rIdx % 2 === 1
                            ? 'bg-slate-50/60'
                            : 'bg-white'
                      }
                    >
                      <td className="px-3 py-2.5 font-medium text-slate-800">
                        {row.label}
                        {q.requireResponsePerRow && <span className="text-rose-600 ml-1">*</span>}
                      </td>
                      {cols.map((col, cIdx) => {
                        const checked = isCellSelected(row.id, col);
                        return (
                          <td key={cIdx} className="text-center p-1">
                            <label className="min-h-[40px] min-w-[40px] w-full flex items-center justify-center rounded hover:bg-primary/5 cursor-pointer">
                              <input
                                type={allowMultiple ? 'checkbox' : 'radio'}
                                name={`grid_${q.id}_${row.id}`}
                                checked={checked}
                                onChange={() => toggleGridCell(row.id, col)}
                                aria-label={`${row.label} — ${col}`}
                                className="h-4 w-4 text-primary focus:ring-primary cursor-pointer"
                              />
                            </label>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Mobile Stacked Cards View (also rendered in Mobile Preview Frame) */}
        <div className={isForcedMobile ? 'space-y-2.5' : 'sm:hidden space-y-2.5'}>
          {rows.map(row => {
            const rowMissing = hasSubmittedErrors && missingSet.has(row.id);
            return (
              <div
                key={row.id}
                className={`rounded-lg border p-3 space-y-2 ${
                  rowMissing ? 'border-rose-400 bg-rose-50/40' : 'border-slate-200 bg-white'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900">
                  {row.label}
                  {q.requireResponsePerRow && <span className="text-rose-600 ml-1">*</span>}
                </div>
                <div className="space-y-1.5">
                  {cols.map((col, cIdx) => {
                    const checked = isCellSelected(row.id, col);
                    return (
                      <label
                        key={cIdx}
                        className={`flex items-center gap-2.5 min-h-[40px] px-3 py-1.5 rounded-md border text-xs cursor-pointer transition-colors ${
                          checked
                            ? 'border-primary bg-primary/5 text-slate-900 font-semibold'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type={allowMultiple ? 'checkbox' : 'radio'}
                          name={`grid_mobile_${q.id}_${row.id}`}
                          checked={checked}
                          onChange={() => toggleGridCell(row.id, col)}
                          className="h-4 w-4 text-primary focus:ring-primary"
                        />
                        <span>{col}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderQuestionInput = (q: QuestionnaireQuestion) => {
    const val = answers[q.id];
    const hasError = Boolean(fieldErrors[q.id]?.length);
    const inputBaseClass = `w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary/30 ${
      hasError ? 'border-rose-400 focus:border-rose-500' : 'border-slate-300 focus:border-primary'
    }`;

    switch (q.type) {
      case 'short_text':
      case 'email':
      case 'phone':
        return (
          <input
            type={q.type === 'email' ? 'email' : q.type === 'phone' ? 'tel' : 'text'}
            value={val ?? ''}
            onChange={e => handleAnswerChange(q, e.target.value)}
            placeholder={
              q.placeholder ||
              (q.type === 'email'
                ? 'name@domain.org'
                : q.type === 'phone'
                  ? '+256 700 000000'
                  : 'Enter response...')
            }
            className={inputBaseClass}
          />
        );

      case 'long_text':
        return (
          <textarea
            rows={4}
            value={val ?? ''}
            onChange={e => handleAnswerChange(q, e.target.value)}
            placeholder={q.placeholder || 'Write detailed observation or response...'}
            className={`${inputBaseClass} min-h-[104px]`}
          />
        );

      case 'number':
      case 'decimal':
      case 'age':
      case 'year':
        return (
          <input
            type="number"
            inputMode={q.type === 'decimal' ? 'decimal' : 'numeric'}
            step={q.type === 'decimal' ? 'any' : '1'}
            min={q.validation?.min}
            max={q.validation?.max}
            value={val ?? ''}
            onChange={e => handleAnswerChange(q, e.target.value)}
            placeholder={
              q.placeholder ||
              (q.type === 'age' ? 'e.g., 34' : q.type === 'year' ? 'YYYY' : '0')
            }
            className={`${inputBaseClass} tabular-nums`}
          />
        );

      case 'date':
        return (
          <input
            type="date"
            value={val ?? ''}
            onChange={e => handleAnswerChange(q, e.target.value)}
            className={`${inputBaseClass} tabular-nums`}
          />
        );

      case 'single_choice': {
        const options = q.options && q.options.length > 0 ? q.options : ['Option 1', 'Option 2'];
        if (q.displayVariant === 'dropdown') {
          return (
            <select
              value={val ?? ''}
              onChange={e => handleAnswerChange(q, e.target.value)}
              className={inputBaseClass}
            >
              <option value="">Select an option...</option>
              {options.map(opt => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          );
        }
        return (
          <div className="space-y-2">
            {options.map(opt => {
              const selected = val === opt;
              return (
                <label
                  key={opt}
                  className={`flex items-center gap-3 min-h-[42px] px-3.5 py-2 rounded-lg border cursor-pointer transition-colors ${
                    selected
                      ? 'border-primary bg-primary/5 text-slate-900 font-medium'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name={`q_${q.id}`}
                    checked={selected}
                    onChange={() => handleAnswerChange(q, opt)}
                    className="h-4 w-4 text-primary focus:ring-primary"
                  />
                  <span className="text-sm">{opt}</span>
                </label>
              );
            })}
          </div>
        );
      }

      case 'multiple_choice': {
        const options = q.options && q.options.length > 0 ? q.options : ['Option 1', 'Option 2'];
        const selectedArr: string[] = Array.isArray(val) ? val : [];
        return (
          <div className="space-y-2">
            {options.map(opt => {
              const checked = selectedArr.includes(opt);
              return (
                <label
                  key={opt}
                  className={`flex items-center gap-3 min-h-[42px] px-3.5 py-2 rounded-lg border cursor-pointer transition-colors ${
                    checked
                      ? 'border-primary bg-primary/5 text-slate-900 font-medium'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={e => {
                      const next = e.target.checked
                        ? [...selectedArr, opt]
                        : selectedArr.filter(item => item !== opt);
                      handleAnswerChange(q, next);
                    }}
                    className="h-4 w-4 rounded text-primary focus:ring-primary"
                  />
                  <span className="text-sm">{opt}</span>
                </label>
              );
            })}
          </div>
        );
      }

      case 'multiple_choice_grid':
        return renderMultipleChoiceGrid(q);

      case 'rating': {
        const maxRating = Math.min(10, Math.max(3, q.ratingMax || 5));
        const currentRating = Number(val || 0);
        return (
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: maxRating }, (_, idx) => idx + 1).map(score => (
              <button
                key={score}
                type="button"
                onClick={() => handleAnswerChange(q, score)}
                className={`min-w-[44px] min-h-[44px] px-3 rounded-lg border text-sm font-semibold tabular-nums cursor-pointer transition-colors ${
                  currentRating === score
                    ? 'bg-primary text-white border-primary'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {score}
              </button>
            ))}
          </div>
        );
      }

      case 'gps': {
        const gpsVal = val as GpsCoordinateAnswer | undefined;
        return (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-700 tabular-nums">
              {gpsVal ? (
                <span>
                  Lat: <strong>{gpsVal.lat}</strong>, Lng: <strong>{gpsVal.lng}</strong>
                  {gpsVal.accuracy ? ` (±${gpsVal.accuracy}m)` : ''}
                </span>
              ) : (
                <span className="text-slate-500">No GPS coordinates captured yet.</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                if (mode === 'preview') {
                  handleAnswerChange(q, {
                    lat: 0.347596,
                    lng: 32.58252,
                    accuracy: 12,
                    capturedAt: new Date().toISOString()
                  });
                  return;
                }
                if (typeof navigator !== 'undefined' && navigator.geolocation) {
                  navigator.geolocation.getCurrentPosition(pos => {
                    handleAnswerChange(q, {
                      lat: Number(pos.coords.latitude.toFixed(6)),
                      lng: Number(pos.coords.longitude.toFixed(6)),
                      accuracy: Math.round(pos.coords.accuracy),
                      capturedAt: new Date().toISOString()
                    });
                  });
                }
              }}
              className="min-h-[38px] px-3 py-1.5 rounded-md bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-semibold cursor-pointer"
            >
              {gpsVal ? 'Re-capture GPS' : 'Capture Coordinates'}
            </button>
          </div>
        );
      }

      case 'image':
        return (
          <FieldPhotoCapture
            ownerRecordId={recordId}
            value={val}
            onChange={urls => handleAnswerChange(q, urls)}
            multiple={true}
            disabled={mode === 'preview'}
          />
        );

      case 'audio':
        return (
          <AudioRecorderControl
            ownerRecordId={recordId}
            value={val}
            onChange={token => handleAnswerChange(q, token)}
            disabled={mode === 'preview'}
          />
        );

      default:
        return null;
    }
  };

  const containerClass =
    mode === 'preview' && previewFrame === 'mobile'
      ? 'max-w-[390px] mx-auto border-[6px] border-slate-900 rounded-[28px] bg-white shadow-xl overflow-hidden'
      : 'max-w-2xl mx-auto bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden';

  const hasNextStep = nextNavigation.action === 'end_early' || nextNavigation.nextSectionIndex !== null;

  return (
    <div className={containerClass}>
      {/* Form Header */}
      <div className="px-5 py-4 border-b border-slate-200 bg-slate-50">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>{mode === 'preview' ? 'Interactive Preview' : 'Field Collection'}</span>
              {earlyTerminatedScreen ? (
                <>
                  <span>·</span>
                  <span className="text-amber-700">Early Conclusion</span>
                </>
              ) : (
                visibleSections.length > 0 && (
                  <>
                    <span>·</span>
                    <span className="tabular-nums">
                      Section {activeVisibleStepIdx + 1} of {visibleSections.length}
                    </span>
                  </>
                )
              )}
            </div>
            <h2 className="text-lg font-bold text-slate-900 mt-0.5">{questionnaire.title}</h2>
            {questionnaire.description && (
              <p className="text-xs text-slate-600 mt-1">{questionnaire.description}</p>
            )}
          </div>
          {mode === 'collect' && onExitCollector && (
            <button
              type="button"
              onClick={onExitCollector}
              className="text-xs text-slate-600 hover:text-slate-900 px-2.5 py-1 rounded border border-slate-300 bg-white cursor-pointer"
            >
              Exit
            </button>
          )}
        </div>

        {/* Silent GPS & Timing Bar */}
        {mode === 'collect' && (
          <div className="mt-3 pt-2.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <div className="flex items-center gap-2">
              {questionnaire.settings?.capture_gps ? (
                gpsStatus === 'captured' && gpsCoords ? (
                  <span className="text-emerald-700 font-medium tabular-nums">
                    GPS Locked ({gpsCoords.lat}, {gpsCoords.lng} · ±{gpsCoords.accuracy ?? '?'}m)
                  </span>
                ) : gpsStatus === 'acquiring' ? (
                  <span className="text-amber-700">Acquiring GPS location...</span>
                ) : (
                  <span className="text-slate-500">
                    GPS unavailable{' '}
                    <button
                      type="button"
                      onClick={captureSilentGps}
                      className="underline text-primary ml-1 cursor-pointer"
                    >
                      Retry
                    </button>
                  </span>
                )
              ) : (
                <span className="text-slate-500">GPS capture optional</span>
              )}
            </div>
            <div className="tabular-nums text-slate-500">
              Record #{recordId.slice(0, 8)}
            </div>
          </div>
        )}

        {/* Section Progress Bar */}
        {(visibleSections.length > 1 || earlyTerminatedScreen) && (
          <div className="mt-3 h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-200"
              style={{
                width: earlyTerminatedScreen
                  ? '100%'
                  : `${Math.round(((activeVisibleStepIdx + 1) / Math.max(1, visibleSections.length)) * 100)}%`
              }}
            />
          </div>
        )}
      </div>

      {/* Submission Banner */}
      {submitBanner && (
        <div
          className={`mx-5 mt-4 p-3 rounded-lg border text-xs font-medium ${
            submitBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : submitBanner.type === 'offline'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {submitBanner.message}
        </div>
      )}

      <form onSubmit={handleSubmit} className="p-5 space-y-5">
        {earlyTerminatedScreen ? (
          /* Dignified Early-Termination Review & Save Screen */
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 space-y-3 text-center">
            <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
              Routing Rule Triggered
            </div>
            <h3 className="text-lg font-bold text-slate-900">
              Interview Concluded Early
            </h3>
            <p className="text-xs text-slate-700 max-w-md mx-auto">
              Reason: <strong className="text-slate-900">{earlyTerminatedScreen.reason}</strong>
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              Subsequent sections have been automatically skipped and exempted from required checks.
              Your recorded responses and location audit data are ready to save, or you can go back to review your answer.
            </p>
          </div>
        ) : (
          <>
            {/* Collector Identity on first visited section in collection mode */}
            {mode === 'collect' && historyStack.length === 1 && (
              <div className="pb-4 border-b border-slate-200">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Collector / Enumerator Name{' '}
                  {questionnaire.settings?.require_collector_name !== false && (
                    <span className="text-rose-600">*</span>
                  )}
                </label>
                <input
                  type="text"
                  value={collectorName}
                  onChange={e => setCollectorName(e.target.value)}
                  placeholder="Enter field collector full name"
                  className="w-full min-h-[40px] px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                />
              </div>
            )}

            {activeSection ? (
              <div className="space-y-4">
                <div className="pb-2 border-b border-slate-100">
                  <h3 className="text-base font-semibold text-slate-900">{activeSection.title}</h3>
                  {activeSection.description && (
                    <p className="text-xs text-slate-500 mt-0.5">{activeSection.description}</p>
                  )}
                </div>

                {visibleQuestions.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                    No visible questions in this section (hidden by skip logic or empty).
                  </div>
                ) : (
                  visibleQuestions.map((q, idx) => {
                    const errs = fieldErrors[q.id] || [];
                    const warns = fieldWarnings[q.id] || [];
                    return (
                      <div key={q.id} className="space-y-1.5">
                        <label className="block text-sm font-medium text-slate-800">
                          <span className="text-slate-400 text-xs mr-1.5 tabular-nums">
                            {idx + 1}.
                          </span>
                          {q.label}
                          {q.required && <span className="text-rose-600 ml-1">*</span>}
                        </label>
                        {q.helperText && (
                          <p className="text-xs text-slate-500">{q.helperText}</p>
                        )}
                        {renderQuestionInput(q)}
                        {errs.map((errText, eIdx) => (
                          <p key={eIdx} className="text-xs font-medium text-rose-600">
                            {errText}
                          </p>
                        ))}
                        {warns.map((warnText, wIdx) => (
                          <p
                            key={wIdx}
                            className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded px-2.5 py-1"
                          >
                            {warnText}
                          </p>
                        ))}
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
              <div className="py-10 text-center text-sm text-slate-500">
                Add at least one section and question to start collecting data.
              </div>
            )}
          </>
        )}

        {/* Navigation & Submit Footer */}
        {(visibleSections.length > 0 || earlyTerminatedScreen) && (
          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              {(historyStack.length > 1 || earlyTerminatedScreen) && (
                <Button type="button" variant="secondary" onClick={handlePrevSection}>
                  Back
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              {!earlyTerminatedScreen && hasNextStep ? (
                <Button type="button" variant="primary" onClick={handleNextSection}>
                  {nextNavigation.action === 'end_early'
                    ? 'Continue to Finish'
                    : 'Next Section'}
                </Button>
              ) : (
                <Button type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting
                    ? 'Saving...'
                    : mode === 'preview'
                      ? earlyTerminatedScreen
                        ? 'Test Early Submit'
                        : 'Test Validation & Submit'
                      : typeof navigator !== 'undefined' && !navigator.onLine
                        ? 'Save Offline to Queue'
                        : earlyTerminatedScreen
                          ? 'Submit Early Response'
                          : 'Submit Response'}
                </Button>
              )}
            </div>
          </div>
        )}
      </form>
    </div>
  );
};
