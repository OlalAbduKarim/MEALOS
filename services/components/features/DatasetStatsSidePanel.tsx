import React, { useEffect, useMemo, useRef } from 'react';
import { DatasetAnomaly, DatasetColumnSchema, DatasetRow } from '../../types';
import {
  ColumnSidePanelStat,
  computeDatasetSidePanelStats
} from '../../utils/datasetAnalytics';

interface DatasetStatsSidePanelProps {
  datasetName: string;
  rows: DatasetRow[];
  schema: DatasetColumnSchema[];
  openAnomalies: DatasetAnomaly[];
  highlightedColKey: string | null;
  onSelectColumn: (colKey: string) => void;
  onCollapse: () => void;
}

const SCHEMA_TYPE_NAMES: Record<DatasetColumnSchema['type'], string> = {
  number: 'Number',
  categorical: 'Category / Tag',
  text: 'Text',
  date: 'Date',
  boolean: 'Boolean',
  formula: 'Formula (fx)'
};

function fmtNum(val: number | null, digits = 2): string {
  if (val === null || !Number.isFinite(val)) return '—';
  if (Number.isInteger(val)) return val.toLocaleString();
  return val.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits
  });
}

const DatasetStatsSidePanel: React.FC<DatasetStatsSidePanelProps> = ({
  datasetName,
  rows,
  schema,
  openAnomalies,
  highlightedColKey,
  onSelectColumn,
  onCollapse
}) => {
  const cardRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const stats = useMemo(
    () => computeDatasetSidePanelStats(rows, schema, openAnomalies),
    [rows, schema, openAnomalies]
  );

  useEffect(() => {
    if (!highlightedColKey) return;
    const cardEl = cardRefs.current[highlightedColKey];
    if (cardEl && typeof cardEl.scrollIntoView === 'function') {
      cardEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [highlightedColKey]);

  const renderColumnCardBody = (col: ColumnSidePanelStat) => {
    if (col.kind === 'numeric') {
      return (
        <div className="space-y-2.5 mt-2">
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-500">Valid n</span>
              <span className="font-mono font-medium text-slate-900">{col.validCount}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Missing</span>
              <span className={`font-mono font-medium ${col.missingCount > 0 ? 'text-amber-700' : 'text-slate-700'}`}>
                {col.missingCount} ({col.missingPct.toFixed(0)}%)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Mean</span>
              <span className="font-mono font-semibold text-slate-900">{fmtNum(col.mean)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Median</span>
              <span className="font-mono font-semibold text-slate-900">{fmtNum(col.median)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Std Dev</span>
              <span className="font-mono text-slate-800">{fmtNum(col.stdDev)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">IQR</span>
              <span className="font-mono text-slate-800">{fmtNum(col.iqr)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Min / Max</span>
              <span className="font-mono text-slate-800">
                {fmtNum(col.min, 1)} / {fmtNum(col.max, 1)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Q1 / Q3</span>
              <span className="font-mono text-slate-800">
                {fmtNum(col.q1, 1)} / {fmtNum(col.q3, 1)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-100 tabular-nums">
            <span className="text-slate-500">IQR Outliers</span>
            <span className={`font-mono font-semibold ${col.outlierCount > 0 ? 'text-amber-700' : 'text-slate-700'}`}>
              {col.outlierCount}
            </span>
          </div>

          {col.histogram.length > 0 && (
            <div className="pt-1">
              <div className="flex items-end gap-0.5 h-8 bg-slate-50 border border-slate-100 rounded px-1.5 py-1">
                {col.histogram.map((bin, idx) => (
                  <div
                    key={`${col.key}_bin_${idx}`}
                    title={`${bin.label}: ${bin.count} value(s)`}
                    className="flex-1 bg-slate-700 rounded-xs transition-all"
                    style={{ height: `${Math.max(bin.count > 0 ? 12 : 2, bin.pct)}%` }}
                  />
                ))}
              </div>
              <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-0.5 tabular-nums">
                <span>{fmtNum(col.min, 1)}</span>
                <span>Distribution</span>
                <span>{fmtNum(col.max, 1)}</span>
              </div>
            </div>
          )}
        </div>
      );
    }

    if (col.kind === 'categorical') {
      return (
        <div className="space-y-2.5 mt-2">
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-500">Valid n</span>
              <span className="font-mono font-medium text-slate-900">{col.validCount}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Missing</span>
              <span className={`font-mono font-medium ${col.missingCount > 0 ? 'text-amber-700' : 'text-slate-700'}`}>
                {col.missingCount}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Unique</span>
              <span className="font-mono font-semibold text-slate-900">{col.uniqueCount}</span>
            </div>
            <div className="flex justify-between gap-1">
              <span className="text-slate-500 shrink-0">Mode</span>
              <span className="font-medium text-slate-900 truncate" title={col.mode || ''}>
                {col.mode || '—'}
              </span>
            </div>
          </div>

          {col.categories.length > 0 && (
            <div className="space-y-1.5 pt-1 border-t border-slate-100">
              {col.categories.map((cat) => (
                <div key={cat.label} className="space-y-0.5 text-[11px] tabular-nums">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-700 truncate" title={cat.label}>
                      {cat.label}
                    </span>
                    <span className="font-mono text-slate-600 shrink-0">
                      {cat.count} ({cat.pct.toFixed(0)}%)
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-100 rounded overflow-hidden">
                    <div
                      className="h-full bg-slate-700 rounded"
                      style={{ width: `${Math.max(4, Math.round(cat.pct))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    if (col.kind === 'date') {
      return (
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] mt-2 tabular-nums">
          <div className="flex justify-between">
            <span className="text-slate-500">Valid n</span>
            <span className="font-mono font-medium text-slate-900">{col.validCount}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Missing</span>
            <span className={`font-mono font-medium ${col.missingCount > 0 ? 'text-amber-700' : 'text-slate-700'}`}>
              {col.missingCount}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Invalid Dates</span>
            <span className={`font-mono font-semibold ${col.invalidDateCount > 0 ? 'text-rose-700' : 'text-slate-700'}`}>
              {col.invalidDateCount}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Span</span>
            <span className="font-mono font-medium text-slate-900">
              {col.spanDays !== null ? `${col.spanDays}d` : '—'}
            </span>
          </div>
          <div className="col-span-2 flex justify-between pt-1 border-t border-slate-100">
            <span className="text-slate-500">Earliest</span>
            <span className="font-mono text-slate-900">{col.earliestDate || '—'}</span>
          </div>
          <div className="col-span-2 flex justify-between">
            <span className="text-slate-500">Latest</span>
            <span className="font-mono text-slate-900">{col.latestDate || '—'}</span>
          </div>
        </div>
      );
    }

    if (col.kind === 'boolean') {
      return (
        <div className="space-y-2 mt-2 text-[11px] tabular-nums">
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            <div className="flex justify-between">
              <span className="text-slate-500">True</span>
              <span className="font-mono font-semibold text-emerald-700">
                {col.trueCount} ({col.truePct.toFixed(0)}%)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">False</span>
              <span className="font-mono font-semibold text-slate-800">
                {col.falseCount} ({col.falsePct.toFixed(0)}%)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Missing</span>
              <span className={`font-mono font-medium ${col.missingCount > 0 ? 'text-amber-700' : 'text-slate-700'}`}>
                {col.missingCount}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Invalid</span>
              <span className={`font-mono font-medium ${col.invalidCount > 0 ? 'text-rose-700' : 'text-slate-700'}`}>
                {col.invalidCount}
              </span>
            </div>
          </div>
          {col.validCount > 0 && (
            <div className="w-full h-2 bg-slate-100 rounded overflow-hidden flex">
              <div className="h-full bg-emerald-600" style={{ width: `${col.truePct}%` }} />
              <div className="h-full bg-slate-400" style={{ width: `${col.falsePct}%` }} />
            </div>
          )}
        </div>
      );
    }

    // Text
    return (
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] mt-2 tabular-nums">
        <div className="flex justify-between">
          <span className="text-slate-500">Valid n</span>
          <span className="font-mono font-medium text-slate-900">{col.validCount}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-500">Missing</span>
          <span className={`font-mono font-medium ${col.missingCount > 0 ? 'text-amber-700' : 'text-slate-700'}`}>
            {col.missingCount}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-500">Unique</span>
          <span className="font-mono font-semibold text-slate-900">{col.uniqueCount}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-500">Duplicates</span>
          <span className="font-mono text-slate-800">{col.duplicateValueCount}</span>
        </div>
        <div className="col-span-2 flex justify-between pt-1 border-t border-slate-100">
          <span className="text-slate-500">Avg Length</span>
          <span className="font-mono text-slate-900">
            {col.avgCharLength !== null ? `${col.avgCharLength.toFixed(1)} chars` : '—'}
          </span>
        </div>
      </div>
    );
  };

  return (
    <aside
      aria-label="Summary & Stats Side Panel"
      className="w-full lg:w-80 xl:w-96 shrink-0 bg-white border border-slate-200 rounded-lg flex flex-col max-h-[680px]"
    >
      {/* Dataset Overview Header */}
      <div className="p-3.5 border-b border-slate-200 space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-slate-900 truncate">Summary &amp; Stats</h3>
            <p className="text-[11px] text-slate-500 truncate">{datasetName}</p>
          </div>
          <button
            type="button"
            onClick={onCollapse}
            className="text-[11px] font-medium text-slate-600 hover:text-slate-900 px-2 py-1 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            Hide Panel
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
          <div className="p-2 bg-slate-50 border border-slate-200 rounded">
            <div className="text-[10px] text-slate-500">Rows · Columns</div>
            <div className="text-sm font-mono font-semibold text-slate-900 mt-0.5">
              {stats.overview.totalRows} · {stats.overview.totalColumns}
            </div>
          </div>
          <div className="p-2 bg-slate-50 border border-slate-200 rounded">
            <div className="text-[10px] text-slate-500">Completeness</div>
            <div className="text-sm font-mono font-semibold text-slate-900 mt-0.5">
              {stats.overview.completenessPct.toFixed(1)}%
            </div>
          </div>
          <div className="col-span-2 flex items-center justify-between px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded">
            <span className="text-[11px] text-slate-600">Open Anomalies</span>
            <span
              className={`text-xs font-mono font-semibold ${
                stats.overview.openAnomaliesCount > 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {stats.overview.openAnomaliesCount}
            </span>
          </div>
        </div>
      </div>

      {/* Scrollable Column-by-Column Type-Aware Cards */}
      <div className="p-3 space-y-2.5 overflow-y-auto flex-1">
        {stats.columns.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-6">No columns defined yet.</p>
        ) : (
          stats.columns.map((col) => {
            const isHighlighted = highlightedColKey === col.key;
            return (
              <button
                key={col.key}
                ref={(el) => {
                  cardRefs.current[col.key] = el;
                }}
                type="button"
                onClick={() => onSelectColumn(col.key)}
                className={`w-full text-left p-3 rounded-md border transition-colors cursor-pointer ${
                  isHighlighted
                    ? 'border-slate-800 bg-slate-50/80 ring-1 ring-slate-800'
                    : 'border-slate-200 bg-white hover:bg-slate-50/50'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">{col.label}</div>
                    <div className="text-[11px] text-slate-500">
                      {SCHEMA_TYPE_NAMES[col.schemaType]}
                      {col.anomalyCount > 0 && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="text-rose-700 font-medium">
                            {col.anomalyCount} {col.anomalyCount === 1 ? 'flag' : 'flags'}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                {renderColumnCardBody(col)}
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};

export default DatasetStatsSidePanel;
