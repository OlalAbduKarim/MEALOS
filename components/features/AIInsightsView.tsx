import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
  Project,
  Organisation,
  Indicator,
  DataPoint,
  TheoryOfChangeFramework,
  LogFrameFramework,
  ResultsChainFramework,
  SuccessStory,
  LessonLearned,
  FeatureViewType,
  Dataset,
  DatasetRow,
  DatasetAnomaly,
  ReportingPeriod,
  IndicatorEntry,
  RiskItem,
  Evaluation
} from '../../types';
import Button from '../ui/Button';
import Card from '../ui/Card';
import SafeMarkdownRenderer from '../ui/SafeMarkdownRenderer';
import {
  SparklesIcon,
  LightBulbIcon,
  ChartBarIcon,
  DocumentReportIcon,
  DownloadIcon,
  CheckIcon
} from '../../constants';
import { mealApiClient } from '../../services/apiClient';
import { aiClient, AiGenerationResult, AiProjectContextPayload } from '../../services/aiClient';
import { calculateIndicatorMetrics } from '../../utils/mneUtils';
import {
  computeDatasetSidePanelStats,
  parseNumericValue,
  resolveDatasetRowsWithFormulas
} from '../../utils/datasetAnalytics';
import {
  computeDescriptiveStats,
  computeOneWayAnova,
  computePairedTTest,
  computePearsonCorrelation
} from '../../utils/statisticsEngine';

interface AIInsightsViewProps {
  activeProject: Project | null;
  organisation?: Organisation | null;
  projectIndicators: Indicator[];
  dataPoints?: DataPoint[];
  theoryOfChange?: TheoryOfChangeFramework | null;
  logFrame?: LogFrameFramework | null;
  resultsChain?: ResultsChainFramework | null;
  successStories?: SuccessStory[];
  lessonsLearned?: LessonLearned[];
  onNavigateView?: (view: FeatureViewType | null) => void;
}

type AiWorkspaceMode = 'insights' | 'explain_analysis' | 'donor_report';

interface LoadedDatasetBundle {
  dataset: Dataset;
  rows: DatasetRow[];
  anomalies: DatasetAnomaly[];
}

const AIInsightsView: React.FC<AIInsightsViewProps> = ({
  activeProject,
  organisation = null,
  projectIndicators = [],
  dataPoints = [],
  theoryOfChange = null,
  logFrame = null,
  resultsChain = null,
  successStories = [],
  lessonsLearned = [],
  onNavigateView
}) => {
  const [activeMode, setActiveMode] = useState<AiWorkspaceMode>('insights');
  const [resultsByMode, setResultsByMode] = useState<Partial<Record<AiWorkspaceMode, AiGenerationResult>>>({});
  const [loadingMode, setLoadingMode] = useState<AiWorkspaceMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedMode, setCopiedMode] = useState<AiWorkspaceMode | null>(null);

  // Project live data loaded from Supabase for thorough grounding
  const [isHydratingData, setIsHydratingData] = useState(false);
  const [datasetBundles, setDatasetBundles] = useState<LoadedDatasetBundle[]>([]);
  const [reportingPeriods, setReportingPeriods] = useState<ReportingPeriod[]>([]);
  const [indicatorEntries, setIndicatorEntries] = useState<IndicatorEntry[]>([]);
  const [risks, setRisks] = useState<RiskItem[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);

  // User options for each mode
  const [insightsFocus, setInsightsFocus] = useState<string>('Overall Project Performance, Risks & Data Quality');
  const [analysisTargetId, setAnalysisTargetId] = useState<string>('auto');
  const [donorName, setDonorName] = useState<string>('');
  const [reportPeriodLabel, setReportPeriodLabel] = useState<string>('Current Reporting Period');
  const [reportTone, setReportTone] = useState<string>('Formal Institutional Donor Narrative');
  const [reportCustomNotes, setReportCustomNotes] = useState<string>('');

  const hydrateProjectWorkspaceData = useCallback(async () => {
    if (!activeProject?.id) {
      setDatasetBundles([]);
      setReportingPeriods([]);
      setIndicatorEntries([]);
      setRisks([]);
      setEvaluations([]);
      return;
    }

    setIsHydratingData(true);
    try {
      const indicatorIds = projectIndicators.map((i) => i.id);
      const [dsRes, perRes, entRes, riskRes, evalRes] = await Promise.all([
        mealApiClient.getDatasets(activeProject.id),
        mealApiClient.getReportingPeriods(activeProject.id),
        indicatorIds.length > 0
          ? mealApiClient.getIndicatorEntries(indicatorIds)
          : Promise.resolve({ success: true, data: [] as IndicatorEntry[] }),
        mealApiClient.getRiskItems(activeProject.id),
        mealApiClient.getEvaluations(activeProject.id)
      ]);

      const datasets = dsRes.success && dsRes.data ? dsRes.data.slice(0, 5) : [];
      const bundles: LoadedDatasetBundle[] = await Promise.all(
        datasets.map(async (dataset) => {
          const [rowsRes, anomRes] = await Promise.all([
            mealApiClient.getDatasetRows(dataset.id, 1000),
            mealApiClient.getDatasetAnomalies(dataset.id, 'open')
          ]);
          return {
            dataset,
            rows: rowsRes.success && rowsRes.data ? rowsRes.data : [],
            anomalies: anomRes.success && anomRes.data ? anomRes.data : []
          };
        })
      );

      setDatasetBundles(bundles);
      const sortedPeriods =
        perRes.success && perRes.data
          ? [...perRes.data].sort((a, b) => a.sortOrder - b.sortOrder)
          : [];
      setReportingPeriods(sortedPeriods);
      if (sortedPeriods.length > 0) {
        setReportPeriodLabel(sortedPeriods[sortedPeriods.length - 1].name);
      }
      setIndicatorEntries(entRes.success && entRes.data ? entRes.data : []);
      setRisks(riskRes.success && riskRes.data ? riskRes.data : []);
      setEvaluations(evalRes.success && evalRes.data ? evalRes.data : []);
    } catch (e) {
      console.warn('[AIInsightsView] Supplementary project hydration notice:', e);
    } finally {
      setIsHydratingData(false);
    }
  }, [activeProject?.id, projectIndicators]);

  useEffect(() => {
    setResultsByMode({});
    setError(null);
    hydrateProjectWorkspaceData();
  }, [hydrateProjectWorkspaceData]);

  const totalDatasetRows = useMemo(
    () => datasetBundles.reduce((sum, b) => sum + b.rows.length, 0),
    [datasetBundles]
  );

  const openAnomalies = useMemo(
    () => datasetBundles.flatMap((b) => b.anomalies.filter((a) => a.status === 'open')),
    [datasetBundles]
  );

  const buildProjectContextPayload = useCallback((): AiProjectContextPayload | null => {
    if (!activeProject) return null;

    const indicatorMap = new Map<string, Indicator>(projectIndicators.map((i) => [i.id, i]));
    const periodMap = new Map<string, ReportingPeriod>(reportingPeriods.map((p) => [p.id, p]));

    const enrichedIndicators = projectIndicators.map((ind) => {
      const points = dataPoints
        .filter((dp) => dp.indicatorId === ind.id)
        .sort((a, b) => new Date(b.collectionDate).getTime() - new Date(a.collectionDate).getTime());
      const latestDp = points[0];
      const latestEntry = indicatorEntries
        .filter((e) => e.indicatorId === ind.id && e.actualValue !== null && e.actualValue !== undefined)
        .slice(-1)[0];

      const effectiveActual =
        latestDp?.actualValue !== undefined
          ? latestDp.actualValue
          : latestEntry?.actualValue !== undefined
          ? latestEntry.actualValue
          : undefined;

      const metricInput =
        effectiveActual !== undefined
          ? ({ actualValue: effectiveActual } as DataPoint)
          : undefined;
      const metrics = calculateIndicatorMetrics(ind, metricInput);

      return {
        id: ind.id,
        name: ind.name,
        code: ind.code,
        category: ind.frameworkLevel || ind.sector,
        dataType: ind.dataType,
        unit: ind.unitOfMeasure || ind.unit,
        baseline: ind.baselineValue ?? null,
        target: ind.targetValue,
        latestActual: effectiveActual ?? null,
        achievementPct: metrics.achievementPercentage ?? null,
        status: metrics.status,
        frequency: ind.frequency
      };
    });

    const datasetsSummary = datasetBundles.map(({ dataset, rows, anomalies }) => {
      const sideStats = computeDatasetSidePanelStats(rows, dataset.columnsSchema, anomalies);
      const colSummaries = sideStats.columns.slice(0, 12).map((colStat) => {
        if (colStat.kind === 'numeric') {
          return {
            label: colStat.label,
            type: colStat.schemaType,
            statsSummary: `n=${colStat.validCount}, missing=${colStat.missingCount}, mean=${colStat.mean?.toFixed(2) ?? 'N/A'}, median=${colStat.median?.toFixed(2) ?? 'N/A'}, sd=${colStat.stdDev?.toFixed(2) ?? 'N/A'}, min=${colStat.min ?? 'N/A'}, max=${colStat.max ?? 'N/A'}, outliers=${colStat.outlierCount}`
          };
        }
        if (colStat.kind === 'categorical') {
          const top = colStat.categories.slice(0, 3).map((c) => `${c.label} (${c.count})`).join(', ');
          return {
            label: colStat.label,
            type: colStat.schemaType,
            statsSummary: `unique=${colStat.uniqueCount}, missing=${colStat.missingCount}, top=[${top}]`
          };
        }
        return {
          label: colStat.label,
          type: colStat.schemaType,
          statsSummary: `valid=${colStat.validCount}, missing=${colStat.missingCount}`
        };
      });

      return {
        id: dataset.id,
        name: dataset.name,
        rowCount: sideStats.overview.totalRows,
        columnCount: sideStats.overview.totalColumns,
        completenessPct: Number(sideStats.overview.completenessPct.toFixed(1)),
        columns: colSummaries
      };
    });

    return {
      organisation: organisation
        ? {
            id: organisation.id,
            name: organisation.name,
            sector: organisation.sector,
            country: organisation.country,
            currency: organisation.currency
          }
        : null,
      project: {
        id: activeProject.id,
        organisationId: activeProject.organisationId,
        name: activeProject.name,
        description: activeProject.description,
        country: activeProject.location,
        sector: activeProject.sector,
        status: activeProject.status,
        startDate: activeProject.startDate,
        endDate: activeProject.endDate,
        budget: activeProject.budget
      },
      indicators: enrichedIndicators,
      dataPoints: dataPoints
        .slice(-50)
        .reverse()
        .map((dp) => ({
          indicatorId: dp.indicatorId,
          indicatorName: indicatorMap.get(dp.indicatorId)?.name,
          date: dp.collectionDate,
          actualValue: dp.actualValue,
          status: dp.verificationStatus,
          notes: dp.notes
        })),
      reportingPeriods: reportingPeriods.map((p) => ({
        id: p.id,
        name: p.name,
        startDate: p.startDate,
        endDate: p.endDate
      })),
      indicatorEntries: indicatorEntries.slice(0, 100).map((e) => ({
        indicatorId: e.indicatorId,
        indicatorName: indicatorMap.get(e.indicatorId)?.name,
        periodName: periodMap.get(e.reportingPeriodId)?.name,
        actualValue: e.actualValue,
        status: e.status,
        notes: e.notes
      })),
      datasetsSummary,
      anomaliesSummary:
        openAnomalies.length > 0
          ? {
              openCount: openAnomalies.length,
              criticalCount: openAnomalies.filter((a) => a.severity === 'critical').length,
              warningCount: openAnomalies.filter((a) => a.severity === 'warning').length,
              samples: openAnomalies.slice(0, 12).map((a) => ({
                columnKey: a.columnKey,
                anomalyType: a.anomalyType,
                severity: a.severity,
                message: a.message
              }))
            }
          : null,
      risks: risks.map((r) => ({
        title: r.title,
        category: r.category,
        rating: r.rating,
        status: r.status,
        mitigation: r.mitigation
      })),
      evaluations: evaluations.map((ev) => ({
        title: ev.title,
        type: ev.type,
        status: ev.status,
        keyFindings: ev.keyFindings,
        recommendations: ev.recommendations || []
      })),
      theoryOfChange: theoryOfChange
        ? {
            inputs: theoryOfChange.inputs,
            activities: theoryOfChange.activities,
            outputs: theoryOfChange.outputs,
            outcomes: theoryOfChange.outcomes,
            impact: theoryOfChange.impact,
            assumptions: theoryOfChange.assumptions
          }
        : null,
      logFrame: logFrame
        ? {
            goal: logFrame.goal,
            outcomes: logFrame.outcomes,
            outputs: logFrame.outputs,
            activities: logFrame.activities
          }
        : null,
      resultsChain: resultsChain
        ? {
            inputs: resultsChain.inputs,
            activities: resultsChain.activities,
            outputs: resultsChain.outputs,
            shortTermOutcomes: resultsChain.shortTermOutcomes,
            mediumTermOutcomes: resultsChain.mediumTermOutcomes,
            longTermImpact: resultsChain.longTermImpact
          }
        : null,
      successStories: successStories.map((s) => ({
        title: s.title,
        narrative: s.narrative,
        dateAdded: s.dateAdded
      })),
      lessonsLearned: lessonsLearned.map((l) => ({
        title: l.title,
        category: l.category,
        description: l.description,
        dateDocumented: l.dateDocumented
      }))
    };
  }, [
    activeProject,
    organisation,
    projectIndicators,
    dataPoints,
    reportingPeriods,
    indicatorEntries,
    datasetBundles,
    openAnomalies,
    risks,
    evaluations,
    theoryOfChange,
    logFrame,
    resultsChain,
    successStories,
    lessonsLearned
  ]);

  const buildLiveStatisticalSnapshot = useCallback(() => {
    const targetBundle =
      analysisTargetId !== 'auto' && analysisTargetId !== 'periods'
        ? datasetBundles.find((b) => b.dataset.id === analysisTargetId)
        : datasetBundles[0];

    const statsPayload: Record<string, unknown> = {};
    let sourceLabel = 'Project M&E Data';

    if (analysisTargetId !== 'periods' && targetBundle) {
      const { dataset, rows } = targetBundle;
      sourceLabel = `Data Sheet: ${dataset.name}`;
      const resolvedRows = resolveDatasetRowsWithFormulas(rows, dataset.columnsSchema);
      const numericCols = dataset.columnsSchema.filter((col) => {
        if (col.type === 'number') return true;
        const vals = resolvedRows
          .slice(0, 50)
          .map((r) => parseNumericValue(r.rowData?.[col.key]))
          .filter((v) => v !== null);
        return vals.length >= 2;
      });
      const groupCols = dataset.columnsSchema.filter((col) => col.type !== 'number');

      statsPayload.datasetOverview = {
        datasetName: dataset.name,
        rowCount: resolvedRows.length,
        columnCount: dataset.columnsSchema.length
      };

      statsPayload.descriptiveStatisticsByColumn = numericCols.slice(0, 8).map((col) => {
        const rawVals = resolvedRows.map((r) => parseNumericValue(r.rowData?.[col.key]));
        return {
          column: col.label,
          ...computeDescriptiveStats(rawVals, resolvedRows.length)
        };
      });

      if (numericCols.length >= 2) {
        const colA = numericCols[0];
        const colB = numericCols[1];
        const pairs: Array<{ before: number; after: number }> = [];
        const xyPairs: Array<{ x: number; y: number }> = [];
        for (const r of resolvedRows) {
          const a = parseNumericValue(r.rowData?.[colA.key]);
          const b = parseNumericValue(r.rowData?.[colB.key]);
          if (a !== null && b !== null) {
            pairs.push({ before: a, after: b });
            xyPairs.push({ x: a, y: b });
          }
        }
        if (pairs.length >= 2) {
          statsPayload.pairedComparison = {
            seriesA: colA.label,
            seriesB: colB.label,
            ...computePairedTTest(pairs, colA.label, colB.label)
          };
        }
        if (xyPairs.length >= 3) {
          statsPayload.pearsonCorrelation = {
            seriesX: colA.label,
            seriesY: colB.label,
            ...computePearsonCorrelation(xyPairs, colA.label, colB.label)
          };
        }
      }

      if (groupCols.length >= 1 && numericCols.length >= 1) {
        const gCol = groupCols[0];
        const mCol = numericCols[0];
        const groupMap = new Map<string, number[]>();
        for (const r of resolvedRows) {
          const val = parseNumericValue(r.rowData?.[mCol.key]);
          if (val === null) continue;
          const gVal = String(r.rowData?.[gCol.key] ?? '').trim() || '(Blank)';
          const arr = groupMap.get(gVal) || [];
          arr.push(val);
          groupMap.set(gVal, arr);
        }
        const groups = Array.from(groupMap.entries())
          .map(([label, values]) => ({ label, values }))
          .filter((g) => g.values.length >= 2);
        if (groups.length >= 2) {
          statsPayload.groupComparisonAnova = {
            groupedBy: gCol.label,
            metric: mCol.label,
            ...computeOneWayAnova(groups)
          };
        }
      }
    }

    if (reportingPeriods.length > 0 && projectIndicators.length > 0) {
      if (analysisTargetId === 'periods' || !targetBundle) {
        sourceLabel = 'Reporting Periods & Indicator Performance';
      }
      statsPayload.reportingPeriodsSummary = reportingPeriods.map((p) => {
        const periodVals = indicatorEntries
          .filter((e) => e.reportingPeriodId === p.id && typeof e.actualValue === 'number')
          .map((e) => e.actualValue as number);
        return {
          periodName: p.name,
          ...computeDescriptiveStats(periodVals, projectIndicators.length)
        };
      });
      if (reportingPeriods.length >= 2) {
        const firstP = reportingPeriods[0];
        const lastP = reportingPeriods[reportingPeriods.length - 1];
        const pairs: Array<{ before: number; after: number }> = [];
        for (const ind of projectIndicators) {
          const a = indicatorEntries.find(
            (e) => e.indicatorId === ind.id && e.reportingPeriodId === firstP.id
          )?.actualValue;
          const b = indicatorEntries.find(
            (e) => e.indicatorId === ind.id && e.reportingPeriodId === lastP.id
          )?.actualValue;
          if (typeof a === 'number' && typeof b === 'number') {
            pairs.push({ before: a, after: b });
          }
        }
        if (pairs.length >= 2) {
          statsPayload.periodOverPeriodPairedTest = computePairedTTest(pairs, firstP.name, lastP.name);
        }
      }
    }

    if (Object.keys(statsPayload).length === 0 && projectIndicators.length > 0) {
      // Fallback to indicator targets/actuals snapshot if no sheets or periods exist yet
      const numericActuals = dataPoints
        .map((dp) => parseNumericValue(dp.actualValue))
        .filter((v): v is number => v !== null);
      if (numericActuals.length > 0) {
        sourceLabel = 'Indicator Data Points';
        statsPayload.indicatorDataPointsDescriptive = computeDescriptiveStats(numericActuals, dataPoints.length);
      }
      statsPayload.indicatorTargetsOverview = projectIndicators.map((ind) => {
        const latest = dataPoints
          .filter((dp) => dp.indicatorId === ind.id)
          .sort((a, b) => new Date(b.collectionDate).getTime() - new Date(a.collectionDate).getTime())[0];
        const m = calculateIndicatorMetrics(ind, latest);
        return {
          indicator: ind.name,
          baseline: ind.baselineValue ?? null,
          target: ind.targetValue,
          latestActual: latest?.actualValue ?? null,
          achievementPct: m.achievementPercentage ?? null,
          status: m.status
        };
      });
    }

    return { sourceLabel, statsPayload };
  }, [analysisTargetId, datasetBundles, reportingPeriods, projectIndicators, indicatorEntries, dataPoints]);

  const handleGenerateInsights = useCallback(async () => {
    const payload = buildProjectContextPayload();
    if (!payload) return;
    setActiveMode('insights');
    setLoadingMode('insights');
    setError(null);
    payload.focusArea = insightsFocus;

    const res = await aiClient.generateProjectInsights(payload);
    setLoadingMode(null);
    if (!res.success || !res.data) {
      setError(res.error || 'Failed to generate project insights.');
      return;
    }
    setResultsByMode((prev) => ({ ...prev, insights: res.data }));
  }, [buildProjectContextPayload, insightsFocus]);

  const handleExplainAnalysis = useCallback(async () => {
    if (!activeProject) return;
    setActiveMode('explain_analysis');
    const { sourceLabel, statsPayload } = buildLiveStatisticalSnapshot();

    if (Object.keys(statsPayload).length === 0) {
      setError(
        'No numeric data sheets, reporting period entries, or indicator records were found for this project yet. Add a Data Sheet or Indicator Data Point first.'
      );
      return;
    }

    setLoadingMode('explain_analysis');
    setError(null);

    const res = await aiClient.explainAnalysis({
      organisationId: activeProject.organisationId,
      projectName: activeProject.name,
      sourceLabel,
      selectedMethod: 'complete_project_suite',
      analysisScope: 'Comprehensive Statistical Summary',
      statsPayload
    });
    setLoadingMode(null);
    if (!res.success || !res.data) {
      setError(res.error || 'Failed to explain statistical analysis results.');
      return;
    }
    setResultsByMode((prev) => ({ ...prev, explain_analysis: res.data }));
  }, [activeProject, buildLiveStatisticalSnapshot]);

  const handleGenerateDonorReport = useCallback(async () => {
    const payload = buildProjectContextPayload();
    if (!payload) return;
    setActiveMode('donor_report');
    setLoadingMode('donor_report');
    setError(null);

    payload.reportConfig = {
      donorName: donorName.trim() || undefined,
      reportingPeriodLabel: reportPeriodLabel.trim() || undefined,
      reportTone,
      customNotes: reportCustomNotes.trim() || undefined
    };

    const res = await aiClient.generateDonorReport(payload);
    setLoadingMode(null);
    if (!res.success || !res.data) {
      setError(res.error || 'Failed to generate donor report.');
      return;
    }
    setResultsByMode((prev) => ({ ...prev, donor_report: res.data }));
  }, [buildProjectContextPayload, donorName, reportPeriodLabel, reportTone, reportCustomNotes]);

  const activeResult = resultsByMode[activeMode] || null;

  const handleCopyContent = async () => {
    if (!activeResult?.content) return;
    try {
      await navigator.clipboard.writeText(activeResult.content);
      setCopiedMode(activeMode);
      setTimeout(() => setCopiedMode(null), 2200);
    } catch {
      setError('Clipboard copy was blocked by your browser. You can use Download .md instead.');
    }
  };

  const handleDownloadMarkdown = () => {
    if (!activeResult?.content || !activeProject) return;
    const safeProject = activeProject.name.replace(/[^a-z0-9]+/gi, '_').toLowerCase();
    const suffix =
      activeMode === 'donor_report'
        ? 'donor_report'
        : activeMode === 'explain_analysis'
        ? 'statistical_explanation'
        : 'ai_insights';
    const blob = new Blob([activeResult.content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeProject}_${suffix}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (!activeProject) {
    return (
      <div className="p-6 bg-white rounded-lg border border-slate-200 text-center m-6">
        <p className="text-slate-600 text-sm">
          Please select an active project to use AI Insights, Statistical Explanations, and Donor Report drafting.
        </p>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <Card>
        {/* Header & Primary Action Buttons */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-xl sm:text-2xl font-semibold text-primary-dark flex items-center gap-2.5">
              <SparklesIcon className="w-6 h-6 text-secondary shrink-0" />
              <span>AI Insights &amp; Decision Briefings</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Powered by Mealos Analytica server-side Gemini AI using live records from{' '}
              <span className="font-semibold text-slate-700">{activeProject.name}</span>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              onClick={handleGenerateInsights}
              disabled={loadingMode !== null || isHydratingData}
              variant={activeMode === 'insights' ? 'primary' : 'secondary'}
              leftIcon={<SparklesIcon className="w-4 h-4" />}
            >
              {loadingMode === 'insights' ? 'Generating Insights...' : 'Generate Insights'}
            </Button>
            <Button
              onClick={handleExplainAnalysis}
              disabled={loadingMode !== null || isHydratingData}
              variant={activeMode === 'explain_analysis' ? 'primary' : 'secondary'}
              leftIcon={<ChartBarIcon className="w-4 h-4" />}
            >
              {loadingMode === 'explain_analysis' ? 'Explaining Results...' : 'Explain Analysis Results'}
            </Button>
            <Button
              onClick={handleGenerateDonorReport}
              disabled={loadingMode !== null || isHydratingData}
              variant={activeMode === 'donor_report' ? 'primary' : 'secondary'}
              leftIcon={<DocumentReportIcon className="w-4 h-4" />}
            >
              {loadingMode === 'donor_report' ? 'Drafting Donor Report...' : 'Generate Donor Report'}
            </Button>
          </div>
        </div>

        {/* Live Data Context Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 my-4">
          <div className="p-2.5 rounded-md border border-slate-200 bg-slate-50">
            <div className="text-[11px] text-slate-500">Indicators &amp; Entries</div>
            <div className="text-sm font-semibold text-slate-900 mt-0.5">
              {projectIndicators.length} indicators · {dataPoints.length + indicatorEntries.length} records
            </div>
          </div>
          <div className="p-2.5 rounded-md border border-slate-200 bg-slate-50">
            <div className="text-[11px] text-slate-500">Data Sheets &amp; Rows</div>
            <div className="text-sm font-semibold text-slate-900 mt-0.5">
              {datasetBundles.length} sheets · {totalDatasetRows.toLocaleString()} rows
            </div>
          </div>
          <div className="p-2.5 rounded-md border border-slate-200 bg-slate-50">
            <div className="text-[11px] text-slate-500">Reporting Periods &amp; Risks</div>
            <div className="text-sm font-semibold text-slate-900 mt-0.5">
              {reportingPeriods.length} periods · {risks.length} risks
            </div>
          </div>
          <div className="p-2.5 rounded-md border border-slate-200 bg-slate-50">
            <div className="text-[11px] text-slate-500">Learning &amp; Open Anomalies</div>
            <div className="text-sm font-semibold text-slate-900 mt-0.5">
              {successStories.length + lessonsLearned.length} notes · {openAnomalies.length} alerts
            </div>
          </div>
        </div>

        {/* Mode Switcher Tabs + Contextual Options */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-md p-3 mb-4">
          <div className="inline-flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                setActiveMode('insights');
                setError(null);
              }}
              className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors ${
                activeMode === 'insights'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              Project Insights
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveMode('explain_analysis');
                setError(null);
              }}
              className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors ${
                activeMode === 'explain_analysis'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              Analysis Explainer
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveMode('donor_report');
                setError(null);
              }}
              className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors ${
                activeMode === 'donor_report'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              Donor Report Builder
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeMode === 'insights' && (
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600">Focus:</label>
                <select
                  value={insightsFocus}
                  onChange={(e) => setInsightsFocus(e.target.value)}
                  className="text-xs border border-slate-300 rounded px-2.5 py-1.5 bg-white text-slate-800"
                >
                  <option value="Overall Project Performance, Risks & Data Quality">
                    Overall Performance &amp; Data Quality
                  </option>
                  <option value="Indicator Target Attainment and Bottlenecks">
                    Indicator Target Attainment
                  </option>
                  <option value="Risk Register, Anomalies & Monitoring Gaps">
                    Risks, Anomalies &amp; Gaps
                  </option>
                  <option value="Program Learning, Equity & Adaptive Management">
                    Learning &amp; Adaptive Management
                  </option>
                </select>
              </div>
            )}

            {activeMode === 'explain_analysis' && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs font-medium text-slate-600">Analysis Source:</label>
                <select
                  value={analysisTargetId}
                  onChange={(e) => setAnalysisTargetId(e.target.value)}
                  className="text-xs border border-slate-300 rounded px-2.5 py-1.5 bg-white text-slate-800"
                >
                  <option value="auto">Auto (Primary Data Sheet &amp; Periods)</option>
                  {datasetBundles.map((b) => (
                    <option key={b.dataset.id} value={b.dataset.id}>
                      Data Sheet: {b.dataset.name} ({b.rows.length} rows)
                    </option>
                  ))}
                  {reportingPeriods.length > 0 && (
                    <option value="periods">Reporting Periods &amp; Indicator Entries</option>
                  )}
                </select>
                {onNavigateView && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onNavigateView('analysis_stats')}
                  >
                    Open Statistics Workbench
                  </Button>
                )}
              </div>
            )}

            {activeMode === 'donor_report' && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={donorName}
                  onChange={(e) => setDonorName(e.target.value)}
                  placeholder="Donor / Partner name (optional)"
                  className="text-xs border border-slate-300 rounded px-2.5 py-1.5 bg-white text-slate-800 w-44"
                />
                <input
                  type="text"
                  value={reportPeriodLabel}
                  onChange={(e) => setReportPeriodLabel(e.target.value)}
                  placeholder="Reporting period"
                  className="text-xs border border-slate-300 rounded px-2.5 py-1.5 bg-white text-slate-800 w-36"
                />
                <select
                  value={reportTone}
                  onChange={(e) => setReportTone(e.target.value)}
                  className="text-xs border border-slate-300 rounded px-2.5 py-1.5 bg-white text-slate-800"
                >
                  <option value="Formal Institutional Donor Narrative">Formal Institutional</option>
                  <option value="Concise Executive Donor Brief">Concise Executive Brief</option>
                  <option value="Technical M&E & Results Evidence Report">Technical M&amp;E Evidence</option>
                </select>
              </div>
            )}
          </div>
        </div>

        {activeMode === 'donor_report' && (
          <div className="mb-4">
            <input
              type="text"
              value={reportCustomNotes}
              onChange={(e) => setReportCustomNotes(e.target.value)}
              placeholder="Optional donor guidance (e.g., highlight Q2 scale-up, co-financing milestones, or regional disaggregation)..."
              className="w-full text-xs border border-slate-300 rounded px-3 py-2 bg-white text-slate-800"
            />
          </div>
        )}

        {error && (
          <div className="mb-4 p-4 bg-rose-50 text-rose-800 border border-rose-200 rounded-md text-xs">
            <p className="font-semibold mb-0.5">AI Request Notice</p>
            <p>{error}</p>
          </div>
        )}

        {loadingMode && (
          <div className="text-center py-12 border border-slate-200 rounded-lg bg-slate-50/60">
            <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary mx-auto" />
            <p className="mt-3 text-sm font-medium text-slate-700">
              {loadingMode === 'donor_report'
                ? 'Drafting donor progress report from verified project data...'
                : loadingMode === 'explain_analysis'
                ? 'Computing project statistics and generating plain-language explanation...'
                : 'Synthesizing project insights across indicators, data sheets, and risks...'}
            </p>
          </div>
        )}

        {activeResult && !loadingMode && (
          <div className="border border-slate-200 rounded-lg bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-50 border-b border-slate-200">
              <div className="text-xs text-slate-600">
                <span className="font-semibold text-slate-900">
                  {activeMode === 'donor_report'
                    ? 'Donor Progress Report Draft'
                    : activeMode === 'explain_analysis'
                    ? 'Statistical Analysis Explanation'
                    : 'Project M&E Insights'}
                </span>
                <span className="mx-2 text-slate-300">|</span>
                <span>Generated {new Date(activeResult.generatedAt).toLocaleString()}</span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleCopyContent}
                  leftIcon={copiedMode === activeMode ? <CheckIcon className="w-3.5 h-3.5" /> : undefined}
                >
                  {copiedMode === activeMode ? 'Copied' : 'Copy Text'}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleDownloadMarkdown}
                  leftIcon={<DownloadIcon className="w-3.5 h-3.5" />}
                >
                  Download .md
                </Button>
              </div>
            </div>
            <div className="p-5">
              <SafeMarkdownRenderer markdown={activeResult.content} />
            </div>
          </div>
        )}

        {!activeResult && !loadingMode && !error && (
          <div className="text-center py-12 bg-slate-50 border border-dashed border-slate-300 rounded-lg p-6">
            <LightBulbIcon className="w-12 h-12 text-slate-400 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-slate-800 mb-1.5">
              {activeMode === 'donor_report'
                ? 'Draft an Evidence-Grounded Donor Report'
                : activeMode === 'explain_analysis'
                ? 'Explain Statistical & Data Sheet Results'
                : 'Generate Project-Wide M&E Insights'}
            </h3>
            <p className="text-xs text-slate-500 mb-5 max-w-lg mx-auto leading-relaxed">
              {activeMode === 'donor_report'
                ? 'Click "Generate Donor Report" to compile your indicators, reporting periods, statistical summaries, risks, and learning stories into a structured donor narrative.'
                : activeMode === 'explain_analysis'
                ? 'Click "Explain Analysis Results" to compute descriptive statistics, correlations, group comparisons, and period shifts across your project data and translate them into clear programmatic takeaways.'
                : 'Click "Generate Insights" to analyze your live indicators, data sheets, reporting periods, open anomalies, and project risks with Gemini AI.'}
            </p>
            <div className="flex justify-center">
              {activeMode === 'donor_report' ? (
                <Button
                  onClick={handleGenerateDonorReport}
                  disabled={isHydratingData}
                  leftIcon={<DocumentReportIcon className="w-4 h-4" />}
                >
                  Generate Donor Report
                </Button>
              ) : activeMode === 'explain_analysis' ? (
                <Button
                  onClick={handleExplainAnalysis}
                  disabled={isHydratingData}
                  leftIcon={<ChartBarIcon className="w-4 h-4" />}
                >
                  Explain Analysis Results
                </Button>
              ) : (
                <Button
                  onClick={handleGenerateInsights}
                  disabled={isHydratingData}
                  leftIcon={<SparklesIcon className="w-4 h-4" />}
                >
                  Generate Insights
                </Button>
              )}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
};

export default AIInsightsView;
