import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import * as ss from 'simple-statistics';
import {
  DatasetAnomaly,
  DatasetBlankHandling,
  DatasetColumnSchema,
  DatasetConditionOperator,
  DatasetRow,
  Indicator,
  IndicatorDatasetMappingConfig,
  IndicatorEntry,
  IndicatorEntryStatus,
  IndicatorPeriodAnomalyAlert,
  ReportingPeriod
} from '../types';
import { resolveStatusThresholds } from './mneUtils';
import { resolveRowWithFormulas } from './formulaEngine';
import { generateDataSheetExcelBuffer, triggerBlobDownload } from './exportEngine';

export function parseNumericValue(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === 'boolean') return val ? 1 : 0;
  const str = String(val).trim();
  if (!str) return null;
  const lower = str.toLowerCase();
  if (
    lower === 'null' ||
    lower === 'na' ||
    lower === 'n/a' ||
    lower === 'none' ||
    lower === '-' ||
    str.startsWith('#')
  ) {
    return null;
  }
  const cleaned = str.replace(/,/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export function isBlankCell(val: unknown): boolean {
  return val === null || val === undefined || String(val).trim() === '';
}

export function parseBooleanValue(val: unknown): boolean | null {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') {
    if (val === 1) return true;
    if (val === 0) return false;
    return null;
  }
  const s = String(val ?? '').trim().toLowerCase();
  if (s === 'true' || s === 'yes' || s === '1') return true;
  if (s === 'false' || s === 'no' || s === '0') return false;
  return null;
}

export function parseCalendarDate(val: unknown): Date | null {
  if (val instanceof Date) {
    return Number.isFinite(val.getTime()) ? val : null;
  }
  if (typeof val !== 'string' && typeof val !== 'number') return null;
  const s = String(val).trim();
  if (!s) return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return null;

  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return dt;
    }
    return null;
  }

  const slashMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    const m = a > 12 ? b : a;
    const d = a > 12 ? a : b;
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return dt;
    }
    return null;
  }

  const parsedMs = Date.parse(s);
  if (!Number.isFinite(parsedMs)) return null;
  return new Date(parsedMs);
}

export function isValidCalendarDate(val: unknown): boolean {
  return parseCalendarDate(val) !== null;
}

export function classifyColumnType(sampleVals: unknown[]): DatasetColumnSchema['type'] {
  if (sampleVals.length === 0) return 'text';
  const numericMatches = sampleVals.filter((v) => parseNumericValue(v) !== null).length;
  if (numericMatches / sampleVals.length >= 0.85) return 'number';

  const dateMatches = sampleVals.filter((v) => isValidCalendarDate(v)).length;
  if (dateMatches / sampleVals.length >= 0.85) return 'date';

  const boolMatches = sampleVals.filter((v) => {
    const s = String(v ?? '').trim().toLowerCase();
    return s === 'true' || s === 'false' || s === 'yes' || s === 'no';
  }).length;
  if (boolMatches / sampleVals.length >= 0.85) return 'boolean';

  const distinct = new Set(sampleVals.map((v) => String(v).trim()));
  if (distinct.size <= Math.max(12, Math.floor(sampleVals.length * 0.45))) return 'categorical';

  return 'text';
}

export function inferDatasetSchema(
  rows: Record<string, any>[],
  orderedColumns?: Array<{ key: string; label?: string }>
): DatasetColumnSchema[] {
  if (!rows || rows.length === 0) {
    return (orderedColumns || []).map((c) => ({
      key: c.key,
      label: c.label ?? c.key,
      type: 'text'
    }));
  }

  let columnsList: Array<{ key: string; label: string }>;
  if (orderedColumns && orderedColumns.length > 0) {
    columnsList = orderedColumns.map((c) => ({ key: c.key, label: c.label ?? c.key }));
  } else {
    const keySet = new Set<string>();
    for (const row of rows.slice(0, 100)) {
      Object.keys(row || {}).forEach((k) => {
        const cleaned = k.replace(/^\uFEFF/, '').trim();
        if (cleaned) keySet.add(cleaned);
      });
    }
    columnsList = Array.from(keySet).map((key) => ({ key, label: key }));
  }

  return columnsList.map(({ key, label }) => {
    const sampleVals = rows
      .slice(0, 100)
      .map((r) => r?.[key])
      .filter((v) => !isBlankCell(v));

    return {
      key,
      label,
      type: classifyColumnType(sampleVals)
    };
  });
}

function buildDatasetFromMatrix(matrix: unknown[][]): {
  schema: DatasetColumnSchema[];
  rows: Record<string, string>[];
} {
  if (!matrix || matrix.length === 0) return { schema: [], rows: [] };

  const headerRowIdx = matrix.findIndex(
    (r) => Array.isArray(r) && r.some((cell) => String(cell ?? '').replace(/^\uFEFF/, '').trim() !== '')
  );
  if (headerRowIdx < 0) return { schema: [], rows: [] };

  const rawHeaderRow = matrix[headerRowIdx] || [];
  const dataMatrix = matrix
    .slice(headerRowIdx + 1)
    .filter((r) => Array.isArray(r) && r.some((cell) => String(cell ?? '').trim() !== ''));

  const maxCols = Math.max(
    rawHeaderRow.length,
    ...dataMatrix.map((r) => (Array.isArray(r) ? r.length : 0))
  );

  const usedKeys = new Set<string>();
  const orderedCols: Array<{ key: string; label: string }> = [];

  for (let i = 0; i < maxCols; i++) {
    const rawHeader = String(rawHeaderRow[i] ?? '').replace(/^\uFEFF/, '').trim();
    const baseLabel = rawHeader || `Column ${i + 1}`;
    let uniqueKey = baseLabel;
    let suffix = 2;
    while (usedKeys.has(uniqueKey)) {
      uniqueKey = `${baseLabel} (${suffix++})`;
    }
    usedKeys.add(uniqueKey);
    orderedCols.push({ key: uniqueKey, label: uniqueKey });
  }

  const records: Record<string, string>[] = dataMatrix.map((r) => {
    const rec: Record<string, string> = {};
    orderedCols.forEach((col, colIdx) => {
      const cell = r[colIdx];
      rec[col.key] = cell === null || cell === undefined ? '' : String(cell);
    });
    return rec;
  });

  const schema = inferDatasetSchema(records, orderedCols);
  return { schema, rows: records };
}

export function parseCsvDatasetText(csvText: string): {
  schema: DatasetColumnSchema[];
  rows: Record<string, string>[];
} {
  const cleanText = (csvText || '').replace(/^\uFEFF/, '');
  if (!cleanText.trim()) return { schema: [], rows: [] };

  const parsed = Papa.parse<string[]>(cleanText, {
    header: false,
    skipEmptyLines: 'greedy'
  });

  return buildDatasetFromMatrix(parsed.data || []);
}

export function parseExcelBufferToDataset(buffer: ArrayBuffer): {
  schema: DatasetColumnSchema[];
  rows: Record<string, string>[];
} {
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) return { schema: [], rows: [] };
  const firstSheet = wb.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(firstSheet, {
    header: 1,
    defval: '',
    raw: false
  });
  return buildDatasetFromMatrix(matrix);
}

/**
 * Parses clipboard grid text copied from Excel / Google Sheets (TSV or CSV).
 */
export function parseClipboardGridText(clipboardText: string): string[][] {
  const normalized = (clipboardText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalized.trim()) return [];
  const hasTabs = normalized.includes('\t');
  const parsed = Papa.parse<string[]>(normalized, {
    delimiter: hasTabs ? '\t' : ',',
    header: false,
    skipEmptyLines: true
  });
  return (parsed.data || []).map((row) =>
    Array.isArray(row) ? row.map((cell) => (cell === null || cell === undefined ? '' : String(cell))) : []
  );
}

export function resolveDatasetRowsWithFormulas(
  rows: DatasetRow[],
  schema: DatasetColumnSchema[]
): DatasetRow[] {
  if (!schema.some((c) => c.type === 'formula' && c.formulaExpression)) {
    return rows;
  }
  return rows.map((r) => ({
    ...r,
    rowData: resolveRowWithFormulas(r.rowData || {}, schema)
  }));
}

export interface SheetColumnSummary {
  key: string;
  label: string;
  type: DatasetColumnSchema['type'];
  totalRows: number;
  validCount: number;
  blankCount: number;
  numericCount: number;
  sum: number | null;
  average: number | null;
  min: number | null;
  max: number | null;
}

export function computeSheetColumnSummaries(
  rows: DatasetRow[],
  schema: DatasetColumnSchema[]
): SheetColumnSummary[] {
  const resolvedRows = resolveDatasetRowsWithFormulas(rows, schema);
  return schema.map((col) => {
    const totalRows = resolvedRows.length;
    let validCount = 0;
    let blankCount = 0;
    const nums: number[] = [];

    for (const r of resolvedRows) {
      const val = r.rowData?.[col.key];
      if (isBlankCell(val)) {
        blankCount++;
      } else {
        validCount++;
        const n = parseNumericValue(val);
        if (n !== null) nums.push(n);
      }
    }

    const isNumericLike = col.type === 'number' || (col.type === 'formula' && nums.length > 0);
    const sum = isNumericLike && nums.length > 0 ? nums.reduce((a, b) => a + b, 0) : null;
    const average = sum !== null ? sum / nums.length : null;
    const min = isNumericLike && nums.length > 0 ? Math.min(...nums) : null;
    const max = isNumericLike && nums.length > 0 ? Math.max(...nums) : null;

    return {
      key: col.key,
      label: col.label,
      type: col.type,
      totalRows,
      validCount,
      blankCount,
      numericCount: nums.length,
      sum,
      average,
      min,
      max
    };
  });
}

export function evaluateGenericCondition(
  rawValue: unknown,
  operator: DatasetConditionOperator = '>=',
  conditionValue: string | number = ''
): boolean {
  if (isBlankCell(rawValue)) return false;

  const numCell = parseNumericValue(rawValue);
  const numCond = parseNumericValue(conditionValue);

  if (numCell !== null && numCond !== null) {
    switch (operator) {
      case '>=':
        return numCell >= numCond;
      case '>':
        return numCell > numCond;
      case '<=':
        return numCell <= numCond;
      case '<':
        return numCell < numCond;
      case '=':
        return numCell === numCond;
      case '!=':
        return numCell !== numCond;
    }
  }

  const strCell = String(rawValue).trim().toLowerCase();
  const strCond = String(conditionValue ?? '').trim().toLowerCase();
  if (operator === '=') return strCell === strCond;
  if (operator === '!=') return strCell !== strCond;
  return false;
}

export interface GenericIndicatorComputationResult {
  value: number | null;
  totalRows: number;
  nonBlankCount: number;
  blankCount: number;
  denominator: number;
  matchedCount: number;
}

export function computeGenericIndicatorValue(
  rows: DatasetRow[],
  schema: DatasetColumnSchema[],
  config: IndicatorDatasetMappingConfig,
  periodFilter?: { periodId?: string; periodName?: string }
): GenericIndicatorComputationResult {
  const resolved = resolveDatasetRowsWithFormulas(rows, schema);

  // Filter rows by reporting period if requested
  let scoped = resolved;
  if (periodFilter) {
    if (config.periodColumn && periodFilter.periodName) {
      const targetName = periodFilter.periodName.trim().toLowerCase();
      scoped = resolved.filter(
        (r) => String(r.rowData?.[config.periodColumn!] ?? '').trim().toLowerCase() === targetName
      );
    } else if (periodFilter.periodId) {
      scoped = resolved.filter((r) => r.reportingPeriodId === periodFilter.periodId);
    }
  }

  const totalRows = scoped.length;
  const targetCol = config.targetColumn || '';
  const blankHandling: DatasetBlankHandling = config.blankHandling || 'exclude';

  if (totalRows === 0) {
    return { value: null, totalRows: 0, nonBlankCount: 0, blankCount: 0, denominator: 0, matchedCount: 0 };
  }

  if (config.aggregationType === 'count') {
    if (!targetCol) {
      return {
        value: totalRows,
        totalRows,
        nonBlankCount: totalRows,
        blankCount: 0,
        denominator: totalRows,
        matchedCount: totalRows
      };
    }
    const nonBlankCount = scoped.filter((r) => !isBlankCell(r.rowData?.[targetCol])).length;
    const blankCount = totalRows - nonBlankCount;
    return {
      value: blankHandling === 'include_in_denominator' ? totalRows : nonBlankCount,
      totalRows,
      nonBlankCount,
      blankCount,
      denominator: totalRows,
      matchedCount: nonBlankCount
    };
  }

  if (!targetCol) {
    return { value: null, totalRows, nonBlankCount: 0, blankCount: totalRows, denominator: 0, matchedCount: 0 };
  }

  if (config.aggregationType === 'pct_meeting_condition') {
    const nonBlankRows = scoped.filter((r) => !isBlankCell(r.rowData?.[targetCol]));
    const blankCount = totalRows - nonBlankRows.length;
    const op = config.conditionOperator || '>=';
    const condVal = config.conditionValue ?? '';
    const matchedCount = nonBlankRows.filter((r) =>
      evaluateGenericCondition(r.rowData?.[targetCol], op, condVal)
    ).length;
    const denominator = blankHandling === 'include_in_denominator' ? totalRows : nonBlankRows.length;
    const value = denominator > 0 ? (matchedCount / denominator) * 100 : null;
    return {
      value,
      totalRows,
      nonBlankCount: nonBlankRows.length,
      blankCount,
      denominator,
      matchedCount
    };
  }

  // Numeric aggregations: sum, average, median
  const numericValues: number[] = [];
  let nonBlankCount = 0;
  for (const r of scoped) {
    const raw = r.rowData?.[targetCol];
    if (!isBlankCell(raw)) {
      nonBlankCount++;
      const n = parseNumericValue(raw);
      if (n !== null) numericValues.push(n);
    }
  }
  const blankCount = totalRows - nonBlankCount;

  if (numericValues.length === 0) {
    return {
      value: blankHandling === 'include_in_denominator' && config.aggregationType === 'sum' ? 0 : null,
      totalRows,
      nonBlankCount,
      blankCount,
      denominator: blankHandling === 'include_in_denominator' ? totalRows : 0,
      matchedCount: 0
    };
  }

  const sum = numericValues.reduce((a, b) => a + b, 0);
  if (config.aggregationType === 'sum') {
    return {
      value: sum,
      totalRows,
      nonBlankCount,
      blankCount,
      denominator: numericValues.length,
      matchedCount: numericValues.length
    };
  }

  if (config.aggregationType === 'average') {
    const denominator = blankHandling === 'include_in_denominator' ? totalRows : numericValues.length;
    return {
      value: denominator > 0 ? sum / denominator : null,
      totalRows,
      nonBlankCount,
      blankCount,
      denominator,
      matchedCount: numericValues.length
    };
  }

  // median
  const valuesForMedian =
    blankHandling === 'include_in_denominator'
      ? [...numericValues, ...Array(blankCount).fill(0)]
      : numericValues;
  return {
    value: valuesForMedian.length > 0 ? ss.median(valuesForMedian) : null,
    totalRows,
    nonBlankCount,
    blankCount,
    denominator: valuesForMedian.length,
    matchedCount: numericValues.length
  };
}

export interface DynamicPivotGroupRow {
  groupValue: string;
  rowCount: number;
  validCount: number;
  blankCount: number;
  sum: number | null;
  average: number | null;
  min: number | null;
  max: number | null;
  conditionMatchedCount?: number;
  conditionMatchedPct?: number | null;
}

export function computeDynamicPivot(
  rows: DatasetRow[],
  schema: DatasetColumnSchema[],
  groupByCol: string,
  metricCol?: string,
  condition?: { operator: DatasetConditionOperator; value: string | number; blankHandling?: DatasetBlankHandling }
): DynamicPivotGroupRow[] {
  if (!groupByCol) return [];
  const resolved = resolveDatasetRowsWithFormulas(rows, schema);
  const groups = new Map<string, DatasetRow[]>();

  for (const r of resolved) {
    const rawGroup = r.rowData?.[groupByCol];
    const key = isBlankCell(rawGroup) ? '(Blank)' : String(rawGroup).trim();
    const list = groups.get(key) || [];
    list.push(r);
    groups.set(key, list);
  }

  return Array.from(groups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([groupValue, groupRows]) => {
      const rowCount = groupRows.length;
      if (!metricCol) {
        return {
          groupValue,
          rowCount,
          validCount: rowCount,
          blankCount: 0,
          sum: null,
          average: null,
          min: null,
          max: null
        };
      }

      let validCount = 0;
      let blankCount = 0;
      const nums: number[] = [];
      let matched = 0;

      for (const r of groupRows) {
        const cell = r.rowData?.[metricCol];
        if (isBlankCell(cell)) {
          blankCount++;
        } else {
          validCount++;
          const n = parseNumericValue(cell);
          if (n !== null) nums.push(n);
          if (condition && evaluateGenericCondition(cell, condition.operator, condition.value)) {
            matched++;
          }
        }
      }

      const sum = nums.length > 0 ? nums.reduce((a, b) => a + b, 0) : null;
      const average = sum !== null ? sum / nums.length : null;
      const min = nums.length > 0 ? Math.min(...nums) : null;
      const max = nums.length > 0 ? Math.max(...nums) : null;
      const den =
        condition?.blankHandling === 'include_in_denominator' ? rowCount : validCount;

      return {
        groupValue,
        rowCount,
        validCount,
        blankCount,
        sum,
        average,
        min,
        max,
        ...(condition
          ? {
              conditionMatchedCount: matched,
              conditionMatchedPct: den > 0 ? (matched / den) * 100 : null
            }
          : {})
      };
    });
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

export interface PeriodDeltaResult {
  absoluteDelta: number | null;
  percentDelta: number | null;
}

export function computePeriodDelta(
  prevValue: number | null | undefined,
  currValue: number | null | undefined
): PeriodDeltaResult {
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
  sheetName = 'MEAL Export',
  columnsSchema?: DatasetColumnSchema[]
): void | Promise<void> {
  if (format === 'csv') {
    const safeRows = rows.map((row) => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row)) {
        out[k] = sanitizeSpreadsheetCell(v);
      }
      return out;
    });
    const csv = Papa.unparse(safeRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    triggerBlobDownload(blob, `${filenameBase}.csv`);
    return;
  }

  return generateDataSheetExcelBuffer(sheetName, rows, columnsSchema)
    .then((bytes) => {
      const blob = new Blob([bytes as unknown as BlobPart], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });
      triggerBlobDownload(blob, `${filenameBase}.xlsx`);
    })
    .catch((err) => {
      console.error('Excel export failed:', err);
    });
}

function canonicalizeRowDataForDuplicateCheck(
  rowData: Record<string, any>,
  schema: DatasetColumnSchema[]
): string | null {
  const keys = schema.filter((c) => c.type !== 'formula').map((c) => c.key);
  const effectiveKeys = keys.length > 0 ? keys : Object.keys(rowData || {}).sort();
  let hasContent = false;
  const entries: Array<[string, string]> = effectiveKeys.map((k) => {
    const raw = rowData?.[k];
    const s = raw === null || raw === undefined ? '' : String(raw).trim();
    if (s !== '') hasContent = true;
    return [k, s];
  });
  if (!hasContent) return null;
  return JSON.stringify(entries);
}

export function computeDatasetAnomalies(
  datasetId: string,
  rows: DatasetRow[],
  schema: DatasetColumnSchema[]
): Array<Omit<DatasetAnomaly, 'id'>> {
  const detected: Array<Omit<DatasetAnomaly, 'id'>> = [];
  const totalRows = rows.length;

  for (const col of schema) {
    if (col.type === 'formula') continue;

    let blankCount = 0;
    const numericCells: Array<{ rowId: string; rowIdx: number; value: number }> = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rawVal = row.rowData?.[col.key];
      if (isBlankCell(rawVal)) {
        blankCount++;
        continue;
      }

      if (col.type === 'number') {
        const parsed = parseNumericValue(rawVal);
        if (parsed === null) {
          detected.push({
            datasetId,
            rowId: row.id,
            columnKey: col.key,
            anomalyType: 'type_mismatch',
            severity: 'critical',
            message: `Row ${i + 1}, "${col.label}": Expected a valid number, found "${String(rawVal)}".`,
            status: 'open'
          });
        } else {
          numericCells.push({ rowId: row.id, rowIdx: i, value: parsed });
        }
      } else if (col.type === 'date') {
        if (!isValidCalendarDate(rawVal)) {
          detected.push({
            datasetId,
            rowId: row.id,
            columnKey: col.key,
            anomalyType: 'type_mismatch',
            severity: 'critical',
            message: `Row ${i + 1}, "${col.label}": Expected a valid calendar date, found "${String(rawVal)}".`,
            status: 'open'
          });
        }
      } else if (col.type === 'boolean') {
        if (parseBooleanValue(rawVal) === null) {
          detected.push({
            datasetId,
            rowId: row.id,
            columnKey: col.key,
            anomalyType: 'type_mismatch',
            severity: 'critical',
            message: `Row ${i + 1}, "${col.label}": Expected True/False or Yes/No, found "${String(rawVal)}".`,
            status: 'open'
          });
        }
      }
    }

    if (totalRows > 0 && blankCount / totalRows > 0.25) {
      const missingPct = ((blankCount / totalRows) * 100).toFixed(1);
      detected.push({
        datasetId,
        rowId: null,
        columnKey: col.key,
        anomalyType: 'missing_spike',
        severity: blankCount / totalRows > 0.5 ? 'warning' : 'info',
        message: `Column "${col.label}" is missing ${missingPct}% of values (${blankCount}/${totalRows} blank rows).`,
        status: 'open'
      });
    }

    if (col.type === 'number' && numericCells.length >= 4) {
      const values = numericCells.map((c) => c.value);
      const q1 = ss.quantile(values, 0.25);
      const q3 = ss.quantile(values, 0.75);
      const iqr = q3 - q1;

      if (iqr > 0) {
        const mildLower = q1 - 1.5 * iqr;
        const mildUpper = q3 + 1.5 * iqr;
        const extremeLower = q1 - 3 * iqr;
        const extremeUpper = q3 + 3 * iqr;

        for (const cell of numericCells) {
          if (cell.value < extremeLower || cell.value > extremeUpper) {
            detected.push({
              datasetId,
              rowId: cell.rowId,
              columnKey: col.key,
              anomalyType: 'outlier_extreme',
              severity: 'critical',
              message: `Row ${cell.rowIdx + 1}, "${col.label}": Value ${cell.value} exceeds extreme 3×IQR fence [${extremeLower.toFixed(2)}, ${extremeUpper.toFixed(2)}].`,
              status: 'open'
            });
          } else if (cell.value < mildLower || cell.value > mildUpper) {
            detected.push({
              datasetId,
              rowId: cell.rowId,
              columnKey: col.key,
              anomalyType: 'outlier_mild',
              severity: 'warning',
              message: `Row ${cell.rowIdx + 1}, "${col.label}": Value ${cell.value} lies outside 1.5×IQR fence [${mildLower.toFixed(2)}, ${mildUpper.toFixed(2)}].`,
              status: 'open'
            });
          }
        }
      }
    }
  }

  const seenBySignature = new Map<string, number>();
  for (let i = 0; i < rows.length; i++) {
    const sig = canonicalizeRowDataForDuplicateCheck(rows[i].rowData, schema);
    if (!sig) continue;
    const firstIdx = seenBySignature.get(sig);
    if (firstIdx !== undefined) {
      detected.push({
        datasetId,
        rowId: rows[i].id,
        columnKey: '',
        anomalyType: 'duplicate_row',
        severity: 'warning',
        message: `Row ${i + 1} is an exact duplicate of Row ${firstIdx + 1}.`,
        status: 'open'
      });
    } else {
      seenBySignature.set(sig, i);
    }
  }

  return detected;
}

export interface DatasetSidePanelOverview {
  totalRows: number;
  totalColumns: number;
  completenessPct: number;
  openAnomaliesCount: number;
}

export interface NumericHistogramBin {
  label: string;
  count: number;
  pct: number;
}

export type ColumnSidePanelStat =
  | {
      kind: 'numeric';
      key: string;
      label: string;
      schemaType: DatasetColumnSchema['type'];
      totalRows: number;
      validCount: number;
      missingCount: number;
      missingPct: number;
      invalidCount: number;
      mean: number | null;
      median: number | null;
      stdDev: number | null;
      min: number | null;
      max: number | null;
      q1: number | null;
      q3: number | null;
      iqr: number | null;
      outlierCount: number;
      histogram: NumericHistogramBin[];
      anomalyCount: number;
    }
  | {
      kind: 'categorical';
      key: string;
      label: string;
      schemaType: DatasetColumnSchema['type'];
      totalRows: number;
      validCount: number;
      missingCount: number;
      missingPct: number;
      uniqueCount: number;
      mode: string | null;
      modeCount: number;
      categories: Array<{ label: string; count: number; pct: number }>;
      anomalyCount: number;
    }
  | {
      kind: 'text';
      key: string;
      label: string;
      schemaType: DatasetColumnSchema['type'];
      totalRows: number;
      validCount: number;
      missingCount: number;
      missingPct: number;
      uniqueCount: number;
      duplicateValueCount: number;
      avgCharLength: number | null;
      anomalyCount: number;
    }
  | {
      kind: 'date';
      key: string;
      label: string;
      schemaType: DatasetColumnSchema['type'];
      totalRows: number;
      validCount: number;
      missingCount: number;
      missingPct: number;
      invalidDateCount: number;
      earliestDate: string | null;
      latestDate: string | null;
      spanDays: number | null;
      anomalyCount: number;
    }
  | {
      kind: 'boolean';
      key: string;
      label: string;
      schemaType: DatasetColumnSchema['type'];
      totalRows: number;
      validCount: number;
      missingCount: number;
      missingPct: number;
      invalidCount: number;
      trueCount: number;
      truePct: number;
      falseCount: number;
      falsePct: number;
      anomalyCount: number;
    };

export interface DatasetSidePanelStatsResult {
  overview: DatasetSidePanelOverview;
  columns: ColumnSidePanelStat[];
}

export function computeDatasetSidePanelStats(
  rows: DatasetRow[],
  schema: DatasetColumnSchema[],
  openAnomalies: DatasetAnomaly[] = []
): DatasetSidePanelStatsResult {
  const resolvedRows = resolveDatasetRowsWithFormulas(rows, schema);
  const totalRows = resolvedRows.length;
  const totalColumns = schema.length;

  let totalCells = totalRows * totalColumns;
  let populatedCells = 0;

  const anomaliesByCol = new Map<string, number>();
  for (const a of openAnomalies) {
    if (a.status !== 'open') continue;
    if (a.columnKey) {
      anomaliesByCol.set(a.columnKey, (anomaliesByCol.get(a.columnKey) || 0) + 1);
    }
  }

  const columns: ColumnSidePanelStat[] = schema.map((col) => {
    const anomalyCount = anomaliesByCol.get(col.key) || 0;
    const rawValues = resolvedRows.map((r) => r.rowData?.[col.key]);
    let missingCount = 0;
    const nonBlank: unknown[] = [];

    for (const v of rawValues) {
      if (isBlankCell(v)) {
        missingCount++;
      } else {
        nonBlank.push(v);
        populatedCells++;
      }
    }

    const missingPct = totalRows > 0 ? (missingCount / totalRows) * 100 : 0;

    // Determine whether a formula column is numeric or text-like
    const parsedNums = nonBlank.map((v) => parseNumericValue(v));
    const validNums = parsedNums.filter((n): n is number => n !== null);
    const treatAsNumeric =
      col.type === 'number' ||
      (col.type === 'formula' && (nonBlank.length === 0 || validNums.length >= nonBlank.length * 0.5));

    if (treatAsNumeric) {
      const invalidCount = nonBlank.length - validNums.length;
      if (validNums.length === 0) {
        return {
          kind: 'numeric',
          key: col.key,
          label: col.label,
          schemaType: col.type,
          totalRows,
          validCount: 0,
          missingCount,
          missingPct,
          invalidCount,
          mean: null,
          median: null,
          stdDev: null,
          min: null,
          max: null,
          q1: null,
          q3: null,
          iqr: null,
          outlierCount: 0,
          histogram: [],
          anomalyCount
        };
      }

      const mean = ss.mean(validNums);
      const median = ss.median(validNums);
      const stdDev = validNums.length >= 2 ? ss.sampleStandardDeviation(validNums) : 0;
      const min = ss.min(validNums);
      const max = ss.max(validNums);
      const q1 = ss.quantile(validNums, 0.25);
      const q3 = ss.quantile(validNums, 0.75);
      const iqr = q3 - q1;

      let outlierCount = 0;
      if (validNums.length >= 4 && iqr > 0) {
        const lower = q1 - 1.5 * iqr;
        const upper = q3 + 1.5 * iqr;
        outlierCount = validNums.filter((v) => v < lower || v > upper).length;
      }

      // 8-bin histogram for sparkline distribution bar
      const binCount = max === min ? 1 : 8;
      const binCounts = new Array(binCount).fill(0);
      if (binCount === 1) {
        binCounts[0] = validNums.length;
      } else {
        const width = (max - min) / binCount;
        for (const v of validNums) {
          const idx = Math.min(binCount - 1, Math.max(0, Math.floor((v - min) / width)));
          binCounts[idx]++;
        }
      }
      const maxBin = Math.max(1, ...binCounts);
      const histogram: NumericHistogramBin[] = binCounts.map((count, i) => {
        if (binCount === 1) {
          return { label: String(min), count, pct: 100 };
        }
        const width = (max - min) / binCount;
        const lo = min + i * width;
        const hi = lo + width;
        return {
          label: `${lo.toFixed(1)}–${hi.toFixed(1)}`,
          count,
          pct: Math.round((count / maxBin) * 100)
        };
      });

      return {
        kind: 'numeric',
        key: col.key,
        label: col.label,
        schemaType: col.type,
        totalRows,
        validCount: validNums.length,
        missingCount,
        missingPct,
        invalidCount,
        mean,
        median,
        stdDev,
        min,
        max,
        q1,
        q3,
        iqr,
        outlierCount,
        histogram,
        anomalyCount
      };
    }

    if (col.type === 'categorical') {
      const freq = new Map<string, number>();
      for (const v of nonBlank) {
        const s = String(v).trim();
        freq.set(s, (freq.get(s) || 0) + 1);
      }
      const sorted = Array.from(freq.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      const validCount = nonBlank.length;
      const categories = sorted.slice(0, 5).map(([label, count]) => ({
        label,
        count,
        pct: validCount > 0 ? (count / validCount) * 100 : 0
      }));
      return {
        kind: 'categorical',
        key: col.key,
        label: col.label,
        schemaType: col.type,
        totalRows,
        validCount,
        missingCount,
        missingPct,
        uniqueCount: freq.size,
        mode: sorted[0]?.[0] ?? null,
        modeCount: sorted[0]?.[1] ?? 0,
        categories,
        anomalyCount
      };
    }

    if (col.type === 'date') {
      const parsedDates: Date[] = [];
      let invalidDateCount = 0;
      for (const v of nonBlank) {
        const d = parseCalendarDate(v);
        if (d) parsedDates.push(d);
        else invalidDateCount++;
      }
      parsedDates.sort((a, b) => a.getTime() - b.getTime());
      const earliest = parsedDates[0] ? parsedDates[0].toISOString().slice(0, 10) : null;
      const latest = parsedDates[parsedDates.length - 1]
        ? parsedDates[parsedDates.length - 1].toISOString().slice(0, 10)
        : null;
      const spanDays =
        parsedDates.length >= 2
          ? Math.round(
              (parsedDates[parsedDates.length - 1].getTime() - parsedDates[0].getTime()) /
                (1000 * 60 * 60 * 24)
            )
          : parsedDates.length === 1
          ? 0
          : null;

      return {
        kind: 'date',
        key: col.key,
        label: col.label,
        schemaType: col.type,
        totalRows,
        validCount: parsedDates.length,
        missingCount,
        missingPct,
        invalidDateCount,
        earliestDate: earliest,
        latestDate: latest,
        spanDays,
        anomalyCount
      };
    }

    if (col.type === 'boolean') {
      let trueCount = 0;
      let falseCount = 0;
      let invalidCount = 0;
      for (const v of nonBlank) {
        const b = parseBooleanValue(v);
        if (b === true) trueCount++;
        else if (b === false) falseCount++;
        else invalidCount++;
      }
      const validCount = trueCount + falseCount;
      return {
        kind: 'boolean',
        key: col.key,
        label: col.label,
        schemaType: col.type,
        totalRows,
        validCount,
        missingCount,
        missingPct,
        invalidCount,
        trueCount,
        truePct: validCount > 0 ? (trueCount / validCount) * 100 : 0,
        falseCount,
        falsePct: validCount > 0 ? (falseCount / validCount) * 100 : 0,
        anomalyCount
      };
    }

    // Default: 'text' (or string-output 'formula')
    const strings = nonBlank.map((v) => String(v).trim());
    const uniqueSet = new Set(strings);
    const totalLen = strings.reduce((acc, s) => acc + s.length, 0);
    return {
      kind: 'text',
      key: col.key,
      label: col.label,
      schemaType: col.type,
      totalRows,
      validCount: strings.length,
      missingCount,
      missingPct,
      uniqueCount: uniqueSet.size,
      duplicateValueCount: Math.max(0, strings.length - uniqueSet.size),
      avgCharLength: strings.length > 0 ? totalLen / strings.length : null,
      anomalyCount
    };
  });

  const completenessPct = totalCells > 0 ? (populatedCells / totalCells) * 100 : 0;
  const openAnomaliesCount = openAnomalies.filter((a) => a.status === 'open').length;

  return {
    overview: {
      totalRows,
      totalColumns,
      completenessPct,
      openAnomaliesCount
    },
    columns
  };
}

export function checkIndicatorEntryPeriodDeviation(
  indicator: Indicator,
  targetPeriod: ReportingPeriod,
  currentValue: number | null,
  allPeriods: ReportingPeriod[],
  existingEntries: IndicatorEntry[]
): IndicatorPeriodAnomalyAlert | null {
  if (currentValue === null || !Number.isFinite(currentValue)) return null;

  const sortedPeriods = [...allPeriods].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    const da = a.startDate || '';
    const db = b.startDate || '';
    return da.localeCompare(db);
  });

  const targetIdx = sortedPeriods.findIndex((p) => p.id === targetPeriod.id);
  if (targetIdx <= 0) return null;

  let prevPeriod: ReportingPeriod | null = null;
  let prevEntry: IndicatorEntry | undefined;

  for (let i = targetIdx - 1; i >= 0; i--) {
    const candidatePeriod = sortedPeriods[i];
    const match = existingEntries.find(
      (e) =>
        e.indicatorId === indicator.id &&
        e.reportingPeriodId === candidatePeriod.id &&
        e.actualValue !== null &&
        Number.isFinite(e.actualValue)
    );
    if (match) {
      prevPeriod = candidatePeriod;
      prevEntry = match;
      break;
    }
  }

  if (!prevPeriod || !prevEntry || prevEntry.actualValue === null || prevEntry.actualValue === 0) {
    return null;
  }

  const prevVal = prevEntry.actualValue;
  const pctChange = ((currentValue - prevVal) / Math.abs(prevVal)) * 100;
  if (Math.abs(pctChange) <= 50) return null;

  const sign = pctChange > 0 ? '+' : '';
  return {
    indicatorId: indicator.id,
    indicatorName: indicator.name,
    reportingPeriodId: targetPeriod.id,
    reportingPeriodName: targetPeriod.name,
    previousPeriodName: prevPeriod.name,
    previousValue: prevVal,
    currentValue,
    percentChange: Number(pctChange.toFixed(2)),
    message: `${targetPeriod.name} value (${currentValue}) deviates by ${sign}${pctChange.toFixed(1)}% from previous period ${prevPeriod.name} (${prevVal}).`
  };
}

export interface AnomalySuggestedFix {
  kind: 'replace_value' | 'clear_blank' | 'fill_column_blanks' | 'delete_row';
  label: string;
  value?: string;
}

export interface AnomalyGuidance {
  categoryLabel: string;
  whatDetected: string;
  recommendations: string[];
  suggestedFix?: AnomalySuggestedFix;
}

export function buildAnomalyGuidance(
  anomaly: Pick<DatasetAnomaly, 'rowId' | 'columnKey' | 'anomalyType' | 'severity' | 'message'>,
  rows: DatasetRow[],
  schema: DatasetColumnSchema[]
): AnomalyGuidance {
  const col = schema.find((c) => c.key === anomaly.columnKey);
  const colLabel = col?.label || anomaly.columnKey || 'Row';
  const targetRow = anomaly.rowId ? rows.find((r) => r.id === anomaly.rowId) : undefined;
  const currentVal = targetRow && anomaly.columnKey ? targetRow.rowData?.[anomaly.columnKey] : undefined;

  // Gather valid numeric/categorical stats for the target column when available
  const colRaw = anomaly.columnKey ? rows.map((r) => r.rowData?.[anomaly.columnKey]) : [];
  const validNums = colRaw.map((v) => parseNumericValue(v)).filter((v): v is number => v !== null);
  const nonBlankStrings = colRaw
    .filter((v) => !isBlankCell(v))
    .map((v) => String(v).trim());

  let medianStr: string | undefined;
  let modeStr: string | undefined;
  let q1Str: string | undefined;
  let q3Str: string | undefined;

  if (validNums.length > 0) {
    const med = ss.median(validNums);
    const q1 = ss.quantile(validNums, 0.25);
    const q3 = ss.quantile(validNums, 0.75);
    medianStr = Number.isInteger(med) ? String(med) : med.toFixed(2);
    q1Str = q1.toFixed(2);
    q3Str = q3.toFixed(2);
  }
  if (nonBlankStrings.length > 0) {
    const counts = new Map<string, number>();
    for (const s of nonBlankStrings) {
      counts.set(s, (counts.get(s) || 0) + 1);
    }
    const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    if (top) modeStr = top[0];
  }

  switch (anomaly.anomalyType) {
    case 'outlier_extreme': {
      const boundsNote =
        q1Str && q3Str && medianStr
          ? `Typical middle range (Q1–Q3) is ${q1Str} to ${q3Str} with median ${medianStr}.`
          : '';
      return {
        categoryLabel: 'Extreme Statistical Outlier (3×IQR)',
        whatDetected: `The value "${String(currentVal ?? '')}" in "${colLabel}" lies far beyond the 3×IQR fence. ${boundsNote}`.trim(),
        recommendations: [
          'Verify whether an extra digit or decimal error occurred during field entry.',
          'If confirmed as a data entry typo, edit the cell to the verified figure (or replace with the column median if unknown).',
          'If the extreme event genuinely happened in the field, click "Ignore (Data is valid)" so it stays documented without alert noise.'
        ],
        suggestedFix: medianStr
          ? {
              kind: 'replace_value',
              label: `Replace with column median (${medianStr})`,
              value: medianStr
            }
          : undefined
      };
    }

    case 'outlier_mild': {
      const boundsNote =
        q1Str && q3Str && medianStr
          ? `Column middle range (Q1–Q3) is ${q1Str} to ${q3Str} (median ${medianStr}).`
          : '';
      return {
        categoryLabel: 'Mild Statistical Outlier (1.5×IQR)',
        whatDetected: `The value "${String(currentVal ?? '')}" in "${colLabel}" sits outside the 1.5×IQR threshold. ${boundsNote}`.trim(),
        recommendations: [
          'Double-check the source register or survey form for this observation.',
          'Edit the cell if a unit conversion or entry mistake occurred, or click "Ignore (Data is valid)" if legitimate variation.'
        ],
        suggestedFix: medianStr
          ? {
              kind: 'replace_value',
              label: `Replace with column median (${medianStr})`,
              value: medianStr
            }
          : undefined
      };
    }

    case 'type_mismatch': {
      const expectedFormat =
        col?.type === 'number'
          ? 'a valid numeric value (e.g., 42 or 12.5)'
          : col?.type === 'date'
          ? 'a valid calendar date (YYYY-MM-DD)'
          : col?.type === 'boolean'
          ? 'a Boolean value (True/False or Yes/No)'
          : 'a valid typed value';
      return {
        categoryLabel: 'Invalid Data Type / Format Mismatch',
        whatDetected: `Column "${colLabel}" expects ${expectedFormat}, but found "${String(currentVal ?? '')}". Non-conforming text prevents statistical formulas and aggregations from running on this cell.`,
        recommendations: [
          `Edit the cell to enter ${expectedFormat} (removing text units or typos).`,
          'If no valid measurement was recorded, clear the cell to blank so descriptive stats treat it cleanly as missing.',
          'Alternatively, if this column intentionally stores mixed text, change the column type in the column header settings.'
        ],
        suggestedFix: {
          kind: 'clear_blank',
          label: 'Clear invalid cell to blank',
          value: ''
        }
      };
    }

    case 'missing_spike': {
      const blankCount = colRaw.filter((v) => isBlankCell(v)).length;
      const pct = rows.length > 0 ? ((blankCount / rows.length) * 100).toFixed(1) : '0';
      const fillVal = col?.type === 'number' ? medianStr : modeStr;
      const fillLabel = col?.type === 'number' ? 'median' : 'most common value';
      return {
        categoryLabel: 'Missing Data Spike (>25% Blank)',
        whatDetected: `Column "${colLabel}" is missing ${blankCount} of ${rows.length} entries (${pct}% blank), which can bias averages, completion rates, and statistical tests.`,
        recommendations: [
          'Follow up with enumerators or source logs to supply the missing records.',
          fillVal
            ? `If blanks represent typical records, you can fill all blanks in "${colLabel}" with the ${fillLabel} (${fillVal}).`
            : 'Fill missing cells directly in the sheet or verify whether skip logic legitimately left rows blank.'
        ],
        suggestedFix: fillVal
          ? {
              kind: 'fill_column_blanks',
              label: `Fill ${blankCount} blank cell(s) with ${fillLabel} (${fillVal})`,
              value: fillVal
            }
          : undefined
      };
    }

    case 'duplicate_row': {
      return {
        categoryLabel: 'Duplicate Record',
        whatDetected: anomaly.message || 'This row has identical values across all columns to an earlier row in the sheet.',
        recommendations: [
          'Check if the same form submission or spreadsheet row was imported/pasted twice.',
          'Delete the redundant duplicate row to avoid double-counting sums and sample sizes.',
          'If two distinct records genuinely share identical values, click "Ignore (Data is valid)".'
        ],
        suggestedFix: {
          kind: 'delete_row',
          label: 'Delete duplicate row'
        }
      };
    }
  }
}

export interface MissingCellFinding {
  id: string;
  datasetId: string;
  rowId: string;
  rowIndex: number;
  columnKey: string;
  columnLabel: string;
  columnType: DatasetColumnSchema['type'];
  message: string;
  recommendations: string[];
  suggestedFix?: AnomalySuggestedFix;
}

export function findMissingCellsInPopulatedRows(
  datasetId: string,
  rows: DatasetRow[],
  schema: DatasetColumnSchema[]
): MissingCellFinding[] {
  const editableCols = schema.filter((c) => c.type !== 'formula');
  if (rows.length === 0 || editableCols.length === 0) return [];

  // Precompute column fill suggestions (median for number, mode for categorical/boolean)
  const suggestionByCol = new Map<string, { label: string; value: string }>();
  for (const col of editableCols) {
    const colVals = rows.map((r) => r.rowData?.[col.key]).filter((v) => !isBlankCell(v));
    if (colVals.length === 0) continue;
    if (col.type === 'number') {
      const nums = colVals.map((v) => parseNumericValue(v)).filter((n): n is number => n !== null);
      if (nums.length > 0) {
        const med = ss.median(nums);
        const medStr = Number.isInteger(med) ? String(med) : med.toFixed(2);
        suggestionByCol.set(col.key, { label: `column median (${medStr})`, value: medStr });
      }
    } else if (col.type === 'categorical' || col.type === 'boolean') {
      const freq = new Map<string, number>();
      for (const v of colVals) {
        const s = String(v).trim();
        freq.set(s, (freq.get(s) || 0) + 1);
      }
      const top = Array.from(freq.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      if (top) {
        suggestionByCol.set(col.key, { label: `most frequent "${top[0]}"`, value: top[0] });
      }
    }
  }

  const findings: MissingCellFinding[] = [];
  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const row = rows[rIdx];
    const hasAnyValue = editableCols.some((c) => !isBlankCell(row.rowData?.[c.key]));
    if (!hasAnyValue) continue;

    for (const col of editableCols) {
      if (!isBlankCell(row.rowData?.[col.key])) continue;
      const suggestion = suggestionByCol.get(col.key);
      findings.push({
        id: `missing_${row.id}__${col.key}`,
        datasetId,
        rowId: row.id,
        rowIndex: rIdx,
        columnKey: col.key,
        columnLabel: col.label,
        columnType: col.type,
        message: `Row ${rIdx + 1}, "${col.label}": Missing value (blank cell in populated record).`,
        recommendations: [
          `Enter the missing "${col.label}" value manually from your field register or source form.`,
          suggestion
            ? `Or impute this cell using ${suggestion.label} if a representative placeholder is appropriate.`
            : 'Leave blank only if this field was legitimately skipped for this record.'
        ],
        suggestedFix: suggestion
          ? {
              kind: 'replace_value',
              label: `Fill with ${suggestion.label}`,
              value: suggestion.value
            }
          : undefined
      });
    }
  }
  return findings;
}
