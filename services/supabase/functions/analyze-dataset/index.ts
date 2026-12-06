import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import * as ss from 'https://esm.sh/simple-statistics@8.0.0';
import {
  corsHeaders,
  jsonResponse,
  authenticateEdgeRequest
} from '../_shared/koboSecurity.ts';

interface ColumnSchema {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'categorical' | 'boolean' | 'formula';
  formulaExpression?: string;
}

interface DatasetRowRecord {
  id: string;
  row_data: Record<string, unknown>;
  created_at?: string;
}

interface DetectedAnomalyCandidate {
  row_id: string | null;
  column_key: string;
  anomaly_type:
    | 'outlier_mild'
    | 'outlier_extreme'
    | 'type_mismatch'
    | 'missing_spike'
    | 'duplicate_row';
  severity: 'info' | 'warning' | 'critical';
  message: string;
}

function isBlank(val: unknown): boolean {
  return val === null || val === undefined || String(val).trim() === '';
}

function parseNumeric(val: unknown): number | null {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const s = String(val).trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (lower === 'null' || lower === 'na' || lower === 'n/a' || lower === 'none' || lower === '-' || s.startsWith('#')) {
    return null;
  }
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function isValidDateValue(val: unknown): boolean {
  if (val instanceof Date) return Number.isFinite(val.getTime());
  if (typeof val !== 'string' && typeof val !== 'number') return false;
  const s = String(val).trim();
  if (!s) return false;
  // Reject pure small/ambiguous numbers without date separators
  if (/^-?\d+(\.\d+)?$/.test(s)) return false;

  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  const slashMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    const m = a > 12 ? b : a;
    const d = a > 12 ? a : b;
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  const parsed = Date.parse(s);
  return Number.isFinite(parsed);
}

function isValidBooleanValue(val: unknown): boolean {
  if (typeof val === 'boolean') return true;
  const s = String(val ?? '').trim().toLowerCase();
  return s === 'true' || s === 'false' || s === 'yes' || s === 'no' || s === '1' || s === '0';
}

function canonicalizeRowData(rowData: Record<string, unknown>, schema: ColumnSchema[]): string | null {
  const keys = schema.filter((c) => c.type !== 'formula').map((c) => c.key);
  const effectiveKeys = keys.length > 0 ? keys : Object.keys(rowData || {}).sort();
  let hasContent = false;
  const normalizedEntries: Array<[string, string]> = effectiveKeys.map((k) => {
    const raw = rowData?.[k];
    const str = raw === null || raw === undefined ? '' : String(raw).trim();
    if (str !== '') hasContent = true;
    return [k, str];
  });
  if (!hasContent) return null;
  return JSON.stringify(normalizedEntries);
}

function anomalyKey(rowId: string | null, colKey: string, type: string): string {
  return `${rowId ?? 'COLUMN'}::${colKey}::${type}`;
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const ctx = await authenticateEdgeRequest(req);
    const body = await req.json().catch(() => ({}));
    const datasetId = String(body?.datasetId || '').trim();
    if (!datasetId) {
      return jsonResponse({ success: false, error: 'datasetId is required.' }, 400);
    }

    const { data: dataset, error: dsErr } = await ctx.serviceClient
      .from('datasets')
      .select('id, project_id, name, columns_schema')
      .eq('id', datasetId)
      .maybeSingle();

    if (dsErr) return jsonResponse({ success: false, error: dsErr.message }, 500);
    if (!dataset) return jsonResponse({ success: false, error: 'Dataset not found.' }, 404);

    // Enforce project / organisation access
    const { data: project } = await ctx.serviceClient
      .from('projects')
      .select('id, organisation_id')
      .eq('id', dataset.project_id)
      .maybeSingle();

    if (!project) return jsonResponse({ success: false, error: 'Project not found.' }, 404);
    if (ctx.role !== 'platform_admin' && project.organisation_id !== ctx.organisationId) {
      return jsonResponse({ success: false, error: 'Forbidden.' }, 403);
    }

    const schema: ColumnSchema[] = Array.isArray(dataset.columns_schema) ? dataset.columns_schema : [];
    const { data: rowsData, error: rowsErr } = await ctx.serviceClient
      .from('dataset_rows')
      .select('id, row_data, created_at')
      .eq('dataset_id', datasetId)
      .order('created_at', { ascending: true });

    if (rowsErr) return jsonResponse({ success: false, error: rowsErr.message }, 500);

    const rows: DatasetRowRecord[] = (rowsData || []).map((r: any) => ({
      id: r.id,
      row_data: r.row_data && typeof r.row_data === 'object' ? r.row_data : {},
      created_at: r.created_at
    }));

    const detected: DetectedAnomalyCandidate[] = [];
    const totalRows = rows.length;

    // 1. Column-level and cell-level checks
    for (const col of schema) {
      if (col.type === 'formula') continue;

      let blankCount = 0;
      const numericCells: Array<{ rowId: string; rowIdx: number; value: number }> = [];

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const rawVal = row.row_data?.[col.key];
        if (isBlank(rawVal)) {
          blankCount++;
          continue;
        }

        if (col.type === 'number') {
          const parsed = parseNumeric(rawVal);
          if (parsed === null) {
            detected.push({
              row_id: row.id,
              column_key: col.key,
              anomaly_type: 'type_mismatch',
              severity: 'critical',
              message: `Row ${i + 1}, "${col.label}": Expected a valid number, found "${String(rawVal)}".`
            });
          } else {
            numericCells.push({ rowId: row.id, rowIdx: i, value: parsed });
          }
        } else if (col.type === 'date') {
          if (!isValidDateValue(rawVal)) {
            detected.push({
              row_id: row.id,
              column_key: col.key,
              anomaly_type: 'type_mismatch',
              severity: 'critical',
              message: `Row ${i + 1}, "${col.label}": Expected a valid calendar date, found "${String(rawVal)}".`
            });
          }
        } else if (col.type === 'boolean') {
          if (!isValidBooleanValue(rawVal)) {
            detected.push({
              row_id: row.id,
              column_key: col.key,
              anomaly_type: 'type_mismatch',
              severity: 'critical',
              message: `Row ${i + 1}, "${col.label}": Expected True/False or Yes/No, found "${String(rawVal)}".`
            });
          }
        }
      }

      // Missingness Spike (> 25% blank)
      if (totalRows > 0 && blankCount / totalRows > 0.25) {
        const missingPct = ((blankCount / totalRows) * 100).toFixed(1);
        detected.push({
          row_id: null,
          column_key: col.key,
          anomaly_type: 'missing_spike',
          severity: blankCount / totalRows > 0.5 ? 'warning' : 'info',
          message: `Column "${col.label}" is missing ${missingPct}% of values (${blankCount}/${totalRows} blank rows).`
        });
      }

      // IQR Statistical Outliers (n >= 4)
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
                row_id: cell.rowId,
                column_key: col.key,
                anomaly_type: 'outlier_extreme',
                severity: 'critical',
                message: `Row ${cell.rowIdx + 1}, "${col.label}": Value ${cell.value} exceeds extreme 3×IQR fence [${extremeLower.toFixed(2)}, ${extremeUpper.toFixed(2)}].`
              });
            } else if (cell.value < mildLower || cell.value > mildUpper) {
              detected.push({
                row_id: cell.rowId,
                column_key: col.key,
                anomaly_type: 'outlier_mild',
                severity: 'warning',
                message: `Row ${cell.rowIdx + 1}, "${col.label}": Value ${cell.value} lies outside 1.5×IQR fence [${mildLower.toFixed(2)}, ${mildUpper.toFixed(2)}].`
              });
            }
          }
        }
      }
    }

    // 2. Duplicate rows check
    const seenBySignature = new Map<string, number>();
    for (let i = 0; i < rows.length; i++) {
      const sig = canonicalizeRowData(rows[i].row_data, schema);
      if (!sig) continue;
      const firstIdx = seenBySignature.get(sig);
      if (firstIdx !== undefined) {
        detected.push({
          row_id: rows[i].id,
          column_key: '',
          anomaly_type: 'duplicate_row',
          severity: 'warning',
          message: `Row ${i + 1} is an exact duplicate of Row ${firstIdx + 1}.`
        });
      } else {
        seenBySignature.set(sig, i);
      }
    }

    // 3. Reconcile against existing dataset_anomalies (preserving verified_ignored)
    const { data: existingData, error: exErr } = await ctx.serviceClient
      .from('dataset_anomalies')
      .select('*')
      .eq('dataset_id', datasetId);

    if (exErr) return jsonResponse({ success: false, error: exErr.message }, 500);

    const existingMap = new Map<string, any>();
    for (const ex of existingData || []) {
      existingMap.set(anomalyKey(ex.row_id || null, ex.column_key || '', ex.anomaly_type), ex);
    }

    const detectedMap = new Map<string, DetectedAnomalyCandidate>();
    for (const cand of detected) {
      detectedMap.set(anomalyKey(cand.row_id, cand.column_key, cand.anomaly_type), cand);
    }

    const nowIso = new Date().toISOString();
    const toResolveIds: string[] = [];
    const toUpdateOpen: Array<{ id: string; severity: string; message: string }> = [];
    const toInsert: Array<Record<string, unknown>> = [];

    for (const [k, ex] of existingMap.entries()) {
      const match = detectedMap.get(k);
      if (!match) {
        if (ex.status === 'open') {
          toResolveIds.push(ex.id);
        }
      } else if (ex.status === 'verified_ignored') {
        // Preserve dismissed/ignored state
        continue;
      } else if (ex.status !== 'open' || ex.message !== match.message || ex.severity !== match.severity) {
        toUpdateOpen.push({ id: ex.id, severity: match.severity, message: match.message });
      }
    }

    for (const [k, cand] of detectedMap.entries()) {
      if (!existingMap.has(k)) {
        toInsert.push({
          dataset_id: datasetId,
          row_id: cand.row_id,
          column_key: cand.column_key,
          anomaly_type: cand.anomaly_type,
          severity: cand.severity,
          message: cand.message,
          status: 'open',
          updated_at: nowIso
        });
      }
    }

    if (toResolveIds.length > 0) {
      await ctx.serviceClient
        .from('dataset_anomalies')
        .update({ status: 'resolved', updated_at: nowIso })
        .in('id', toResolveIds);
    }

    for (const upd of toUpdateOpen) {
      await ctx.serviceClient
        .from('dataset_anomalies')
        .update({
          status: 'open',
          severity: upd.severity,
          message: upd.message,
          updated_at: nowIso
        })
        .eq('id', upd.id);
    }

    if (toInsert.length > 0) {
      const chunkSize = 200;
      for (let i = 0; i < toInsert.length; i += chunkSize) {
        await ctx.serviceClient
          .from('dataset_anomalies')
          .insert(toInsert.slice(i, i + chunkSize));
      }
    }

    const { data: openAnomalies } = await ctx.serviceClient
      .from('dataset_anomalies')
      .select('*')
      .eq('dataset_id', datasetId)
      .eq('status', 'open')
      .order('created_at', { ascending: true });

    return jsonResponse({
      success: true,
      data: openAnomalies || [],
      stats: {
        detectedCount: detected.length,
        openCount: (openAnomalies || []).length,
        resolvedCount: toResolveIds.length,
        insertedCount: toInsert.length
      }
    });
  } catch (err: any) {
    return jsonResponse({ success: false, error: err?.message || 'Analyze dataset failed.' }, 500);
  }
});
