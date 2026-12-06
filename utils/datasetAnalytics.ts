import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  DatasetColumnSchema,
  DatasetRow,
  Indicator,
  IndicatorDatasetMappingConfig,
  IndicatorEntryStatus
} from '../types';
import { resolveStatusThresholds } from './mneUtils';

export function parseNumericValue(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  const str = String(val).trim();
  if (!str) return null;
  const lower = str.toLowerCase();
  if (lower === 'null' || lower === 'na' || lower === 'n/a' || lower === 'none' || lower === '-') {
    return null;
  }
  const cleaned = str.replace(/,/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export function inferDatasetSchema(rows: Record<string, any>[]): DatasetColumnSchema[] {
  if (!rows || rows.length === 0) return [];
  const keySet = new Set<string>();
  for (const row of rows.slice(0, 100)) {
    Object.keys(row || {}).forEach((k) => {
      const trimmed = k.trim();
      if (trimmed) keySet.add(trimmed);
    });
  }

  return Array.from(keySet).map((key) => {
    const sampleVals = rows
      .slice(0, 100)
      .map((r) => r?.[key])
      .filter((v) => v !== null && v !== undefined && String(v).trim() !== '');

    if (sampleVals.length === 0) {
      return { key, label: key, type: 'text' };
    }

    const numericMatches = sampleVals.filter((v) => parseNumericValue(v) !== null).length;
    if (numericMatches / sampleVals.length >= 0.85) {
      return { key, label: key, type: 'number' };
    }

    const dateMatches = sampleVals.filter((v) => /^\d{4}-\d{2}-\d{2}/.test(String(v).trim())).length;
    if (dateMatches / sampleVals.length >= 0.85) {
      return { key, label: key, type: 'date' };
    }

    const distinct = new Set(sampleVals.map((v) => String(v).trim()));
    if (distinct.size <= Math.max(12, Math.floor(sampleVals.length * 0.45))) {
      return { key, label: key, type: 'categorical' };
    }

    return { key, label: key, type: 'text' };
  });
}

export function evaluatePrePostSuccess(
  intake: number | null,
  exit: number | null,
  config: Pick<IndicatorDatasetMappingConfig, 'successRule' | 'successThreshold'>
): boolean {
  if (exit === null) return false;
  const rule = config.successRule || 'improved';
  const threshold = config.successThreshold;

  switch (rule) {
    case 'gte_threshold':
      return threshold !== undefined ? exit >= threshold : intake !== null ? exit >= intake : false;
    case 'lte_threshold':
      return threshold !== undefined ? exit <= threshold : intake !== null ? exit <= intake : false;
    case 'dropped_by_pct': {
      if (intake === null || intake === 0) return false;
      const pctDrop = ((intake - exit) / Math.abs(intake)) * 100;
      const requiredPct = threshold !== undefined ? threshold : 25;
      return pctDrop >= requiredPct;
    }
    case 'improved_decrease':
      if (intake === null) return false;
      return exit < intake;
    case 'improved':
    default:
      if (intake === null) return false;
      return exit > intake;
  }
}

export function derivePeriodEntryStatus(
  indicator: Indicator,
  nextValue: number | null
): IndicatorEntryStatus {
  if (nextValue === null || !Number.isFinite(nextValue)) return 'on_track';
  const targetNum = parseNumericValue(indicator.targetValue);
  if (targetNum === null) return 'on_track';

  const isLowerBetter =
    indicator.direction === 'decrease' || indicator.directionality === 'lower_is_better';
  const isTargetRange =
    indicator.direction === 'maintain' || indicator.directionality === 'target_range';
  const thresholds = resolveStatusThresholds(indicator.statusThresholds);

  if (isTargetRange) {
    const rangeMin = indicator.targetRangeMin !== undefined ? indicator.targetRangeMin : targetNum * 0.9;
    const rangeMax = indicator.targetRangeMax !== undefined ? indicator.targetRangeMax : targetNum * 1.1;
    if (nextValue >= rangeMin && nextValue <= rangeMax) return 'achieved';
    const pct =
      nextValue < rangeMin
        ? rangeMin > 0
          ? (nextValue / rangeMin) * 100
          : 0
        : Math.max(0, 100 - ((nextValue - rangeMax) / Math.max(rangeMax, 0.0001)) * 100);
    return pct >= thresholds.atRiskLessThan ? 'on_track' : 'at_risk';
  }

  if (targetNum === 0) {
    const achieved = isLowerBetter ? nextValue <= 0 : nextValue >= 0;
    if (achieved) return 'achieved';
    const pct = isLowerBetter ? Math.max(0, 100 - nextValue * 10) : 0;
    return pct >= thresholds.atRiskLessThan ? 'on_track' : 'at_risk';
  }

  const achieved = isLowerBetter ? nextValue <= targetNum : nextValue >= targetNum;
  if (achieved) return 'achieved';

  const pct = isLowerBetter
    ? Math.max(0, ((targetNum - (nextValue - targetNum)) / targetNum) * 100)
    : Math.max(0, (nextValue / targetNum) * 100);
  return pct >= thresholds.atRiskLessThan ? 'on_track' : 'at_risk';
}

export interface GroupCohortMetrics {
  groupValue: string;
  enrolledCount: number;
  completersCount: number;
  dropoutCount: number;
  dropoutRatePct: number;
  retentionRatePct: number;
  completersSuccessCount: number;
  completersSuccessRatePct: number | null;
  trueCohortSuccessRatePct: number | null;
  meanIntake: number | null;
  meanExit: number | null;
  meanChange: number | null;
}

export interface CohortPrePostSummary {
  totalEnrolled: number;
  completersCount: number;
  dropoutCount: number;
  dropoutRatePct: number;
  retentionRatePct: number;
  completersSuccessCount: number;
  completersSuccessRatePct: number | null;
  trueCohortSuccessRatePct: number | null;
  gapPercentagePoints: number | null;
  meanIntake: number | null;
  meanExit: number | null;
  meanChange: number | null;
  disaggregated: GroupCohortMetrics[];
  equityAlert: string | null;
}

function summarizeRowsForGroup(
  groupValue: string,
  rows: DatasetRow[],
  config: IndicatorDatasetMappingConfig
): GroupCohortMetrics {
  const intakeCol = config.intakeCol || '';
  const exitCol = config.exitCol || '';

  let enrolledCount = 0;
  let completersCount = 0;
  let dropoutCount = 0;
  let completersSuccessCount = 0;
  const intakeValues: number[] = [];
  const exitValues: number[] = [];
  const pairedChanges: number[] = [];

  for (const r of rows) {
    const data = r.rowData || {};
    const intakeVal = intakeCol ? parseNumericValue(data[intakeCol]) : null;
    const exitVal = exitCol ? parseNumericValue(data[exitCol]) : null;

    // A participant is part of the enrolled cohort if they have a row with intake (or if no intakeCol specified, any row)
    if (intakeCol && intakeVal === null && exitVal === null) {
      continue;
    }

    enrolledCount++;
    if (intakeVal !== null) intakeValues.push(intakeVal);

    if (exitVal === null) {
      dropoutCount++;
    } else {
      completersCount++;
      exitValues.push(exitVal);
      if (intakeVal !== null) {
        pairedChanges.push(exitVal - intakeVal);
      }
      if (evaluatePrePostSuccess(intakeVal, exitVal, config)) {
        completersSuccessCount++;
      }
    }
  }

  const retentionRatePct = enrolledCount > 0 ? (completersCount / enrolledCount) * 100 : 0;
  const dropoutRatePct = enrolledCount > 0 ? (dropoutCount / enrolledCount) * 100 : 0;
  const completersSuccessRatePct = completersCount > 0 ? (completersSuccessCount / completersCount) * 100 : null;
  const trueCohortSuccessRatePct = enrolledCount > 0 ? (completersSuccessCount / enrolledCount) * 100 : null;

  const avg = (arr: number[]) => (arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null);

  return {
    groupValue,
    enrolledCount,
    completersCount,
    dropoutCount,
    dropoutRatePct,
    retentionRatePct,
    completersSuccessCount,
    completersSuccessRatePct,
    trueCohortSuccessRatePct,
    meanIntake: avg(intakeValues),
    meanExit: avg(exitValues),
    meanChange: avg(pairedChanges)
  };
}

export function computeCohortPrePostMetrics(
  rows: DatasetRow[],
  config: IndicatorDatasetMappingConfig,
  disaggregateByCol?: string
): CohortPrePostSummary {
  const overall = summarizeRowsForGroup('All Participants', rows, config);

  const disaggregated: GroupCohortMetrics[] = [];
  if (disaggregateByCol) {
    const groups = new Map<string, DatasetRow[]>();
    for (const r of rows) {
      const rawVal = r.rowData?.[disaggregateByCol];
      const key =
        rawVal === null || rawVal === undefined || String(rawVal).trim() === ''
          ? '(Unspecified)'
          : String(rawVal).trim();
      const list = groups.get(key) || [];
      list.push(r);
      groups.set(key, list);
    }
    Array.from(groups.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .forEach(([groupVal, groupRows]) => {
        const summary = summarizeRowsForGroup(groupVal, groupRows, config);
        if (summary.enrolledCount > 0) {
          disaggregated.push(summary);
        }
      });
  }

  let equityAlert: string | null = null;
  if (disaggregated.length >= 2) {
    const validRates = disaggregated.filter((g) => g.trueCohortSuccessRatePct !== null);
    if (validRates.length >= 2) {
      const sortedSuccess = [...validRates].sort(
        (a, b) => (a.trueCohortSuccessRatePct ?? 0) - (b.trueCohortSuccessRatePct ?? 0)
      );
      const lowest = sortedSuccess[0];
      const highest = sortedSuccess[sortedSuccess.length - 1];
      const spread = (highest.trueCohortSuccessRatePct ?? 0) - (lowest.trueCohortSuccessRatePct ?? 0);
      if (spread >= 15) {
        equityAlert = `Equity gap detected across "${disaggregateByCol}": ${lowest.groupValue} has ${lowest.trueCohortSuccessRatePct?.toFixed(1)}% true cohort success (${lowest.dropoutRatePct.toFixed(1)}% dropout) vs. ${highest.groupValue} at ${highest.trueCohortSuccessRatePct?.toFixed(1)}%.`;
      }
    }
    if (!equityAlert) {
      const sortedDrop = [...disaggregated].sort((a, b) => b.dropoutRatePct - a.dropoutRatePct);
      const highestDrop = sortedDrop[0];
      const lowestDrop = sortedDrop[sortedDrop.length - 1];
      if (highestDrop.dropoutRatePct - lowestDrop.dropoutRatePct >= 15) {
        equityAlert = `Retention gap detected across "${disaggregateByCol}": ${highestDrop.groupValue} dropout is ${highestDrop.dropoutRatePct.toFixed(1)}% vs. ${lowestDrop.groupValue} at ${lowestDrop.dropoutRatePct.toFixed(1)}%.`;
      }
    }
  }

  const gapPercentagePoints =
    overall.completersSuccessRatePct !== null && overall.trueCohortSuccessRatePct !== null
      ? overall.completersSuccessRatePct - overall.trueCohortSuccessRatePct
      : null;

  return {
    totalEnrolled: overall.enrolledCount,
    completersCount: overall.completersCount,
    dropoutCount: overall.dropoutCount,
    dropoutRatePct: overall.dropoutRatePct,
    retentionRatePct: overall.retentionRatePct,
    completersSuccessCount: overall.completersSuccessCount,
    completersSuccessRatePct: overall.completersSuccessRatePct,
    trueCohortSuccessRatePct: overall.trueCohortSuccessRatePct,
    gapPercentagePoints,
    meanIntake: overall.meanIntake,
    meanExit: overall.meanExit,
    meanChange: overall.meanChange,
    disaggregated,
    equityAlert
  };
}

export interface PeriodDeltaResult {
  absoluteDelta: number | null;
  percentDelta: number | null;
}

export function computePeriodDelta(prevValue: number | null | undefined, currValue: number | null | undefined): PeriodDeltaResult {
  if (prevValue === null || prevValue === undefined || currValue === null || currValue === undefined) {
    return { absoluteDelta: null, percentDelta: null };
  }
  if (!Number.isFinite(prevValue) || !Number.isFinite(currValue)) {
    return { absoluteDelta: null, percentDelta: null };
  }
  const absoluteDelta = currValue - prevValue;
  const percentDelta = prevValue !== 0 ? (absoluteDelta / Math.abs(prevValue)) * 100 : null;
  return { absoluteDelta, percentDelta };
}

export function sanitizeSpreadsheetCell(value: unknown): unknown {
  if (typeof value !== 'string') return value ?? '';
  const trimmed = value;
  if (/^[=+\-@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}

export function exportRowsToSpreadsheet(
  filenameBase: string,
  rows: Record<string, unknown>[],
  format: 'csv' | 'xlsx',
  sheetName = 'MEAL Export'
): void {
  const safeRows = rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = sanitizeSpreadsheetCell(v);
    }
    return out;
  });

  if (format === 'csv') {
    const csv = Papa.unparse(safeRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filenameBase}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return;
  }

  const worksheet = XLSX.utils.json_to_sheet(safeRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  XLSX.writeFile(workbook, `${filenameBase}.xlsx`);
}
