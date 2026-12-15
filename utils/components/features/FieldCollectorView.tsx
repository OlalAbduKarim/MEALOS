import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  GpsCoordinateAnswer,
  Questionnaire,
  QuestionnaireQuestion,
  StudioFormSubmission
} from '../../types';
import {
  evaluateSubmissionQualityFlags,
  getVisibleQuestionsForSection,
  getVisibleSections,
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
  const [currentSectionIdx, setCurrentSectionIdx] = useState<number>(0);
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
    captureSilentGps();
  }, [questionnaire.id, mode]);

  const visibleSections = useMemo(
    () => getVisibleSections(questionnaire.schema, answers),
    [questionnaire.schema, answers]
  );

  useEffect(() => {
    if (currentSectionIdx >= visibleSections.length && visibleSections.length > 0) {
      setCurrentSectionIdx(visibleSections.length - 1);
    }
  }, [visibleSections.length, currentSectionIdx]);

  const activeSection = visibleSections[currentSectionIdx] || null;
  const visibleQuestions = useMemo(
    () => (activeSection ? getVisibleQuestionsForSection(activeSection, answers) : []),
    [activeSection, answers]
  );

  const handleAnswerChange = (question: QuestionnaireQuestion, nextValue: any) => {
    const updatedAnswers = { ...answers, [question.id]: nextValue };
    setAnswers(updatedAnswers);

    const validation = validateQuestionAnswer(question, nextValue, updatedAnswers, questionnaire.schema);
    setFieldErrors(prev => {
      const next = { ...prev };
      if (validation.errors.length > 0) next[question.id] = validation.errors;
      else delete next[question.id];
      return next;
    });
    setFieldWarnings(prev => {
      const next = { ...prev };
      if (validation.warnings.length > 0) next[question.id] = validation.warnings;
      else delete next[question.id];
      return next;
    });
  };

  const handleNextSection = () => {
    if (!activeSection) return;
    const summary = validateSectionAnswers(activeSection, answers, questionnaire.schema);
    if (!summary.valid) {
      setFieldErrors(prev => ({ ...prev, ...summary.errorsByQuestionId }));
      setFieldWarnings(prev => ({ ...prev, ...summary.warningsByQuestionId }));
      return;
    }
    setCurrentSectionIdx(idx => Math.min(visibleSections.length - 1, idx + 1));
  };

  const handlePrevSection = () => {
    setCurrentSectionIdx(idx => Math.max(0, idx - 1));
  };

  const handleResetForm = () => {
    setAnswers({});
    setFieldErrors({});
    setFieldWarnings({});
    setCurrentSectionIdx(0);
    setRecordId(crypto.randomUUID());
    startedAtRef.current = new Date().toISOString();
    setSubmitBanner(null);
    captureSilentGps();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitBanner(null);

    if (questionnaire.settings?.require_collector_name !== false && !collectorName.trim() && mode === 'collect') {
      setSubmitBanner({ type: 'error', message: 'Collector Name is required before submitting.' });
      return;
    }

    const fullValidation = validateFullSubmission(questionnaire.schema, answers);
    setFieldErrors(fullValidation.errorsByQuestionId);
    setFieldWarnings(fullValidation.warningsByQuestionId);

    if (!fullValidation.valid) {
      // Jump directly to first section with an error
      const firstErrIdx = visibleSections.findIndex(sec =>
        getVisibleQuestionsForSection(sec, answers).some(q => fullValidation.errorsByQuestionId[q.id]?.length)
      );
      if (firstErrIdx >= 0) setCurrentSectionIdx(firstErrIdx);
      setSubmitBanner({
        type: 'error',
        message: 'Please fix the highlighted validation errors before submitting.'
      });
      return;
    }

    const cleanedAnswers = stripHiddenAnswers(questionnaire.schema, answers);

    if (mode === 'preview') {
      setSubmitBanner({
        type: 'success',
        message: 'Preview validation passed cleanly! Hidden conditional answers were stripped automatically.'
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
        const allQs = visibleSections.flatMap(s => s.questions);
        for (const q of allQs) {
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
        reviewStatus: 'pending'
      };

      const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (!isOnline) {
        await fieldOfflineSync.queueSubmission(submission);
        setSubmitBanner({
          type: 'offline',
          message: 'Saved offline in IndexedDB with media blobs. It will upload automatically when back online.'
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
        await fieldOfflineSync.queueSubmission({ ...submission, answers: mediaUploadRes.resolvedAnswers });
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
            placeholder={q.placeholder || (q.type === 'email' ? 'name@domain.org' : q.type === 'phone' ? '+256 700 000000' : 'Enter response...')}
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

  return (
    <div className={containerClass}>
      {/* Form Header */}
      <div className="px-5 py-4 border-b border-slate-200 bg-slate-50">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>{mode === 'preview' ? 'Interactive Preview' : 'Field Collection'}</span>
              {visibleSections.length > 0 && (
                <>
                  <span>·</span>
                  <span className="tabular-nums">
                    Section {currentSectionIdx + 1} of {visibleSections.length}
                  </span>
                </>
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
        {visibleSections.length > 1 && (
          <div className="mt-3 h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-200"
              style={{
                width: `${Math.round(((currentSectionIdx + 1) / visibleSections.length) * 100)}%`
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
        {/* Collector Identity on first section in collection mode */}
        {mode === 'collect' && currentSectionIdx === 0 && (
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
                      <span className="text-slate-400 text-xs mr-1.5 tabular-nums">{idx + 1}.</span>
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
                      <p key={wIdx} className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded px-2.5 py-1">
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

        {/* Navigation & Submit Footer */}
        {visibleSections.length > 0 && (
          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              {currentSectionIdx > 0 && (
                <Button type="button" variant="secondary" onClick={handlePrevSection}>
                  Previous Section
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              {currentSectionIdx < visibleSections.length - 1 ? (
                <Button type="button" variant="primary" onClick={handleNextSection}>
                  Next Section
                </Button>
              ) : (
                <Button type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting
                    ? 'Saving...'
                    : mode === 'preview'
                      ? 'Test Validation & Submit'
                      : typeof navigator !== 'undefined' && !navigator.onLine
                        ? 'Save Offline to Queue'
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
