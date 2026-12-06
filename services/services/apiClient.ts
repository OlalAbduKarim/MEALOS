/**
 * MEAL INSIGHTS OS — Supabase PostgreSQL Backend API Transport Client
 *
 * Interacts directly with the live Supabase PostgreSQL backend across all 18 tables
 * defined in supabase_schema.sql. Zero localStorage fallbacks are used for business data:
 * when Supabase returns an empty table ([]), this is respected as a genuine empty state,
 * and database errors are surfaced explicitly to the UI.
 */

import { supabase, isSupabaseConfigured, testSupabaseConnection } from './supabaseClient';
import {
  Project, Indicator, DataPoint, CollectionForm, FormField, FormSubmission,
  RiskItem, AccountabilityComplaint, Evaluation, MealReport,
  AuditLog, GeoSite, SuccessStory, LessonLearned, UserProfile, UserRole,
  TheoryOfChangeFramework, LogFrameFramework, ResultsChainFramework, Organisation,
  PaginatedResult, IndicatorDataType,
  ProjectObjective, FormQuestionIndicatorLink, MealActivity,
  DocumentVersion, DocumentVersionEntityType, DataQualityAssessmentRecord,
  KoboConnection, KoboProjectLink, KoboFormLink, KoboSyncLog, WorkspaceOverviewMetrics,
  TocGraph, LogframeItem, ReportingPeriod, IndicatorEntry, Dataset, DatasetColumnSchema, DatasetRow,
  IndicatorDatasetMapping, DatasetAnomaly, DatasetAnomalyStatus
} from '../types';
import { normalizeIndicatorDataType, parsePersistedStatusThresholds, resolveStatusThresholds } from '../utils/mneUtils';
import { computeDatasetAnomalies } from '../utils/datasetAnalytics';

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  source?: 'supabase';
}

export function isMissingColumnError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return code === 'PGRST204' || code === '42703' || (msg.includes('column') && (msg.includes('does not exist') || msg.includes('schema cache')));
}

export function isMissingTableError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return code === 'PGRST205' || code === '42P01' || (msg.includes('relation') && msg.includes('does not exist')) || msg.includes('could not find the table');
}

class MealApiClient {
  private inFlightRequests: Map<string, Promise<any>> = new Map();
  private cache: Map<string, { data: any; expiry: number }> = new Map();

  public isConnectedToSupabase(): boolean {
    return isSupabaseConfigured && supabase !== null;
  }

  public async checkHealth(): Promise<{ connected: boolean; message: string }> {
    return testSupabaseConnection();
  }

  // --- Caching & Deduplication Helpers ---
  public getCached<T>(key: string): T | null {
    const item = this.cache.get(key);
    if (item && item.expiry > Date.now()) {
      return item.data as T;
    }
    if (item) this.cache.delete(key);
    return null;
  }

  public setCache<T>(key: string, data: T, ttlMs: number = 25000): void {
    this.cache.set(key, { data, expiry: Date.now() + ttlMs });
  }

  public invalidateCache(prefix?: string): void {
    if (!prefix) {
      this.cache.clear();
      return;
    }
    for (const k of Array.from(this.cache.keys())) {
      if (k.startsWith(prefix)) {
        this.cache.delete(k);
      }
    }
  }

  public clearCache(): void {
    this.cache.clear();
    this.inFlightRequests.clear();
  }

  public async dedupe<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (this.inFlightRequests.has(key)) {
      return this.inFlightRequests.get(key) as Promise<T>;
    }
    const promise = fn().finally(() => {
      this.inFlightRequests.delete(key);
    });
    this.inFlightRequests.set(key, promise);
    return promise;
  }

  // ==================== ORGANISATIONS ====================
  async getOrganisations(): Promise<ApiResponse<Organisation[]>> {
    const cacheKey = 'orgs_list';
    const cached = this.getCached<Organisation[]>(cacheKey);
    if (cached) {
      return { success: true, data: cached, source: 'supabase' };
    }

    return this.dedupe(cacheKey, async () => {
      if (!supabase) {
        return { success: false, error: 'Supabase client is not configured.' };
      }
      try {
        const { data, error } = await supabase.from('organisations').select('*').order('created_at', { ascending: false });
        if (error) {
          console.warn('[ApiClient] Supabase organisations error:', error.message);
          return { success: false, error: error.message };
        }
        const mapped: Organisation[] = (data || []).map((d: any) => ({
          id: d.id,
          name: d.name,
          code: d.code,
          sector: d.sector || '',
          country: d.country || '',
          currency: d.currency || 'USD ($)',
          dateFormat: d.date_format || 'YYYY-MM-DD',
          createdAt: d.created_at,
          logoUrl: d.logo_url || undefined,
          isDemo: Boolean(d.is_demo)
        }));
        this.setCache(cacheKey, mapped);
        return { success: true, data: mapped, source: 'supabase' };
      } catch (e: any) {
        console.warn('[ApiClient] Supabase organisations query failed:', e);
        return { success: false, error: e.message || 'Failed to load organisations.' };
      }
    });
  }

  async getOrganisation(id: string): Promise<ApiResponse<Organisation | null>> {
    if (!id) return { success: true, data: null, source: 'supabase' };
    const cacheKey = `org_single_${id}`;
    const cached = this.getCached<Organisation>(cacheKey);
    if (cached) return { success: true, data: cached, source: 'supabase' };

    return this.dedupe(cacheKey, async () => {
      if (!supabase) {
        return { success: false, error: 'Supabase client is not configured.' };
      }
      try {
        const { data, error } = await supabase.from('organisations').select('*').eq('id', id).maybeSingle();
        if (error) {
          console.warn('[ApiClient] Supabase single organisation query error:', error.message);
          return { success: false, error: error.message };
        }
        if (!data) {
          return { success: true, data: null, source: 'supabase' };
        }
        const org: Organisation = {
          id: data.id,
          name: data.name,
          code: data.code,
          sector: data.sector || '',
          country: data.country || '',
          currency: data.currency || 'USD ($)',
          dateFormat: data.date_format || 'YYYY-MM-DD',
          createdAt: data.created_at,
          logoUrl: data.logo_url || undefined,
          isDemo: Boolean(data.is_demo)
        };
        this.setCache(cacheKey, org);
        return { success: true, data: org, source: 'supabase' };
      } catch (e: any) {
        console.warn('[ApiClient] Supabase single organisation query exception:', e);
        return { success: false, error: e.message || 'Failed to load organisation.' };
      }
    });
  }

  async saveOrganisation(org: Organisation): Promise<ApiResponse<Organisation>> {
    this.invalidateCache('org');
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const baseRow = {
        id: org.id,
        name: org.name,
        code: org.code,
        sector: org.sector || null,
        country: org.country || null,
        currency: org.currency || 'USD ($)',
        date_format: org.dateFormat || 'YYYY-MM-DD',
        is_demo: Boolean(org.isDemo)
      };
      const extendedRow = {
        ...baseRow,
        logo_url: org.logoUrl || null
      };
      let { error } = await supabase.from('organisations').upsert(extendedRow);
      if (error && isMissingColumnError(error)) {
        const retry = await supabase.from('organisations').upsert(baseRow);
        error = retry.error;
      }
      if (error) {
        console.error('[ApiClient] Supabase save organisation error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: org, source: 'supabase' };
    } catch (e: any) {
      console.error('[ApiClient] Supabase save organisation failed:', e);
      return { success: false, error: e.message || 'Failed to save organisation.' };
    }
  }

  async uploadOrganisationLogo(organisationId: string, file: File): Promise<ApiResponse<string>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
      const path = `${organisationId}/logo_${Date.now()}.${ext}`;
      const { error: uploadError } = await supabase.storage
        .from('meal-assets')
        .upload(path, file, { upsert: true, contentType: file.type || 'image/png' });

      if (uploadError) {
        return { success: false, error: uploadError.message };
      }

      const { data: urlData } = supabase.storage.from('meal-assets').getPublicUrl(path);
      const publicUrl = urlData?.publicUrl;
      if (!publicUrl) {
        return { success: false, error: 'Logo uploaded but public URL could not be resolved.' };
      }

      this.invalidateCache('org');
      await supabase.from('organisations').update({ logo_url: publicUrl }).eq('id', organisationId);
      return { success: true, data: publicUrl, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to upload organisation logo.' };
    }
  }

  // ==================== PROJECTS ====================
  async getProjectsPage(params: {
    organisationId?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ApiResponse<PaginatedResult<Project>>> {
    const page = Math.max(1, params.page || 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize || 50));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const cacheKey = `projects_page_${params.organisationId || 'all'}_${page}_${pageSize}`;
    const cached = this.getCached<PaginatedResult<Project>>(cacheKey);
    if (cached) {
      return { success: true, data: cached, source: 'supabase' };
    }

    return this.dedupe(cacheKey, async () => {
      if (!supabase) {
        return { success: false, error: 'Supabase client is not configured.' };
      }
      try {
        let q = supabase
          .from('projects')
          .select('*', { count: 'exact' })
          .order('created_at', { ascending: false })
          .range(from, to);

        if (params.organisationId) {
          q = q.eq('organisation_id', params.organisationId);
        }

        const { data, error, count } = await q;
        if (error) {
          console.warn('[ApiClient] Supabase projects error:', error.message);
          return { success: false, error: error.message };
        }
        const items: Project[] = (data || []).map((d: any) => ({
          id: d.id,
          name: d.name,
          description: d.description || '',
          startDate: d.start_date,
          endDate: d.end_date,
          organisationId: d.organisation_id,
          code: d.code,
          sector: d.sector,
          location: d.location,
          budget: d.budget ? Number(d.budget) : undefined,
          currency: d.currency,
          status: d.status,
          managerName: d.manager_name,
          tocGraph: d.toc_graph && typeof d.toc_graph === 'object' ? d.toc_graph : { nodes: [], edges: [] }
        }));
        const totalCount = typeof count === 'number' ? count : items.length;
        const result: PaginatedResult<Project> = {
          items,
          totalCount,
          page,
          pageSize,
          hasMore: from + items.length < totalCount
        };
        this.setCache(cacheKey, result);
        return { success: true, data: result, source: 'supabase' };
      } catch (e: any) {
        console.warn('[ApiClient] Supabase projects query failed:', e);
        return { success: false, error: e.message || 'Failed to load projects.' };
      }
    });
  }

  async getProjects(orgId?: string): Promise<ApiResponse<Project[]>> {
    const res = await this.getProjectsPage({ organisationId: orgId, page: 1, pageSize: 100 });
    if (!res.success) {
      return { success: false, error: res.error };
    }
    return { success: true, data: res.data?.items || [], source: 'supabase' };
  }

  async saveProject(project: Project): Promise<ApiResponse<Project>> {
    this.invalidateCache('projects');
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    if (!project.organisationId) {
      return { success: false, error: 'Project must belong to an assigned organisation.' };
    }
    try {
      const baseRow = {
        id: project.id,
        organisation_id: project.organisationId,
        name: project.name,
        description: project.description,
        start_date: project.startDate,
        end_date: project.endDate,
        code: project.code || null,
        sector: project.sector || null,
        location: project.location || null,
        budget: project.budget !== undefined ? Number(project.budget) : null,
        currency: project.currency || 'USD ($)',
        status: project.status || 'Active',
        manager_name: project.managerName || null,
        updated_at: new Date().toISOString()
      };
      const extendedRow = {
        ...baseRow,
        toc_graph: project.tocGraph || { nodes: [], edges: [] }
      };
      let { error } = await supabase.from('projects').upsert(extendedRow);
      if (error && isMissingColumnError(error)) {
        const retry = await supabase.from('projects').upsert(baseRow);
        error = retry.error;
      }
      if (error) {
        console.error('[ApiClient] Supabase save project error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: project, source: 'supabase' };
    } catch (e: any) {
      console.error('[ApiClient] Supabase save project exception:', e);
      return { success: false, error: e.message || 'Failed to save project.' };
    }
  }

  async saveProjectTocGraph(projectId: string, tocGraph: TocGraph): Promise<ApiResponse<TocGraph>> {
    this.invalidateCache('projects');
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const { error } = await supabase
        .from('projects')
        .update({ toc_graph: tocGraph, updated_at: new Date().toISOString() })
        .eq('id', projectId);
      if (error) {
        if (isMissingColumnError(error)) {
          return {
            success: false,
            error: 'Run supabase_migrations_v3_flexible_meal.sql in Supabase SQL Editor to add projects.toc_graph.'
          };
        }
        return { success: false, error: error.message };
      }
      return { success: true, data: tocGraph, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to save Theory of Change graph.' };
    }
  }

  async deleteProject(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    this.invalidateCache('projects');
    this.invalidateCache('indicators');
    this.invalidateCache('datapoints');
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const { error } = await supabase.from('projects').delete().eq('id', id);
      if (error) {
        console.error('[ApiClient] Supabase delete project error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase delete project error:', e);
      return { success: false, error: e.message || 'Failed to delete project.' };
    }
  }

  // ==================== INDICATORS ====================
  private mapIndicatorRow(d: any): Indicator {
    const dataType = normalizeIndicatorDataType(d.data_type);
    const parseOptNum = (v: any): number | undefined => {
      if (v === null || v === undefined || v === '') return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };

    let targetValue: number | string = d.target_value ?? 0;
    if (dataType !== IndicatorDataType.Text && typeof targetValue !== 'number') {
      const parsedTarget = Number(String(targetValue).replace(/,/g, ''));
      if (String(targetValue).trim() !== '' && Number.isFinite(parsedTarget)) {
        targetValue = parsedTarget;
      }
    }

    let baselineValue: number | string | undefined = d.baseline_value ?? undefined;
    if (baselineValue !== undefined && baselineValue !== null && typeof baselineValue !== 'number') {
      const parsedBaseline = Number(String(baselineValue).replace(/,/g, ''));
      if (String(baselineValue).trim() !== '' && Number.isFinite(parsedBaseline)) {
        baselineValue = parsedBaseline;
      }
    }

    return {
      id: d.id,
      projectId: d.project_id,
      code: d.code,
      name: d.name,
      description: d.description || '',
      unitOfMeasure: d.unit_of_measure,
      dataType,
      targetValue,
      baselineValue,
      baselineDate: d.baseline_date,
      directionality: d.directionality || 'higher_is_better',
      sector: d.sector,
      frequency: d.frequency,
      responsibleOfficer: d.responsible_officer,
      calculationFormula: d.calculation_formula,
      aggregationType: d.aggregation_type,
      minValue: parseOptNum(d.min_value),
      maxValue: parseOptNum(d.max_value),
      targetRangeMin: parseOptNum(d.target_range_min),
      targetRangeMax: parseOptNum(d.target_range_max),
      targetPeriod: d.target_period,
      statusThresholds: parsePersistedStatusThresholds(d.status_thresholds),
      objectiveId: d.objective_id || undefined,
      frameworkLevel: d.framework_level || undefined,
      collectionMethod: d.collection_method || undefined,
      pirsMetadata: d.pirs_metadata || undefined,
      logframeItemId: d.logframe_item_id || null,
      calculationMode:
        d.calculation_mode === 'dataset_aggregate' || d.calculation_mode === 'dataset_pre_post'
          ? 'dataset_aggregate'
          : 'manual_aggregate',
      unit: d.unit || d.unit_of_measure,
      direction: d.direction || (d.directionality === 'lower_is_better' ? 'decrease' : d.directionality === 'target_range' ? 'maintain' : 'increase')
    };
  }

  async getIndicatorsPage(params: {
    projectId?: string;
    projectIds?: string[];
    searchTerm?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ApiResponse<PaginatedResult<Indicator>>> {
    const page = Math.max(1, params.page || 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize || 100));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    // Strict tenant safety: empty projectIds scope immediately returns empty page without scanning DB
    if (!params.projectId && params.projectIds && params.projectIds.length === 0) {
      return {
        success: true,
        data: { items: [], totalCount: 0, page, pageSize, hasMore: false },
        source: 'supabase'
      };
    }

    const scopeKey = params.projectId
      ? `p_${params.projectId}`
      : params.projectIds
      ? `ps_${params.projectIds.slice().sort().join(',')}`
      : 'all';
    const searchKey = params.searchTerm ? `_q_${params.searchTerm.trim().toLowerCase()}` : '';
    const cacheKey = `indicators_page_${scopeKey}${searchKey}_${page}_${pageSize}`;
    const cached = this.getCached<PaginatedResult<Indicator>>(cacheKey);
    if (cached) return { success: true, data: cached, source: 'supabase' };

    return this.dedupe(cacheKey, async () => {
      if (!supabase) {
        return { success: false, error: 'Supabase client is not configured.' };
      }
      try {
        let q = supabase
          .from('indicators')
          .select('*', { count: 'exact' })
          .order('created_at', { ascending: false })
          .range(from, to);

        if (params.projectId) {
          q = q.eq('project_id', params.projectId);
        } else if (params.projectIds && params.projectIds.length > 0) {
          q = q.in('project_id', params.projectIds);
        }

        if (params.searchTerm && params.searchTerm.trim()) {
          q = q.ilike('name', `%${params.searchTerm.trim()}%`);
        }

        const { data, error, count } = await q;
        if (error) {
          console.warn('[ApiClient] Supabase indicators error:', error.message);
          return { success: false, error: error.message };
        }
        const items = (data || []).map(d => this.mapIndicatorRow(d));
        const totalCount = typeof count === 'number' ? count : items.length;
        const result: PaginatedResult<Indicator> = {
          items,
          totalCount,
          page,
          pageSize,
          hasMore: from + items.length < totalCount
        };
        this.setCache(cacheKey, result);
        return { success: true, data: result, source: 'supabase' };
      } catch (e: any) {
        console.warn('[ApiClient] Supabase indicators query error:', e);
        return { success: false, error: e.message || 'Failed to load indicators.' };
      }
    });
  }

  async getIndicators(projectId?: string, projectIds?: string[]): Promise<ApiResponse<Indicator[]>> {
    const res = await this.getIndicatorsPage({ projectId, projectIds, page: 1, pageSize: 200 });
    if (!res.success) {
      return { success: false, error: res.error };
    }
    return { success: true, data: res.data?.items || [], source: 'supabase' };
  }

  async saveIndicator(indicator: Indicator): Promise<ApiResponse<Indicator>> {
    this.invalidateCache('indicators');
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const parsedTarget = Number(String(indicator.targetValue ?? 0).replace(/,/g, ''));
      const parsedBaseline = Number(String(indicator.baselineValue ?? 0).replace(/,/g, ''));
      const persistedThresholds = parsePersistedStatusThresholds(indicator.statusThresholds);

      const baseRow = {
        id: indicator.id,
        project_id: indicator.projectId,
        code: indicator.code || null,
        name: indicator.name,
        description: indicator.description || null,
        unit_of_measure: indicator.unitOfMeasure,
        data_type: normalizeIndicatorDataType(indicator.dataType),
        target_value: Number.isFinite(parsedTarget) ? parsedTarget : 0,
        baseline_value: Number.isFinite(parsedBaseline) ? parsedBaseline : 0,
        baseline_date: indicator.baselineDate || null,
        directionality: indicator.directionality || 'higher_is_better',
        sector: indicator.sector || null,
        frequency: indicator.frequency || null,
        responsible_officer: indicator.responsibleOfficer || null,
        calculation_formula: indicator.calculationFormula || null,
        aggregation_type: indicator.aggregationType || 'Sum',
        target_period: indicator.targetPeriod || 'cumulative',
        status_thresholds: persistedThresholds || resolveStatusThresholds(indicator.statusThresholds)
      };
      const extendedRow = {
        ...baseRow,
        objective_id: indicator.objectiveId || null,
        framework_level: indicator.frameworkLevel || null,
        collection_method: indicator.collectionMethod || null,
        pirs_metadata: indicator.pirsMetadata || {},
        logframe_item_id: indicator.logframeItemId || null,
        calculation_mode: indicator.calculationMode || 'manual_aggregate',
        unit: indicator.unit || indicator.unitOfMeasure,
        direction:
          indicator.direction ||
          (indicator.directionality === 'lower_is_better'
            ? 'decrease'
            : indicator.directionality === 'target_range'
            ? 'maintain'
            : 'increase')
      };
      let { data: savedRow, error } = await supabase
        .from('indicators')
        .upsert(extendedRow)
        .select('*')
        .maybeSingle();
      if (error && isMissingColumnError(error)) {
        const legacyExtended = {
          ...baseRow,
          objective_id: indicator.objectiveId || null,
          framework_level: indicator.frameworkLevel || null,
          collection_method: indicator.collectionMethod || null,
          pirs_metadata: indicator.pirsMetadata || {}
        };
        const retryExt = await supabase
          .from('indicators')
          .upsert(legacyExtended)
          .select('*')
          .maybeSingle();
        savedRow = retryExt.data;
        error = retryExt.error;
      }
      if (error && isMissingColumnError(error)) {
        const retry = await supabase
          .from('indicators')
          .upsert(baseRow)
          .select('*')
          .maybeSingle();
        savedRow = retry.data;
        error = retry.error;
      }
      if (error) {
        console.error('[ApiClient] Supabase save indicator error:', error.message);
        return { success: false, error: error.message };
      }
      if (!savedRow) {
        const msg = 'Indicator changes could not be verified in Supabase after saving. Please check database RLS policies.';
        console.error('[ApiClient]', msg);
        return { success: false, error: msg };
      }
      return { success: true, data: this.mapIndicatorRow(savedRow), source: 'supabase' };
    } catch (e: any) {
      console.error('[ApiClient] Supabase save indicator exception:', e);
      return { success: false, error: e.message || 'Failed to save indicator.' };
    }
  }

  async deleteIndicator(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    this.invalidateCache('indicators');
    this.invalidateCache('datapoints');
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const { error } = await supabase.from('indicators').delete().eq('id', id);
      if (error) {
        console.error('[ApiClient] Supabase delete indicator error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase delete indicator error:', e);
      return { success: false, error: e.message || 'Failed to delete indicator.' };
    }
  }

  // ==================== DATA POINTS ====================
  private mapDataPointRow(d: any): DataPoint {
    const rawTags = d.tags && typeof d.tags === 'object' ? { ...d.tags } : {};
    const textActual = rawTags._textValue;
    if ('_textValue' in rawTags) {
      delete rawTags._textValue;
    }

    const parseOptNum = (v: any): number | undefined => {
      if (v === null || v === undefined || v === '') return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };

    let resolvedActualValue: number | string = textActual !== undefined ? textActual : d.actual_value;
    if (textActual === undefined && resolvedActualValue !== null && resolvedActualValue !== undefined && typeof resolvedActualValue !== 'number') {
      const cleaned = String(resolvedActualValue).replace(/,/g, '').trim();
      const parsed = Number(cleaned);
      if (cleaned !== '' && Number.isFinite(parsed)) {
        resolvedActualValue = parsed;
      }
    }

    return {
      id: d.id,
      indicatorId: d.indicator_id,
      projectId: d.project_id || undefined,
      actualValue: resolvedActualValue,
      collectionDate: d.collection_date,
      notes: d.notes,
      numerator: parseOptNum(d.numerator),
      denominator: parseOptNum(d.denominator),
      verificationStatus: d.verification_status,
      verifiedBy: d.verified_by,
      submissionId: d.submission_id || undefined,
      koboSubmissionId: d.kobo_submission_id || undefined,
      sourceType: d.source_type || undefined,
      tags: rawTags,
      disaggregatedValues: d.disaggregated_values || {}
    };
  }

  async getDataPointsPage(params: {
    indicatorId?: string;
    indicatorIds?: string[];
    projectId?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ApiResponse<PaginatedResult<DataPoint>>> {
    const page = Math.max(1, params.page || 1);
    const pageSize = Math.min(500, Math.max(1, params.pageSize || 200));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    // Prevent full-table scan when a scoped project has zero indicators
    if (!params.indicatorId && params.indicatorIds && params.indicatorIds.length === 0) {
      return {
        success: true,
        data: { items: [], totalCount: 0, page, pageSize, hasMore: false },
        source: 'supabase'
      };
    }

    const indScope = params.indicatorId
      ? `i_${params.indicatorId}`
      : params.indicatorIds
      ? `is_${params.indicatorIds.slice().sort().join(',')}`
      : 'all';
    const cacheKey = `datapoints_page_${indScope}_p_${params.projectId || 'all'}_${page}_${pageSize}`;
    const cached = this.getCached<PaginatedResult<DataPoint>>(cacheKey);
    if (cached) return { success: true, data: cached, source: 'supabase' };

    return this.dedupe(cacheKey, async () => {
      if (!supabase) {
        return { success: false, error: 'Supabase client is not configured.' };
      }
      try {
        let q = supabase
          .from('data_points')
          .select('*', { count: 'exact' })
          .order('collection_date', { ascending: false })
          .order('created_at', { ascending: false })
          .range(from, to);

        if (params.indicatorId) {
          q = q.eq('indicator_id', params.indicatorId);
        } else if (params.indicatorIds && params.indicatorIds.length > 0) {
          q = q.in('indicator_id', params.indicatorIds);
        } else if (params.projectId) {
          q = q.eq('project_id', params.projectId);
        }

        const { data, error, count } = await q;
        if (error) {
          console.warn('[ApiClient] Supabase data points error:', error.message);
          return { success: false, error: error.message };
        }
        const items = (data || []).map(d => this.mapDataPointRow(d));
        const totalCount = typeof count === 'number' ? count : items.length;
        const result: PaginatedResult<DataPoint> = {
          items,
          totalCount,
          page,
          pageSize,
          hasMore: from + items.length < totalCount
        };
        this.setCache(cacheKey, result);
        return { success: true, data: result, source: 'supabase' };
      } catch (e: any) {
        console.warn('[ApiClient] Supabase data points query error:', e);
        return { success: false, error: e.message || 'Failed to load data points.' };
      }
    });
  }

  async getDataPoints(indicatorId?: string, projectId?: string, indicatorIds?: string[]): Promise<ApiResponse<DataPoint[]>> {
    const res = await this.getDataPointsPage({ indicatorId, projectId, indicatorIds, page: 1, pageSize: 200 });
    if (!res.success) {
      return { success: false, error: res.error };
    }
    return { success: true, data: res.data?.items || [], source: 'supabase' };
  }

  async getBoundedDataPointsForIndicators(indicatorIds: string[], limitPerBatch = 250): Promise<ApiResponse<DataPoint[]>> {
    if (indicatorIds.length === 0) {
      return { success: true, data: [], source: 'supabase' };
    }
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const allItems: DataPoint[] = [];
      const chunkSize = 75;
      for (let i = 0; i < indicatorIds.length; i += chunkSize) {
        const chunk = indicatorIds.slice(i, i + chunkSize);
        const { data, error } = await supabase
          .from('data_points')
          .select('*')
          .in('indicator_id', chunk)
          .order('collection_date', { ascending: false })
          .order('created_at', { ascending: false })
          .range(0, limitPerBatch - 1);

        if (error) {
          return { success: false, error: error.message };
        }
        if (data) {
          allItems.push(...data.map(d => this.mapDataPointRow(d)));
        }
      }
      return { success: true, data: allItems, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load portfolio data points.' };
    }
  }

  async saveDataPoint(dataPoint: DataPoint): Promise<ApiResponse<DataPoint>> {
    this.invalidateCache('datapoints');
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      let resolvedProjectId = dataPoint.projectId || null;
      if (!resolvedProjectId && dataPoint.indicatorId) {
        try {
          const { data: indRow } = await supabase
            .from('indicators')
            .select('project_id')
            .eq('id', dataPoint.indicatorId)
            .maybeSingle();
          if (indRow?.project_id) {
            resolvedProjectId = indRow.project_id;
          }
        } catch {
          // ignore lookup failure and allow explicit upsert error if RLS requires project_id
        }
      }

      const rawStr = String(dataPoint.actualValue ?? '').trim();
      const cleanedNum = rawStr === '' ? NaN : Number(rawStr.replace(/,/g, ''));
      const isTextValue = typeof dataPoint.actualValue === 'string' && rawStr !== '' && isNaN(cleanedNum);

      const safeTags: Record<string, any> = { ...(dataPoint.tags || {}) };
      if (isTextValue) {
        safeTags._textValue = dataPoint.actualValue;
      }

      const safeDate =
        dataPoint.collectionDate && /^\d{4}-\d{2}-\d{2}/.test(dataPoint.collectionDate)
          ? dataPoint.collectionDate.slice(0, 10)
          : new Date().toISOString().split('T')[0];

      const baseRow = {
        id: dataPoint.id,
        indicator_id: dataPoint.indicatorId,
        project_id: resolvedProjectId,
        actual_value: isTextValue ? 0 : (isNaN(cleanedNum) ? 0 : cleanedNum),
        collection_date: safeDate,
        notes: dataPoint.notes || null,
        numerator: dataPoint.numerator !== undefined ? Number(dataPoint.numerator) : null,
        denominator: dataPoint.denominator !== undefined ? Number(dataPoint.denominator) : null,
        verification_status: dataPoint.verificationStatus || 'verified',
        verified_by: dataPoint.verifiedBy || null,
        tags: safeTags,
        disaggregated_values: dataPoint.disaggregatedValues || {}
      };
      const extendedRow = {
        ...baseRow,
        submission_id: dataPoint.submissionId || null,
        kobo_submission_id: dataPoint.koboSubmissionId || null,
        source_type: dataPoint.sourceType || (dataPoint.submissionId ? 'native_form' : 'manual')
      };

      let { data: savedRow, error } = await supabase
        .from('data_points')
        .upsert(extendedRow)
        .select('*')
        .maybeSingle();

      if (error && isMissingColumnError(error)) {
        const retry = await supabase
          .from('data_points')
          .upsert(baseRow)
          .select('*')
          .maybeSingle();
        savedRow = retry.data;
        error = retry.error;
      }

      if (error) {
        console.error('[ApiClient] Supabase save data point error:', error.message);
        return { success: false, error: error.message };
      }

      if (!savedRow) {
        const msg = 'Data point could not be verified in Supabase after saving. Please check database RLS policies.';
        console.error('[ApiClient]', msg);
        return { success: false, error: msg };
      }

      return { success: true, data: this.mapDataPointRow(savedRow), source: 'supabase' };
    } catch (e: any) {
      console.error('[ApiClient] Supabase save data point exception:', e);
      return { success: false, error: e.message || 'Failed to save data point.' };
    }
  }

  async deleteDataPoint(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    this.invalidateCache('datapoints');
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const { error } = await supabase.from('data_points').delete().eq('id', id);
      if (error) {
        console.error('[ApiClient] Supabase delete data point error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase delete data point error:', e);
      return { success: false, error: e.message || 'Failed to delete data point.' };
    }
  }

  // ==================== FRAMEWORKS ====================
  async getTheoryOfChange(projectId: string): Promise<TheoryOfChangeFramework | null> {
    if (!supabase) return null;
    const { data, error } = await supabase.from('theories_of_change').select('*').eq('project_id', projectId).maybeSingle();
    if (error) {
      console.warn('[ApiClient] Supabase ToC query error:', error.message);
      throw new Error(error.message);
    }
    if (!data) return null;
    return {
      id: data.id,
      projectId: data.project_id,
      inputs: data.inputs || '',
      activities: data.activities || '',
      outputs: data.outputs || '',
      outcomes: data.outcomes || '',
      impact: data.impact || '',
      assumptions: data.assumptions || '',
      lastUpdated: data.last_updated
    };
  }

  async saveTheoryOfChange(data: TheoryOfChangeFramework): Promise<ApiResponse<null>> {
    if (!supabase) {
      return { success: false, error: 'Database client is unavailable.' };
    }
    try {
      const { error } = await supabase.from('theories_of_change').upsert({
        id: data.id || `toc_${data.projectId}`,
        project_id: data.projectId,
        inputs: data.inputs,
        activities: data.activities,
        outputs: data.outputs,
        outcomes: data.outcomes,
        impact: data.impact,
        assumptions: data.assumptions,
        last_updated: new Date().toISOString()
      }, { onConflict: 'project_id' });
      if (error) {
        return { success: false, error: error.message };
      }
      return { success: true, data: null, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase save ToC error:', e);
      return { success: false, error: e.message || 'Failed to save Theory of Change.' };
    }
  }

  async getLogFrame(projectId: string): Promise<LogFrameFramework | null> {
    if (!supabase) return null;
    const { data, error } = await supabase.from('logical_frameworks').select('*').eq('project_id', projectId).maybeSingle();
    if (error) {
      console.warn('[ApiClient] Supabase LogFrame query error:', error.message);
      throw new Error(error.message);
    }
    if (!data) return null;
    return {
      id: data.id,
      projectId: data.project_id,
      goal: data.goal || '',
      outcomes: data.outcomes || '',
      outputs: data.outputs || '',
      activities: data.activities || '',
      goalIndicators: data.goal_indicators || '',
      outcomeIndicators: data.outcome_indicators || '',
      outputIndicators: data.output_indicators || '',
      activityIndicators: data.activity_indicators || '',
      goalMov: data.goal_mov || '',
      outcomeMov: data.outcome_mov || '',
      outputMov: data.output_mov || '',
      activityMov: data.activity_mov || '',
      goalAssumptions: data.goal_assumptions || '',
      outcomeAssumptions: data.outcome_assumptions || '',
      outputAssumptions: data.output_assumptions || '',
      activityAssumptions: data.activity_assumptions || '',
      lastUpdated: data.last_updated
    };
  }

  async saveLogFrame(data: LogFrameFramework): Promise<ApiResponse<null>> {
    if (!supabase) {
      return { success: false, error: 'Database client is unavailable.' };
    }
    try {
      const { error } = await supabase.from('logical_frameworks').upsert({
        id: data.id || `lf_${data.projectId}`,
        project_id: data.projectId,
        goal: data.goal,
        outcomes: data.outcomes,
        outputs: data.outputs,
        activities: data.activities,
        goal_indicators: data.goalIndicators,
        outcome_indicators: data.outcomeIndicators,
        output_indicators: data.outputIndicators,
        activity_indicators: data.activityIndicators,
        goal_mov: data.goalMov,
        outcome_mov: data.outcomeMov,
        output_mov: data.outputMov,
        activity_mov: data.activityMov,
        goal_assumptions: data.goalAssumptions,
        outcome_assumptions: data.outcomeAssumptions,
        output_assumptions: data.outputAssumptions,
        activity_assumptions: data.activityAssumptions,
        last_updated: new Date().toISOString()
      }, { onConflict: 'project_id' });
      if (error) {
        return { success: false, error: error.message };
      }
      return { success: true, data: null, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase save LogFrame error:', e);
      return { success: false, error: e.message || 'Failed to save LogFrame.' };
    }
  }

  async getResultsChain(projectId: string): Promise<ResultsChainFramework | null> {
    if (!supabase) return null;
    const { data, error } = await supabase.from('results_chains').select('*').eq('project_id', projectId).maybeSingle();
    if (error) {
      console.warn('[ApiClient] Supabase Results Chain query error:', error.message);
      throw new Error(error.message);
    }
    if (!data) return null;
    return {
      id: data.id,
      projectId: data.project_id,
      inputs: data.inputs || '',
      activities: data.activities || '',
      outputs: data.outputs || '',
      shortTermOutcomes: data.short_term_outcomes || '',
      mediumTermOutcomes: data.medium_term_outcomes || '',
      longTermImpact: data.long_term_impact || '',
      lastUpdated: data.last_updated
    };
  }

  async saveResultsChain(data: ResultsChainFramework): Promise<ApiResponse<null>> {
    if (!supabase) {
      return { success: false, error: 'Database client is unavailable.' };
    }
    try {
      const { error } = await supabase.from('results_chains').upsert({
        id: data.id || `rc_${data.projectId}`,
        project_id: data.projectId,
        inputs: data.inputs,
        activities: data.activities,
        outputs: data.outputs,
        short_term_outcomes: data.shortTermOutcomes,
        medium_term_outcomes: data.mediumTermOutcomes,
        long_term_impact: data.longTermImpact,
        last_updated: new Date().toISOString()
      }, { onConflict: 'project_id' });
      if (error) {
        return { success: false, error: error.message };
      }
      return { success: true, data: null, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase save Results Chain error:', e);
      return { success: false, error: e.message || 'Failed to save Results Chain.' };
    }
  }

  // ==================== FORMS & SUBMISSIONS ====================
  async getCollectionForms(projectId?: string): Promise<ApiResponse<CollectionForm[]>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      let q = supabase.from('collection_forms').select('*').order('created_at', { ascending: false });
      if (projectId) q = q.eq('project_id', projectId);
      const { data, error } = await q;
      if (error) {
        return { success: false, error: error.message };
      }
      const mapped: CollectionForm[] = (data || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id,
        title: d.title,
        description: d.description || '',
        version: d.version || 1,
        status: d.status || 'draft',
        fields: d.fields || [],
        createdAt: d.created_at,
        publishedAt: d.published_at,
        targetSubmissions: d.target_submissions
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase forms query error:', e);
      return { success: false, error: e.message || 'Failed to load forms.' };
    }
  }

  async saveCollectionForm(form: CollectionForm): Promise<ApiResponse<CollectionForm>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const row = {
        id: form.id,
        project_id: form.projectId,
        title: form.title,
        description: form.description || null,
        version: form.version || 1,
        status: form.status || 'published',
        fields: form.fields || [],
        target_submissions: form.targetSubmissions || null,
        created_at: form.createdAt || new Date().toISOString()
      };
      const { error } = await supabase.from('collection_forms').upsert(row);
      if (error) {
        console.error('[ApiClient] Supabase save form error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: form, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase save form error:', e);
      return { success: false, error: e.message || 'Failed to save form.' };
    }
  }

  async deleteCollectionForm(formId: string): Promise<ApiResponse<{ deleted: boolean }>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const { error } = await supabase.from('collection_forms').delete().eq('id', formId);
      if (error) {
        console.warn('[ApiClient] Supabase delete form error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase delete form error:', e);
      return { success: false, error: e.message || 'Failed to delete form.' };
    }
  }

  async getFormSubmissionsPage(params: {
    projectId?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ApiResponse<PaginatedResult<FormSubmission>>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    const page = Math.max(1, params.page || 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize || 25));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    try {
      let q = supabase
        .from('form_submissions')
        .select('*', { count: 'exact' })
        .order('submission_date', { ascending: false })
        .range(from, to);

      if (params.projectId) q = q.eq('project_id', params.projectId);
      if (params.status && params.status !== 'all') q = q.eq('status', params.status);

      const { data, error, count } = await q;
      if (error) {
        console.warn('[ApiClient] Supabase submissions query error:', error.message);
        return { success: false, error: error.message };
      }
      const items: FormSubmission[] = (data || []).map((d: any) => ({
        id: d.id,
        formId: d.form_id,
        projectId: d.project_id,
        enumeratorId: d.enumerator_id || '',
        enumeratorName: d.enumerator_name || 'Field Enumerator',
        submissionDate: d.submission_date,
        status: d.status || 'submitted',
        data: d.data || {},
        reviewerName: d.reviewer_name,
        approvedAt: d.approved_at,
        reviewNotes: d.review_notes,
        gpsLocation: d.gps_location,
        externalSource: d.external_source || undefined,
        externalSubmissionId: d.external_submission_id || undefined,
        externalVersionId: d.external_version_id || undefined,
        rawPayload: d.raw_payload || undefined,
        syncConflictStatus: d.sync_conflict_status || undefined,
        externalModifiedAt: d.external_modified_at || undefined
      }));
      const totalCount = typeof count === 'number' ? count : items.length;
      return {
        success: true,
        data: {
          items,
          totalCount,
          page,
          pageSize,
          hasMore: from + items.length < totalCount
        },
        source: 'supabase'
      };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase submissions query failed:', e);
      return { success: false, error: e.message || 'Failed to load form submissions.' };
    }
  }

  async getCollectionFormSubmissionCounts(projectId: string): Promise<ApiResponse<Record<string, number>>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const { data, error } = await supabase
        .from('form_submissions')
        .select('form_id')
        .eq('project_id', projectId)
        .range(0, 4999);

      if (error) {
        return { success: false, error: error.message };
      }
      const counts: Record<string, number> = {};
      for (const row of data || []) {
        const fid = (row as any).form_id;
        if (fid) counts[fid] = (counts[fid] || 0) + 1;
      }
      return { success: true, data: counts, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to count submissions.' };
    }
  }

  async getFormSubmissions(projectId?: string): Promise<ApiResponse<FormSubmission[]>> {
    const res = await this.getFormSubmissionsPage({ projectId, page: 1, pageSize: 100 });
    if (!res.success) {
      return { success: false, error: res.error };
    }
    return { success: true, data: res.data?.items || [], source: 'supabase' };
  }

  async getFormSubmissionById(id: string): Promise<ApiResponse<FormSubmission | null>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const { data, error } = await supabase
        .from('form_submissions')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error) {
        return { success: false, error: error.message };
      }
      if (!data) {
        return { success: true, data: null, source: 'supabase' };
      }

      return {
        success: true,
        data: {
          id: data.id,
          formId: data.form_id,
          projectId: data.project_id,
          enumeratorId: data.enumerator_id || '',
          enumeratorName: data.enumerator_name || 'Field Enumerator',
          submissionDate: data.submission_date,
          status: data.status || 'submitted',
          data: data.data || {},
          reviewerName: data.reviewer_name,
          approvedAt: data.approved_at,
          reviewNotes: data.review_notes,
          gpsLocation: data.gps_location,
          externalSource: data.external_source || undefined,
          externalSubmissionId: data.external_submission_id || undefined,
          externalVersionId: data.external_version_id || undefined,
          rawPayload: data.raw_payload || undefined,
          syncConflictStatus: data.sync_conflict_status || undefined,
          externalModifiedAt: data.external_modified_at || undefined
        },
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to query submission by ID.' };
    }
  }

  async saveFormSubmission(sub: FormSubmission): Promise<ApiResponse<FormSubmission>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sub.enumeratorId);
      const validEnumId = isUuid ? sub.enumeratorId : '00000000-0000-0000-0000-000000000001';

      const baseRow = {
        id: sub.id,
        form_id: sub.formId,
        project_id: sub.projectId,
        enumerator_id: validEnumId,
        enumerator_name: sub.enumeratorName || 'Field Enumerator',
        submission_date: sub.submissionDate || new Date().toISOString(),
        status: sub.status || 'submitted',
        data: sub.data || {},
        reviewer_name: sub.reviewerName || null,
        approved_at: sub.approvedAt || null,
        review_notes: sub.reviewNotes || null,
        gps_location: sub.gpsLocation || null
      };
      const extendedRow = {
        ...baseRow,
        external_source: sub.externalSource || 'native',
        external_submission_id: sub.externalSubmissionId || null,
        external_version_id: sub.externalVersionId || null,
        raw_payload: sub.rawPayload || null,
        sync_conflict_status: sub.syncConflictStatus || 'none',
        external_modified_at: sub.externalModifiedAt || null
      };
      let { error } = await supabase.from('form_submissions').upsert(extendedRow);
      if (error && isMissingColumnError(error)) {
        const retry = await supabase.from('form_submissions').upsert(baseRow);
        error = retry.error;
      }
      if (error) {
        console.error('[ApiClient] Supabase save submission error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: sub, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase save submission error:', e);
      return { success: false, error: e.message || 'Failed to save form submission.' };
    }
  }

  // ==================== RISKS & SAFEGUARDING ====================
  async getRiskItems(projectId?: string): Promise<ApiResponse<RiskItem[]>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      let q = supabase.from('risk_items').select('*').order('review_date', { ascending: false });
      if (projectId) q = q.eq('project_id', projectId);
      const { data, error } = await q;
      if (error) {
        console.warn('[ApiClient] Supabase risks query error:', error.message);
        return { success: false, error: error.message };
      }
      const mapped: RiskItem[] = (data || []).map((d: any) => {
        const l = Number(d.likelihood) || 3;
        const i = Number(d.impact) || 3;
        return {
          id: d.id,
          projectId: d.project_id,
          title: d.title || 'Operational Risk',
          category: (d.category as RiskItem['category']) || 'Operational',
          likelihood: l,
          impact: i,
          rating: typeof d.rating === 'number' ? d.rating : l * i,
          earlyWarningIndicator: d.early_warning_indicator || undefined,
          mitigation: d.mitigation || '',
          owner: d.owner || '',
          status: (d.status === 'closed' || d.status === 'mitigated') ? d.status : 'active',
          reviewDate: d.review_date || new Date().toISOString().split('T')[0]
        };
      });
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase risks query error:', e);
      return { success: false, error: e.message || 'Failed to load risk register.' };
    }
  }

  async saveRiskItem(risk: RiskItem): Promise<ApiResponse<RiskItem>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const row = {
        id: risk.id,
        project_id: risk.projectId,
        title: risk.title,
        category: risk.category,
        likelihood: risk.likelihood,
        impact: risk.impact,
        early_warning_indicator: risk.earlyWarningIndicator || null,
        mitigation: risk.mitigation,
        owner: risk.owner,
        status: risk.status,
        review_date: risk.reviewDate || null
      };
      const { error } = await supabase.from('risk_items').upsert(row);
      if (error) {
        console.error('[ApiClient] Supabase save risk error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: risk, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase save risk error:', e);
      return { success: false, error: e.message || 'Failed to save risk entry.' };
    }
  }

  async deleteRiskItem(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const { error } = await supabase.from('risk_items').delete().eq('id', id);
      if (error) {
        console.error('[ApiClient] Supabase delete risk error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase delete risk error:', e);
      return { success: false, error: e.message || 'Failed to delete risk entry.' };
    }
  }

  async getSafeguardingComplaints(projectId?: string): Promise<ApiResponse<AccountabilityComplaint[]>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      let q = supabase.from('safeguarding_complaints').select('*').order('date_received', { ascending: false });
      if (projectId) q = q.eq('project_id', projectId);
      const { data, error } = await q;
      if (error) {
        console.warn('[ApiClient] Supabase complaints query error:', error.message);
        return { success: false, error: error.message };
      }
      const mapped: AccountabilityComplaint[] = (data || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id || '',
        referenceCode: d.reference_code || 'COMP-000',
        category: (d.category as AccountabilityComplaint['category']) || 'Feedback',
        channel: (d.channel as AccountabilityComplaint['channel']) || 'Digital Portal',
        isAnonymous: Boolean(d.is_anonymous),
        complainantName: d.complainant_name || undefined,
        description: d.description || '',
        isSafeguardingSensitive: Boolean(d.is_safeguarding_sensitive),
        status: d.status || 'received',
        assignedTo: d.assigned_to || 'Unassigned',
        dateReceived: d.date_received || new Date().toISOString().split('T')[0],
        resolutionSummary: d.resolution_summary || undefined,
        resolvedAt: d.resolved_at || undefined
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase complaints query error:', e);
      return { success: false, error: e.message || 'Failed to load complaints.' };
    }
  }

  async saveSafeguardingComplaint(complaint: AccountabilityComplaint): Promise<ApiResponse<AccountabilityComplaint>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const row = {
        id: complaint.id,
        project_id: complaint.projectId || null,
        reference_code: complaint.referenceCode,
        category: complaint.category,
        channel: complaint.channel,
        is_anonymous: Boolean(complaint.isAnonymous),
        complainant_name: complaint.isAnonymous ? null : (complaint.complainantName || null),
        description: complaint.description,
        is_safeguarding_sensitive: Boolean(complaint.isSafeguardingSensitive),
        status: complaint.status,
        assigned_to: complaint.assignedTo || null,
        date_received: complaint.dateReceived || new Date().toISOString().split('T')[0],
        resolution_summary: complaint.resolutionSummary || null,
        resolved_at: complaint.resolvedAt || null
      };
      const { error } = await supabase.from('safeguarding_complaints').upsert(row);
      if (error) {
        console.error('[ApiClient] Supabase save complaint error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: complaint, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase save complaint error:', e);
      return { success: false, error: e.message || 'Failed to save complaint.' };
    }
  }

  // ==================== EVALUATIONS ====================
  async getEvaluations(projectId?: string, projectIds?: string[]): Promise<ApiResponse<Evaluation[]>> {
    if (!projectId && projectIds && projectIds.length === 0) {
      return { success: true, data: [], source: 'supabase' };
    }
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      let q = supabase.from('evaluations').select('*').order('start_date', { ascending: false });
      if (projectId) {
        q = q.eq('project_id', projectId);
      } else if (projectIds && projectIds.length > 0) {
        q = q.in('project_id', projectIds);
      }
      const { data, error } = await q;
      if (error) {
        console.warn('[ApiClient] Supabase evaluations query error:', error.message);
        return { success: false, error: error.message };
      }
      const mapped: Evaluation[] = (data || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id,
        title: d.title,
        type: d.type || 'midterm',
        status: d.status || 'planned',
        leadEvaluator: d.lead_evaluator || '',
        budget: d.budget !== null && d.budget !== undefined ? Number(d.budget) : undefined,
        criteria: Array.isArray(d.criteria) ? d.criteria : ['Relevance', 'Effectiveness'],
        startDate: d.start_date || '',
        endDate: d.end_date || '',
        keyFindings: d.key_findings || '',
        recommendations: Array.isArray(d.recommendations)
          ? d.recommendations
          : (d.recommendations ? [d.recommendations] : []),
        reportUrl: d.report_url || undefined
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase evaluations query error:', e);
      return { success: false, error: e.message || 'Failed to load evaluations.' };
    }
  }

  async saveEvaluation(evaluation: Evaluation): Promise<ApiResponse<Evaluation>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const row = {
        id: evaluation.id,
        project_id: evaluation.projectId,
        title: evaluation.title,
        type: evaluation.type,
        status: evaluation.status || 'planned',
        lead_evaluator: evaluation.leadEvaluator || 'MEAL Unit',
        budget: evaluation.budget !== undefined && !isNaN(Number(evaluation.budget)) ? Number(evaluation.budget) : null,
        criteria: evaluation.criteria || [],
        key_findings: evaluation.keyFindings || null,
        recommendations: evaluation.recommendations || [],
        start_date: evaluation.startDate || null,
        end_date: evaluation.endDate || null,
        report_url: evaluation.reportUrl || null
      };
      const { error } = await supabase.from('evaluations').upsert(row);
      if (error) {
        console.error('[ApiClient] Supabase save evaluation error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: evaluation, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase save evaluation error:', e);
      return { success: false, error: e.message || 'Failed to save evaluation.' };
    }
  }

  async deleteEvaluation(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const { error } = await supabase.from('evaluations').delete().eq('id', id);
      if (error) {
        console.error('[ApiClient] Supabase delete evaluation error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase delete evaluation error:', e);
      return { success: false, error: e.message || 'Failed to delete evaluation.' };
    }
  }

  // ==================== SUCCESS STORIES & LESSONS ====================
  async getSuccessStories(projectId?: string): Promise<ApiResponse<SuccessStory[]>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      let q = supabase.from('success_stories').select('*').order('date_added', { ascending: false });
      if (projectId) q = q.eq('project_id', projectId);
      const { data, error } = await q;
      if (error) {
        console.warn('[ApiClient] Supabase success stories error:', error.message);
        return { success: false, error: error.message };
      }
      const mapped: SuccessStory[] = (data || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id,
        title: d.title,
        narrative: d.narrative || '',
        dateAdded: d.date_added || new Date().toISOString().split('T')[0]
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase success stories error:', e);
      return { success: false, error: e.message || 'Failed to load success stories.' };
    }
  }

  async saveSuccessStory(story: SuccessStory): Promise<ApiResponse<SuccessStory>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const row = {
        id: story.id,
        project_id: story.projectId,
        title: story.title,
        narrative: story.narrative,
        date_added: story.dateAdded || new Date().toISOString().split('T')[0]
      };
      const { error } = await supabase.from('success_stories').upsert(row);
      if (error) {
        console.error('[ApiClient] Supabase save story error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: story, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase save story error:', e);
      return { success: false, error: e.message || 'Failed to save success story.' };
    }
  }

  async deleteSuccessStory(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const { error } = await supabase.from('success_stories').delete().eq('id', id);
      if (error) {
        console.error('[ApiClient] Supabase delete story error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase delete story error:', e);
      return { success: false, error: e.message || 'Failed to delete success story.' };
    }
  }

  async getLessonsLearned(projectId?: string): Promise<ApiResponse<LessonLearned[]>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      let q = supabase.from('lessons_learned').select('*').order('date_documented', { ascending: false });
      if (projectId) q = q.eq('project_id', projectId);
      const { data, error } = await q;
      if (error) {
        console.warn('[ApiClient] Supabase lessons error:', error.message);
        return { success: false, error: error.message };
      }
      const mapped: LessonLearned[] = (data || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id,
        title: d.title,
        description: d.description || '',
        category: (['Positive', 'Negative', 'Neutral', 'Observation', 'Recommendation'].includes(d.category)
          ? d.category
          : 'Observation') as LessonLearned['category'],
        dateDocumented: d.date_documented || new Date().toISOString().split('T')[0]
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase lessons error:', e);
      return { success: false, error: e.message || 'Failed to load lessons learned.' };
    }
  }

  async saveLessonLearned(lesson: LessonLearned): Promise<ApiResponse<LessonLearned>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const row = {
        id: lesson.id,
        project_id: lesson.projectId,
        title: lesson.title,
        description: lesson.description,
        category: lesson.category,
        date_documented: lesson.dateDocumented || new Date().toISOString().split('T')[0]
      };
      const { error } = await supabase.from('lessons_learned').upsert(row);
      if (error) {
        console.error('[ApiClient] Supabase save lesson error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: lesson, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase save lesson error:', e);
      return { success: false, error: e.message || 'Failed to save lesson learned.' };
    }
  }

  async deleteLessonLearned(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const { error } = await supabase.from('lessons_learned').delete().eq('id', id);
      if (error) {
        console.error('[ApiClient] Supabase delete lesson error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase delete lesson error:', e);
      return { success: false, error: e.message || 'Failed to delete lesson learned.' };
    }
  }

  // ==================== GEO SITES ====================
  async getGeoSites(projectId?: string): Promise<ApiResponse<GeoSite[]>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      let q = supabase.from('geo_sites').select('*').order('name');
      if (projectId) q = q.eq('project_id', projectId);
      const { data, error } = await q;
      if (error) {
        console.warn('[ApiClient] Supabase geo sites error:', error.message);
        return { success: false, error: error.message };
      }
      const mapped: GeoSite[] = (data || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id,
        name: d.name,
        type: d.type || 'health_facility',
        district: d.district || '',
        latitude: Number(d.latitude),
        longitude: Number(d.longitude),
        beneficiariesTargeted: Number(d.beneficiaries_targeted) || 0,
        indicatorsMeasured: d.indicators_measured || []
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase geo sites error:', e);
      return { success: false, error: e.message || 'Failed to load geographic sites.' };
    }
  }

  async saveGeoSite(site: GeoSite): Promise<ApiResponse<GeoSite>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const row = {
        id: site.id,
        project_id: site.projectId,
        name: site.name,
        type: site.type,
        district: site.district,
        latitude: site.latitude,
        longitude: site.longitude,
        beneficiaries_targeted: site.beneficiariesTargeted || 0,
        indicators_measured: site.indicatorsMeasured || []
      };
      const { error } = await supabase.from('geo_sites').upsert(row);
      if (error) {
        console.error('[ApiClient] Supabase save geo site error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: site, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase save geo site error:', e);
      return { success: false, error: e.message || 'Failed to save geographic site.' };
    }
  }

  // ==================== MEAL REPORTS ====================
  async getMealReports(projectId?: string): Promise<ApiResponse<MealReport[]>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      let q = supabase.from('meal_reports').select('*').order('created_at', { ascending: false });
      if (projectId) q = q.eq('project_id', projectId);
      const { data, error } = await q;
      if (error) {
        console.warn('[ApiClient] Supabase reports error:', error.message);
        return { success: false, error: error.message };
      }
      const mapped: MealReport[] = (data || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id,
        title: d.title,
        reportType: d.report_type || 'quarterly',
        reportingPeriod: d.reporting_period || '',
        executiveSummary: d.executive_summary || '',
        indicatorSnapshots: d.indicator_snapshots || [],
        findings: d.findings || '',
        status: d.status || 'draft',
        approvedBy: d.approved_by,
        createdAt: d.created_at,
        confidentialityLabel: d.confidentiality_label || undefined,
        evaluationIds: Array.isArray(d.evaluation_ids) ? d.evaluation_ids : undefined
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase reports error:', e);
      return { success: false, error: e.message || 'Failed to load MEAL reports.' };
    }
  }

  async saveMealReport(report: MealReport): Promise<ApiResponse<MealReport>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const baseRow = {
        id: report.id,
        project_id: report.projectId,
        title: report.title,
        report_type: report.reportType,
        reporting_period: report.reportingPeriod,
        executive_summary: report.executiveSummary || null,
        indicator_snapshots: report.indicatorSnapshots || [],
        findings: report.findings || null,
        status: report.status || 'draft',
        approved_by: report.approvedBy || null
      };
      const extendedRow = {
        ...baseRow,
        confidentiality_label: report.confidentialityLabel || 'INTERNAL USE ONLY',
        evaluation_ids: report.evaluationIds || []
      };
      let { error } = await supabase.from('meal_reports').upsert(extendedRow);
      if (error && isMissingColumnError(error)) {
        const retry = await supabase.from('meal_reports').upsert(baseRow);
        error = retry.error;
      }
      if (error) {
        console.error('[ApiClient] Supabase save report error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: report, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase save report error:', e);
      return { success: false, error: e.message || 'Failed to save MEAL report.' };
    }
  }

  // ==================== AUDIT LOGS ====================
  async getAuditLogs(organisationId?: string, projectId?: string): Promise<AuditLog[]> {
    if (!supabase) return [];
    try {
      let q = supabase.from('audit_logs').select('*').order('timestamp', { ascending: false }).limit(200);
      if (organisationId) q = q.eq('organisation_id', organisationId);
      if (projectId) q = q.eq('project_id', projectId);
      const { data, error } = await q;
      if (error) {
        console.warn('[ApiClient] Supabase audit logs query error:', error.message);
        return [];
      }
      return (data || []).map((d: any) => ({
        id: d.id,
        organisationId: d.organisation_id,
        projectId: d.project_id,
        actorName: d.actor_name,
        actorRole: d.actor_role,
        action: d.action,
        entityType: d.entity_type,
        entityId: d.entity_id,
        details: d.details || '',
        timestamp: d.timestamp
      }));
    } catch (e) {
      console.warn('[ApiClient] Supabase audit logs query error:', e);
      return [];
    }
  }

  async logAudit(log: Omit<AuditLog, 'id' | 'timestamp'>): Promise<void> {
    if (!supabase) return;
    try {
      const { error } = await supabase.from('audit_logs').insert({
        organisation_id: log.organisationId,
        project_id: log.projectId || null,
        actor_name: log.actorName,
        actor_role: log.actorRole,
        action: log.action,
        entity_type: log.entityType,
        entity_id: log.entityId,
        details: log.details,
        timestamp: new Date().toISOString()
      });
      if (error) {
        console.warn('[ApiClient] Supabase log audit error:', error.message);
      }
    } catch (e) {
      console.warn('[ApiClient] Supabase log audit error:', e);
    }
  }

  // ==================== USER PROFILES ====================
  async getUserProfiles(organisationId?: string): Promise<ApiResponse<UserProfile[]>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      let q = supabase.from('user_profiles').select('*').order('created_at', { ascending: false });
      if (organisationId) q = q.eq('organisation_id', organisationId);
      const { data, error } = await q;
      if (error) {
        console.warn('[ApiClient] Supabase user profiles error:', error.message);
        return { success: false, error: error.message };
      }
      const mapped: UserProfile[] = (data || []).map((d: any) => ({
        id: d.id,
        email: d.email,
        name: d.name,
        role: d.role as UserRole,
        organisationId: d.organisation_id,
        activeProjectIds: d.active_project_ids || []
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      console.warn('[ApiClient] Supabase user profiles error:', e);
      return { success: false, error: e.message || 'Failed to load user profiles.' };
    }
  }

  async saveUserProfile(profile: UserProfile): Promise<ApiResponse<UserProfile>> {
    if (!supabase) {
      return { success: false, error: 'Supabase client is not configured.' };
    }
    try {
      const row = {
        id: profile.id,
        email: profile.email,
        name: profile.name,
        role: profile.role,
        organisation_id: profile.organisationId,
        active_project_ids: profile.activeProjectIds || []
      };
      const { error } = await supabase.from('user_profiles').upsert(row);
      if (error) {
        console.error('[ApiClient] Supabase save user profile error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: profile, source: 'supabase' };
    } catch (e: any) {
      console.error('[ApiClient] Supabase save user profile exception:', e);
      return { success: false, error: e.message || 'Failed to save user profile.' };
    }
  }

  // ==================== PROJECT OBJECTIVES (V2) ====================
  async getProjectObjectives(projectId: string): Promise<ApiResponse<ProjectObjective[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { data, error } = await supabase
        .from('project_objectives')
        .select('*')
        .eq('project_id', projectId)
        .order('order_index', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V2 migration required: run supabase_migrations_v2.sql to enable project objectives.' };
        }
        return { success: false, error: error.message };
      }
      const mapped: ProjectObjective[] = (data || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id,
        parentObjectiveId: d.parent_objective_id || undefined,
        level: d.level,
        code: d.code || undefined,
        title: d.title,
        description: d.description || '',
        responsibleUser: d.responsible_user || undefined,
        orderIndex: Number(d.order_index) || 0,
        createdAt: d.created_at,
        updatedAt: d.updated_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load project objectives.' };
    }
  }

  async saveProjectObjective(obj: ProjectObjective): Promise<ApiResponse<ProjectObjective>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const row = {
        id: obj.id,
        project_id: obj.projectId,
        parent_objective_id: obj.parentObjectiveId || null,
        level: obj.level,
        code: obj.code || null,
        title: obj.title,
        description: obj.description || '',
        responsible_user: obj.responsibleUser || null,
        order_index: Number(obj.orderIndex) || 0,
        updated_at: new Date().toISOString()
      };
      const { data: saved, error } = await supabase
        .from('project_objectives')
        .upsert(row)
        .select('*')
        .maybeSingle();
      if (error) return { success: false, error: error.message };
      return {
        success: true,
        data: saved ? {
          id: saved.id,
          projectId: saved.project_id,
          parentObjectiveId: saved.parent_objective_id || undefined,
          level: saved.level,
          code: saved.code || undefined,
          title: saved.title,
          description: saved.description || '',
          responsibleUser: saved.responsible_user || undefined,
          orderIndex: Number(saved.order_index) || 0,
          createdAt: saved.created_at,
          updatedAt: saved.updated_at
        } : obj,
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to save project objective.' };
    }
  }

  async deleteProjectObjective(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { error } = await supabase.from('project_objectives').delete().eq('id', id);
      if (error) return { success: false, error: error.message };
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to delete objective.' };
    }
  }

  // ==================== FORM QUESTION <-> INDICATOR LINKS (V2) ====================
  async getFormQuestionIndicatorLinks(params: {
    projectId?: string;
    formId?: string;
    indicatorId?: string;
  }): Promise<ApiResponse<FormQuestionIndicatorLink[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      let q = supabase.from('form_question_indicator_links').select('*').order('created_at', { ascending: true });
      if (params.projectId) q = q.eq('project_id', params.projectId);
      if (params.formId) q = q.eq('form_id', params.formId);
      if (params.indicatorId) q = q.eq('indicator_id', params.indicatorId);
      const { data, error } = await q;
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V2 migration required: run supabase_migrations_v2.sql for relational form-indicator links.' };
        }
        return { success: false, error: error.message };
      }
      const mapped: FormQuestionIndicatorLink[] = (data || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id,
        formId: d.form_id,
        questionId: d.question_id,
        questionName: d.question_name,
        questionLabel: d.question_label,
        indicatorId: d.indicator_id,
        aggregationRule: d.aggregation_rule || 'latest',
        createdAt: d.created_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load form-question-indicator links.' };
    }
  }

  async syncFormQuestionIndicatorLinks(
    projectId: string,
    formId: string,
    fields: FormField[]
  ): Promise<ApiResponse<FormQuestionIndicatorLink[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { error: delErr } = await supabase
        .from('form_question_indicator_links')
        .delete()
        .eq('form_id', formId);
      if (delErr && !isMissingTableError(delErr)) {
        return { success: false, error: delErr.message };
      }
      if (delErr && isMissingTableError(delErr)) {
        return { success: true, data: [], source: 'supabase' };
      }

      const linkedFields = fields.filter(f => Boolean(f.mappedIndicatorId));
      if (linkedFields.length === 0) {
        return { success: true, data: [], source: 'supabase' };
      }

      const rows = linkedFields.map(f => ({
        id: `fqlink_${formId}_${f.id}_${f.mappedIndicatorId}`.slice(0, 64),
        project_id: projectId,
        form_id: formId,
        question_id: f.id,
        question_name: f.koboQuestionName || f.id,
        question_label: f.label,
        indicator_id: f.mappedIndicatorId as string,
        aggregation_rule: 'latest'
      }));

      const { data: inserted, error: insErr } = await supabase
        .from('form_question_indicator_links')
        .upsert(rows, { onConflict: 'form_id,question_id,indicator_id' })
        .select('*');
      if (insErr) return { success: false, error: insErr.message };

      const mapped: FormQuestionIndicatorLink[] = (inserted || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id,
        formId: d.form_id,
        questionId: d.question_id,
        questionName: d.question_name,
        questionLabel: d.question_label,
        indicatorId: d.indicator_id,
        aggregationRule: d.aggregation_rule || 'latest',
        createdAt: d.created_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to synchronise question-indicator links.' };
    }
  }

  // ==================== MEAL ACTIVITIES TRACKER (V2) ====================
  async getMealActivities(params: {
    organisationId?: string;
    projectId?: string;
    projectIds?: string[];
  }): Promise<ApiResponse<MealActivity[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    if (!params.projectId && params.projectIds && params.projectIds.length === 0) {
      return { success: true, data: [], source: 'supabase' };
    }
    try {
      let q = supabase.from('meal_activities').select('*').order('due_date', { ascending: true });
      if (params.organisationId) q = q.eq('organisation_id', params.organisationId);
      if (params.projectId) q = q.eq('project_id', params.projectId);
      else if (params.projectIds && params.projectIds.length > 0) q = q.in('project_id', params.projectIds);

      const { data, error } = await q;
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V2 migration required: run supabase_migrations_v2.sql to enable MEAL Activity Tracker.' };
        }
        return { success: false, error: error.message };
      }
      const mapped: MealActivity[] = (data || []).map((d: any) => ({
        id: d.id,
        organisationId: d.organisation_id,
        projectId: d.project_id,
        indicatorId: d.indicator_id || undefined,
        evaluationId: d.evaluation_id || undefined,
        objectiveId: d.objective_id || undefined,
        title: d.title,
        description: d.description || '',
        activityType: d.activity_type || 'monitoring',
        assignedToId: d.assigned_to_id || undefined,
        assignedToName: d.assigned_to_name || 'Unassigned',
        startDate: d.start_date,
        dueDate: d.due_date,
        priority: d.priority || 'Medium',
        status: d.status || 'Not started',
        completionNotes: d.completion_notes || undefined,
        createdAt: d.created_at,
        updatedAt: d.updated_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load MEAL activities.' };
    }
  }

  async saveMealActivity(activity: MealActivity): Promise<ApiResponse<MealActivity>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const row = {
        id: activity.id,
        organisation_id: activity.organisationId,
        project_id: activity.projectId,
        indicator_id: activity.indicatorId || null,
        evaluation_id: activity.evaluationId || null,
        objective_id: activity.objectiveId || null,
        title: activity.title,
        description: activity.description || '',
        activity_type: activity.activityType || 'monitoring',
        assigned_to_id: activity.assignedToId || null,
        assigned_to_name: activity.assignedToName || 'Unassigned',
        start_date: activity.startDate,
        due_date: activity.dueDate,
        priority: activity.priority || 'Medium',
        status: activity.status || 'Not started',
        completion_notes: activity.completionNotes || null,
        updated_at: new Date().toISOString()
      };
      const { error } = await supabase.from('meal_activities').upsert(row);
      if (error) return { success: false, error: error.message };
      return { success: true, data: activity, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to save MEAL activity.' };
    }
  }

  async deleteMealActivity(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { error } = await supabase.from('meal_activities').delete().eq('id', id);
      if (error) return { success: false, error: error.message };
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to delete MEAL activity.' };
    }
  }

  // ==================== DOCUMENT VERSION HISTORY (V2) ====================
  async getDocumentVersions(
    entityType: DocumentVersionEntityType,
    entityId: string
  ): Promise<ApiResponse<DocumentVersion[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { data, error } = await supabase
        .from('document_versions')
        .select('*')
        .eq('entity_type', entityType)
        .eq('entity_id', entityId)
        .order('version_number', { ascending: false });
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V2 migration required: run supabase_migrations_v2.sql to enable Document Version History.' };
        }
        return { success: false, error: error.message };
      }
      const mapped: DocumentVersion[] = (data || []).map((d: any) => ({
        id: d.id,
        organisationId: d.organisation_id,
        projectId: d.project_id || undefined,
        entityType: d.entity_type,
        entityId: d.entity_id,
        versionNumber: Number(d.version_number),
        authorId: d.author_id,
        authorName: d.author_name,
        changeSummary: d.change_summary,
        snapshotData: d.snapshot_data || {},
        restoredFromVersionId: d.restored_from_version_id || undefined,
        createdAt: d.created_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load document versions.' };
    }
  }

  async createDocumentVersion(params: {
    organisationId: string;
    projectId?: string;
    entityType: DocumentVersionEntityType;
    entityId: string;
    authorId: string;
    authorName: string;
    changeSummary: string;
    snapshotData: Record<string, any>;
    restoredFromVersionId?: string;
  }): Promise<ApiResponse<DocumentVersion>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { data: latest } = await supabase
        .from('document_versions')
        .select('version_number')
        .eq('entity_type', params.entityType)
        .eq('entity_id', params.entityId)
        .order('version_number', { ascending: false })
        .limit(1)
        .maybeSingle();

      const nextVersion = (latest?.version_number ? Number(latest.version_number) : 0) + 1;
      const newId = `ver_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const row = {
        id: newId,
        organisation_id: params.organisationId,
        project_id: params.projectId || null,
        entity_type: params.entityType,
        entity_id: params.entityId,
        version_number: nextVersion,
        author_id: params.authorId,
        author_name: params.authorName,
        change_summary: params.changeSummary,
        snapshot_data: params.snapshotData,
        restored_from_version_id: params.restoredFromVersionId || null,
        created_at: new Date().toISOString()
      };

      const { data: inserted, error } = await supabase
        .from('document_versions')
        .insert(row)
        .select('*')
        .maybeSingle();
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V2 migration required: run supabase_migrations_v2.sql to record document versions.' };
        }
        return { success: false, error: error.message };
      }

      const d = inserted || row;
      return {
        success: true,
        data: {
          id: d.id,
          organisationId: d.organisation_id,
          projectId: d.project_id || undefined,
          entityType: d.entity_type,
          entityId: d.entity_id,
          versionNumber: Number(d.version_number),
          authorId: d.author_id,
          authorName: d.author_name,
          changeSummary: d.change_summary,
          snapshotData: d.snapshot_data || {},
          restoredFromVersionId: d.restored_from_version_id || undefined,
          createdAt: d.created_at
        },
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to record document version.' };
    }
  }

  // ==================== DATA QUALITY ASSESSMENTS (V2) ====================
  async getDataQualityAssessments(projectId: string): Promise<ApiResponse<DataQualityAssessmentRecord[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { data, error } = await supabase
        .from('data_quality_assessments')
        .select('*')
        .eq('project_id', projectId)
        .order('created_at', { ascending: false });
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V2 migration required: run supabase_migrations_v2.sql to enable persistent DQA records.' };
        }
        return { success: false, error: error.message };
      }
      const mapped: DataQualityAssessmentRecord[] = (data || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id,
        indicatorId: d.indicator_id || undefined,
        dataPointId: d.data_point_id || undefined,
        submissionId: d.submission_id || undefined,
        checkType: d.check_type,
        severity: d.severity,
        status: d.status,
        findings: d.findings,
        resolutionNotes: d.resolution_notes || undefined,
        reviewedBy: d.reviewed_by || undefined,
        reviewedAt: d.reviewed_at || undefined,
        createdAt: d.created_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load data quality assessments.' };
    }
  }

  async saveDataQualityAssessment(record: DataQualityAssessmentRecord): Promise<ApiResponse<DataQualityAssessmentRecord>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const row = {
        id: record.id,
        project_id: record.projectId,
        indicator_id: record.indicatorId || null,
        data_point_id: record.dataPointId || null,
        submission_id: record.submissionId || null,
        check_type: record.checkType,
        severity: record.severity,
        status: record.status,
        findings: record.findings,
        resolution_notes: record.resolutionNotes || null,
        reviewed_by: record.reviewedBy || null,
        reviewed_at: record.reviewedAt || null
      };
      const { error } = await supabase.from('data_quality_assessments').upsert(row);
      if (error) return { success: false, error: error.message };
      return { success: true, data: record, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to save data quality assessment.' };
    }
  }

  // ==================== KOBOTOOLBOX NON-SECRET METADATA (V2) ====================
  async getKoboConnections(organisationId: string): Promise<ApiResponse<KoboConnection[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { data, error } = await supabase
        .from('kobo_connections')
        .select('*')
        .eq('organisation_id', organisationId)
        .order('updated_at', { ascending: false });
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V2 migration required: run supabase_migrations_v2.sql to enable KoboToolbox integration.' };
        }
        return { success: false, error: error.message };
      }
      const mapped: KoboConnection[] = (data || []).map((d: any) => ({
        id: d.id,
        organisationId: d.organisation_id,
        serverUrl: d.server_url,
        serverType: d.server_type,
        accountUsername: d.account_username || undefined,
        capabilities: d.capabilities || {
          supportsApiV2: true,
          supportsProjectCreation: false,
          supportsXlsFormExport: true,
          supportsRestServices: true,
          supportsSubmissionsPagination: true
        },
        status: d.status,
        lastTestedAt: d.last_tested_at || undefined,
        lastError: d.last_error || undefined,
        createdBy: d.created_by || undefined,
        createdAt: d.created_at,
        updatedAt: d.updated_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load KoboToolbox connections.' };
    }
  }

  async getKoboProjectLinks(organisationId: string, projectId?: string): Promise<ApiResponse<KoboProjectLink[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      let q = supabase.from('kobo_project_links').select('*').eq('organisation_id', organisationId).order('created_at', { ascending: false });
      if (projectId) q = q.eq('project_id', projectId);
      const { data, error } = await q;
      if (error) {
        if (isMissingTableError(error)) return { success: true, data: [], source: 'supabase' };
        return { success: false, error: error.message };
      }
      const mapped: KoboProjectLink[] = (data || []).map((d: any) => ({
        id: d.id,
        organisationId: d.organisation_id,
        connectionId: d.connection_id,
        projectId: d.project_id,
        koboAssetUid: d.kobo_asset_uid,
        koboProjectName: d.kobo_project_name,
        deploymentStatus: d.deployment_status || 'draft',
        deployedVersionId: d.deployed_version_id || undefined,
        koboOwner: d.kobo_owner || undefined,
        lastSyncedAt: d.last_synced_at || undefined,
        metadata: d.metadata || {},
        createdAt: d.created_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load Kobo project links.' };
    }
  }

  async getKoboFormLinks(params: {
    organisationId?: string;
    projectId?: string;
    formId?: string;
  }): Promise<ApiResponse<KoboFormLink[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      let q = supabase.from('kobo_form_links').select('*').order('updated_at', { ascending: false });
      if (params.organisationId) q = q.eq('organisation_id', params.organisationId);
      if (params.projectId) q = q.eq('project_id', params.projectId);
      if (params.formId) q = q.eq('form_id', params.formId);
      const { data, error } = await q;
      if (error) {
        if (isMissingTableError(error)) return { success: true, data: [], source: 'supabase' };
        return { success: false, error: error.message };
      }
      const mapped: KoboFormLink[] = (data || []).map((d: any) => ({
        id: d.id,
        organisationId: d.organisation_id,
        projectId: d.project_id,
        formId: d.form_id,
        connectionId: d.connection_id,
        koboAssetUid: d.kobo_asset_uid,
        koboVersionId: d.kobo_version_id || undefined,
        deployedVersionNumber: Number(d.deployed_version_number) || 0,
        deploymentStatus: d.deployment_status || 'draft',
        enketoUrl: d.enketo_url || undefined,
        kobocollectServerUrl: d.kobocollect_server_url || undefined,
        syncEnabled: Boolean(d.sync_enabled),
        autoSyncIntervalMinutes: Number(d.auto_sync_interval_minutes) || 0,
        webhookUid: d.webhook_uid || undefined,
        lastSubmissionSyncAt: d.last_submission_sync_at || undefined,
        createdAt: d.created_at,
        updatedAt: d.updated_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load Kobo form links.' };
    }
  }

  async getKoboSyncLogs(organisationId: string, projectId?: string, limit = 50): Promise<ApiResponse<KoboSyncLog[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      let q = supabase
        .from('kobo_sync_logs')
        .select('*')
        .eq('organisation_id', organisationId)
        .order('started_at', { ascending: false })
        .limit(limit);
      if (projectId) q = q.eq('project_id', projectId);
      const { data, error } = await q;
      if (error) {
        if (isMissingTableError(error)) return { success: true, data: [], source: 'supabase' };
        return { success: false, error: error.message };
      }
      const mapped: KoboSyncLog[] = (data || []).map((d: any) => ({
        id: d.id,
        organisationId: d.organisation_id,
        projectId: d.project_id,
        formLinkId: d.form_link_id || undefined,
        syncMode: d.sync_mode,
        status: d.status,
        recordsFetched: Number(d.records_fetched) || 0,
        recordsInserted: Number(d.records_inserted) || 0,
        recordsSkippedDuplicate: Number(d.records_skipped_duplicate) || 0,
        conflictsDetected: Number(d.conflicts_detected) || 0,
        httpStatus: d.http_status || undefined,
        errorMessage: d.error_message || undefined,
        startedAt: d.started_at,
        completedAt: d.completed_at || undefined
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load Kobo sync logs.' };
    }
  }

  // ==================== ORGANISATION WORKSPACE AGGREGATION (V2) ====================
  async getOrganisationWorkspaceOverview(
    organisationId: string,
    restrictedProjectIds?: string[]
  ): Promise<ApiResponse<{ metrics: WorkspaceOverviewMetrics; projects: Project[]; overdueActivitiesList: MealActivity[] }>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const projRes = await this.getProjects(organisationId);
      if (!projRes.success) return { success: false, error: projRes.error };

      let orgProjects = projRes.data || [];
      if (restrictedProjectIds && restrictedProjectIds.length > 0) {
        orgProjects = orgProjects.filter(p => restrictedProjectIds.includes(p.id));
      }

      const projectIds = orgProjects.map(p => p.id);
      if (projectIds.length === 0) {
        return {
          success: true,
          data: {
            metrics: {
              activeProjects: 0,
              totalProjects: 0,
              totalIndicators: 0,
              totalForms: 0,
              totalSubmissions: 0,
              totalEvaluations: 0,
              totalReports: 0,
              pendingApprovals: 0,
              overdueActivities: 0
            },
            projects: [],
            overdueActivitiesList: []
          },
          source: 'supabase'
        };
      }

      const todayIso = new Date().toISOString().split('T')[0];

      const [indCount, formCount, subCount, pendingSubCount, draftReportCount, evalCount, reportCount, actRes] = await Promise.all([
        supabase.from('indicators').select('id', { count: 'exact', head: true }).in('project_id', projectIds),
        supabase.from('collection_forms').select('id', { count: 'exact', head: true }).in('project_id', projectIds),
        supabase.from('form_submissions').select('id', { count: 'exact', head: true }).in('project_id', projectIds),
        supabase.from('form_submissions').select('id', { count: 'exact', head: true }).in('project_id', projectIds).in('status', ['submitted', 'under_review']),
        supabase.from('meal_reports').select('id', { count: 'exact', head: true }).in('project_id', projectIds).eq('status', 'draft'),
        supabase.from('evaluations').select('id', { count: 'exact', head: true }).in('project_id', projectIds),
        supabase.from('meal_reports').select('id', { count: 'exact', head: true }).in('project_id', projectIds),
        this.getMealActivities({ organisationId, projectIds })
      ]);

      const activities = actRes.success ? (actRes.data || []) : [];
      const overdueActivitiesList = activities.filter(
        a => a.status !== 'Completed' && a.status !== 'Cancelled' && a.dueDate < todayIso
      );

      const metrics: WorkspaceOverviewMetrics = {
        activeProjects: orgProjects.filter(p => (p.status || 'Active') === 'Active').length,
        totalProjects: orgProjects.length,
        totalIndicators: indCount.count || 0,
        totalForms: formCount.count || 0,
        totalSubmissions: subCount.count || 0,
        totalEvaluations: evalCount.count || 0,
        totalReports: reportCount.count || 0,
        pendingApprovals: (pendingSubCount.count || 0) + (draftReportCount.count || 0),
        overdueActivities: overdueActivitiesList.length
      };

      return {
        success: true,
        data: { metrics, projects: orgProjects, overdueActivitiesList },
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to compute organisation workspace metrics.' };
    }
  }

  // ==================== V3 FLEXIBLE LOGFRAME ITEMS ====================
  async getLogframeItems(projectId: string): Promise<ApiResponse<LogframeItem[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { data, error } = await supabase
        .from('logframe_items')
        .select('*')
        .eq('project_id', projectId)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V3 migration required: run supabase_migrations_v3_flexible_meal.sql in Supabase.' };
        }
        return { success: false, error: error.message };
      }
      const mapped: LogframeItem[] = (data || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id,
        parentId: d.parent_id || null,
        levelType: d.level_type || 'outcome',
        title: d.title,
        description: d.description || '',
        assumptions: d.assumptions || '',
        sortOrder: Number(d.sort_order) || 0,
        createdAt: d.created_at,
        updatedAt: d.updated_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load logframe items.' };
    }
  }

  async saveLogframeItem(item: Omit<LogframeItem, 'id'> & { id?: string }): Promise<ApiResponse<LogframeItem>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const payload: Record<string, any> = {
        project_id: item.projectId,
        parent_id: item.parentId || null,
        level_type: item.levelType,
        title: item.title,
        description: item.description || '',
        assumptions: item.assumptions || '',
        sort_order: Number(item.sortOrder) || 0,
        updated_at: new Date().toISOString()
      };
      if (item.id) payload.id = item.id;
      const { data, error } = await supabase
        .from('logframe_items')
        .upsert(payload)
        .select('*')
        .maybeSingle();
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V3 migration required: run supabase_migrations_v3_flexible_meal.sql in Supabase.' };
        }
        return { success: false, error: error.message };
      }
      if (!data) {
        return { success: false, error: 'Logframe item could not be verified after saving.' };
      }
      return {
        success: true,
        data: {
          id: data.id,
          projectId: data.project_id,
          parentId: data.parent_id || null,
          levelType: data.level_type,
          title: data.title,
          description: data.description || '',
          assumptions: data.assumptions || '',
          sortOrder: Number(data.sort_order) || 0,
          createdAt: data.created_at,
          updatedAt: data.updated_at
        },
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to save logframe item.' };
    }
  }

  async deleteLogframeItem(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { error } = await supabase.from('logframe_items').delete().eq('id', id);
      if (error) return { success: false, error: error.message };
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to delete logframe item.' };
    }
  }

  // ==================== V3 REPORTING PERIODS & ENTRIES (Q1 vs Q2) ====================
  async getReportingPeriods(projectId: string): Promise<ApiResponse<ReportingPeriod[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { data, error } = await supabase
        .from('reporting_periods')
        .select('*')
        .eq('project_id', projectId)
        .order('sort_order', { ascending: true })
        .order('start_date', { ascending: true });
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V3 migration required: run supabase_migrations_v3_flexible_meal.sql in Supabase.' };
        }
        return { success: false, error: error.message };
      }
      const mapped: ReportingPeriod[] = (data || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id,
        name: d.name,
        startDate: d.start_date || null,
        endDate: d.end_date || null,
        sortOrder: Number(d.sort_order) || 0,
        createdAt: d.created_at,
        updatedAt: d.updated_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load reporting periods.' };
    }
  }

  async saveReportingPeriod(period: Omit<ReportingPeriod, 'id'> & { id?: string }): Promise<ApiResponse<ReportingPeriod>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const payload: Record<string, any> = {
        project_id: period.projectId,
        name: period.name.trim(),
        start_date: period.startDate || null,
        end_date: period.endDate || null,
        sort_order: Number(period.sortOrder) || 0,
        updated_at: new Date().toISOString()
      };
      if (period.id) payload.id = period.id;
      const { data, error } = await supabase
        .from('reporting_periods')
        .upsert(payload)
        .select('*')
        .maybeSingle();
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V3 migration required: run supabase_migrations_v3_flexible_meal.sql in Supabase.' };
        }
        return { success: false, error: error.message };
      }
      if (!data) return { success: false, error: 'Reporting period could not be verified after saving.' };
      return {
        success: true,
        data: {
          id: data.id,
          projectId: data.project_id,
          name: data.name,
          startDate: data.start_date || null,
          endDate: data.end_date || null,
          sortOrder: Number(data.sort_order) || 0,
          createdAt: data.created_at,
          updatedAt: data.updated_at
        },
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to save reporting period.' };
    }
  }

  async deleteReportingPeriod(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { error } = await supabase.from('reporting_periods').delete().eq('id', id);
      if (error) return { success: false, error: error.message };
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to delete reporting period.' };
    }
  }

  async getIndicatorEntries(indicatorIds: string[]): Promise<ApiResponse<IndicatorEntry[]>> {
    if (indicatorIds.length === 0) return { success: true, data: [], source: 'supabase' };
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { data, error } = await supabase
        .from('indicator_entries')
        .select('*')
        .in('indicator_id', indicatorIds);
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V3 migration required: run supabase_migrations_v3_flexible_meal.sql in Supabase.' };
        }
        return { success: false, error: error.message };
      }
      const mapped: IndicatorEntry[] = (data || []).map((d: any) => ({
        id: d.id,
        indicatorId: d.indicator_id,
        reportingPeriodId: d.reporting_period_id,
        actualValue: d.actual_value !== null && d.actual_value !== undefined ? Number(d.actual_value) : null,
        status: d.status || 'on_track',
        qualitativeNote: d.qualitative_note || '',
        createdAt: d.created_at,
        updatedAt: d.updated_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load indicator entries.' };
    }
  }

  async upsertIndicatorEntry(entry: Omit<IndicatorEntry, 'id'> & { id?: string }): Promise<ApiResponse<IndicatorEntry>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const payload: Record<string, any> = {
        indicator_id: entry.indicatorId,
        reporting_period_id: entry.reportingPeriodId,
        actual_value: entry.actualValue !== null && entry.actualValue !== undefined && Number.isFinite(Number(entry.actualValue))
          ? Number(entry.actualValue)
          : null,
        status: entry.status || 'on_track',
        qualitative_note: entry.qualitativeNote || '',
        updated_at: new Date().toISOString()
      };
      if (entry.id) payload.id = entry.id;
      const { data, error } = await supabase
        .from('indicator_entries')
        .upsert(payload, { onConflict: 'indicator_id,reporting_period_id' })
        .select('*')
        .maybeSingle();
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V3 migration required: run supabase_migrations_v3_flexible_meal.sql in Supabase.' };
        }
        return { success: false, error: error.message };
      }
      if (!data) return { success: false, error: 'Entry could not be verified after saving.' };
      return {
        success: true,
        data: {
          id: data.id,
          indicatorId: data.indicator_id,
          reportingPeriodId: data.reporting_period_id,
          actualValue: data.actual_value !== null && data.actual_value !== undefined ? Number(data.actual_value) : null,
          status: data.status || 'on_track',
          qualitativeNote: data.qualitative_note || '',
          createdAt: data.created_at,
          updatedAt: data.updated_at
        },
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to save indicator period entry.' };
    }
  }

  // ==================== V3 FLEXIBLE DATASETS & ROW ANALYTICS ====================
  async getDatasets(projectId: string): Promise<ApiResponse<Dataset[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { data, error } = await supabase
        .from('datasets')
        .select('*')
        .eq('project_id', projectId)
        .order('created_at', { ascending: false });
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V3 migration required: run supabase_migrations_v3_flexible_meal.sql in Supabase.' };
        }
        return { success: false, error: error.message };
      }
      const mapped: Dataset[] = (data || []).map((d: any) => ({
        id: d.id,
        projectId: d.project_id,
        name: d.name,
        sourceType: d.source_type || 'manual',
        columnsSchema: Array.isArray(d.columns_schema) ? d.columns_schema : [],
        createdAt: d.created_at,
        updatedAt: d.updated_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load datasets.' };
    }
  }

  async saveDataset(dataset: Omit<Dataset, 'id'> & { id?: string }): Promise<ApiResponse<Dataset>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const payload: Record<string, any> = {
        project_id: dataset.projectId,
        name: dataset.name.trim(),
        source_type: dataset.sourceType || 'manual',
        columns_schema: dataset.columnsSchema || [],
        updated_at: new Date().toISOString()
      };
      if (dataset.id) payload.id = dataset.id;
      const { data, error } = await supabase
        .from('datasets')
        .upsert(payload)
        .select('*')
        .maybeSingle();
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V3 migration required: run supabase_migrations_v3_flexible_meal.sql in Supabase.' };
        }
        return { success: false, error: error.message };
      }
      if (!data) return { success: false, error: 'Dataset could not be verified after saving.' };
      return {
        success: true,
        data: {
          id: data.id,
          projectId: data.project_id,
          name: data.name,
          sourceType: data.source_type || 'manual',
          columnsSchema: Array.isArray(data.columns_schema) ? data.columns_schema : [],
          createdAt: data.created_at,
          updatedAt: data.updated_at
        },
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to save dataset.' };
    }
  }

  async deleteDataset(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { error } = await supabase.from('datasets').delete().eq('id', id);
      if (error) return { success: false, error: error.message };
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to delete dataset.' };
    }
  }

  async getDatasetRows(datasetId: string, limit = 5000): Promise<ApiResponse<DatasetRow[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { data, error } = await supabase
        .from('dataset_rows')
        .select('*')
        .eq('dataset_id', datasetId)
        .order('created_at', { ascending: true })
        .limit(limit);
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V3 migration required: run supabase_migrations_v3_flexible_meal.sql in Supabase.' };
        }
        return { success: false, error: error.message };
      }
      const mapped: DatasetRow[] = (data || []).map((d: any) => ({
        id: d.id,
        datasetId: d.dataset_id,
        reportingPeriodId: d.reporting_period_id || null,
        rowData: d.row_data && typeof d.row_data === 'object' ? d.row_data : {},
        createdAt: d.created_at,
        updatedAt: d.updated_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load dataset rows.' };
    }
  }

  async saveDatasetRow(row: Omit<DatasetRow, 'id'> & { id?: string }): Promise<ApiResponse<DatasetRow>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const payload: Record<string, any> = {
        dataset_id: row.datasetId,
        reporting_period_id: row.reportingPeriodId || null,
        row_data: row.rowData || {},
        updated_at: new Date().toISOString()
      };
      if (row.id) payload.id = row.id;
      const { data, error } = await supabase
        .from('dataset_rows')
        .upsert(payload)
        .select('*')
        .maybeSingle();
      if (error) return { success: false, error: error.message };
      if (!data) return { success: false, error: 'Dataset row could not be verified after saving.' };
      return {
        success: true,
        data: {
          id: data.id,
          datasetId: data.dataset_id,
          reportingPeriodId: data.reporting_period_id || null,
          rowData: data.row_data || {},
          createdAt: data.created_at,
          updatedAt: data.updated_at
        },
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to save dataset row.' };
    }
  }

  async bulkInsertDatasetRows(rows: Array<Omit<DatasetRow, 'id'>>): Promise<ApiResponse<DatasetRow[]>> {
    if (rows.length === 0) return { success: true, data: [], source: 'supabase' };
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const inserted: DatasetRow[] = [];
      const chunkSize = 250;
      for (let i = 0; i < rows.length; i += chunkSize) {
        const chunk = rows.slice(i, i + chunkSize).map(r => ({
          dataset_id: r.datasetId,
          reporting_period_id: r.reportingPeriodId || null,
          row_data: r.rowData || {}
        }));
        const { data, error } = await supabase.from('dataset_rows').insert(chunk).select('*');
        if (error) return { success: false, error: error.message };
        if (data) {
          inserted.push(
            ...data.map((d: any) => ({
              id: d.id,
              datasetId: d.dataset_id,
              reportingPeriodId: d.reporting_period_id || null,
              rowData: d.row_data || {},
              createdAt: d.created_at,
              updatedAt: d.updated_at
            }))
          );
        }
      }
      return { success: true, data: inserted, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to insert dataset rows.' };
    }
  }

  async deleteDatasetRow(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { error } = await supabase.from('dataset_rows').delete().eq('id', id);
      if (error) return { success: false, error: error.message };
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to delete dataset row.' };
    }
  }

  async getIndicatorDatasetMappings(params: { datasetId?: string; indicatorId?: string }): Promise<ApiResponse<IndicatorDatasetMapping[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      let q = supabase.from('indicator_dataset_mappings').select('*');
      if (params.datasetId) q = q.eq('dataset_id', params.datasetId);
      if (params.indicatorId) q = q.eq('indicator_id', params.indicatorId);
      const { data, error } = await q;
      if (error) {
        if (isMissingTableError(error)) {
          return { success: false, error: 'V3 migration required: run supabase_migrations_v3_flexible_meal.sql in Supabase.' };
        }
        return { success: false, error: error.message };
      }
      const mapped: IndicatorDatasetMapping[] = (data || []).map((d: any) => ({
        id: d.id,
        indicatorId: d.indicator_id,
        datasetId: d.dataset_id,
        config: d.config || { disaggregationCols: [] },
        createdAt: d.created_at,
        updatedAt: d.updated_at
      }));
      return { success: true, data: mapped, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load indicator-dataset mappings.' };
    }
  }

  async saveIndicatorDatasetMapping(mapping: Omit<IndicatorDatasetMapping, 'id'> & { id?: string }): Promise<ApiResponse<IndicatorDatasetMapping>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const payload: Record<string, any> = {
        indicator_id: mapping.indicatorId,
        dataset_id: mapping.datasetId,
        config: mapping.config || { disaggregationCols: [] },
        updated_at: new Date().toISOString()
      };
      if (mapping.id) payload.id = mapping.id;
      const { data, error } = await supabase
        .from('indicator_dataset_mappings')
        .upsert(payload, { onConflict: 'indicator_id,dataset_id' })
        .select('*')
        .maybeSingle();
      if (error) return { success: false, error: error.message };
      if (!data) return { success: false, error: 'Dataset mapping could not be verified after saving.' };
      return {
        success: true,
        data: {
          id: data.id,
          indicatorId: data.indicator_id,
          datasetId: data.dataset_id,
          config: data.config || { disaggregationCols: [] },
          createdAt: data.created_at,
          updatedAt: data.updated_at
        },
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to save dataset mapping.' };
    }
  }

  async deleteIndicatorDatasetMapping(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { error } = await supabase.from('indicator_dataset_mappings').delete().eq('id', id);
      if (error) return { success: false, error: error.message };
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to delete dataset mapping.' };
    }
  }

  // ==================== V4 DATASET ANOMALIES & PERIOD CHECKS ====================
  private mapDatasetAnomalyRow(d: any): DatasetAnomaly {
    return {
      id: d.id,
      datasetId: d.dataset_id,
      rowId: d.row_id || null,
      columnKey: d.column_key || '',
      anomalyType: d.anomaly_type,
      severity: d.severity,
      message: d.message,
      status: d.status || 'open',
      createdAt: d.created_at,
      updatedAt: d.updated_at
    };
  }

  async getDatasetAnomalies(
    datasetId: string,
    status: DatasetAnomalyStatus | 'all' = 'open'
  ): Promise<ApiResponse<DatasetAnomaly[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      let q = supabase
        .from('dataset_anomalies')
        .select('*')
        .eq('dataset_id', datasetId)
        .order('created_at', { ascending: true });
      if (status !== 'all') {
        q = q.eq('status', status);
      }
      const { data, error } = await q;
      if (error) {
        if (isMissingTableError(error)) {
          return {
            success: false,
            error: 'Run supabase_migrations_v4_anomalies.sql in Supabase to enable persisted anomaly tracking.'
          };
        }
        return { success: false, error: error.message };
      }
      return {
        success: true,
        data: (data || []).map((d: any) => this.mapDatasetAnomalyRow(d)),
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to load dataset anomalies.' };
    }
  }

  async updateDatasetAnomalyStatus(
    id: string,
    status: DatasetAnomalyStatus
  ): Promise<ApiResponse<DatasetAnomaly>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      // Handle ephemeral local IDs gracefully if V4 SQL hasn't been executed yet
      if (id.startsWith('local_anom_')) {
        return {
          success: true,
          data: {
            id,
            datasetId: '',
            rowId: null,
            columnKey: '',
            anomalyType: 'outlier_mild',
            severity: 'warning',
            message: '',
            status
          }
        };
      }
      const { data, error } = await supabase
        .from('dataset_anomalies')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) return { success: false, error: error.message };
      if (!data) return { success: false, error: 'Anomaly could not be verified after updating.' };
      return {
        success: true,
        data: this.mapDatasetAnomalyRow(data),
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e.message || 'Failed to update anomaly status.' };
    }
  }

  async runDatasetHealthCheck(
    datasetId: string,
    rowsFallback?: DatasetRow[],
    schemaFallback?: DatasetColumnSchema[]
  ): Promise<ApiResponse<DatasetAnomaly[]> & { migrationPending?: boolean }> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };

    // 1. Primary path: Invoke Supabase Edge Function `analyze-dataset`
    try {
      const { data: fnData, error: fnErr } = await supabase.functions.invoke('analyze-dataset', {
        body: { datasetId }
      });
      if (!fnErr && fnData?.success) {
        const mapped = Array.isArray(fnData.data)
          ? fnData.data.map((d: any) => this.mapDatasetAnomalyRow(d))
          : [];
        return { success: true, data: mapped, source: 'supabase' };
      }
    } catch {
      // Edge function may not be deployed yet; proceed to direct Supabase reconciliation
    }

    // 2. Fallback reconciliation using the same rules against Supabase `dataset_anomalies`
    try {
      let rows = rowsFallback;
      let schema = schemaFallback;

      if (!schema) {
        const { data: dsData } = await supabase
          .from('datasets')
          .select('columns_schema')
          .eq('id', datasetId)
          .maybeSingle();
        schema = Array.isArray(dsData?.columns_schema) ? dsData.columns_schema : [];
      }

      if (!rows) {
        const rowsRes = await this.getDatasetRows(datasetId);
        rows = rowsRes.success && rowsRes.data ? rowsRes.data : [];
      }

      const detected = computeDatasetAnomalies(datasetId, rows, schema || []);

      const { data: existingData, error: exErr } = await supabase
        .from('dataset_anomalies')
        .select('*')
        .eq('dataset_id', datasetId);

      if (exErr) {
        if (isMissingTableError(exErr)) {
          // Table not migrated yet: return client-computed open anomalies so highlights still render cleanly
          const transient: DatasetAnomaly[] = detected.map((d, idx) => ({
            ...d,
            id: `local_anom_${idx}_${d.rowId || 'col'}_${d.columnKey}_${d.anomalyType}`
          }));
          return {
            success: true,
            data: transient,
            migrationPending: true
          };
        }
        return { success: false, error: exErr.message };
      }

      const makeKey = (rowId: string | null, colKey: string, type: string) =>
        `${rowId ?? 'COLUMN'}::${colKey}::${type}`;

      const existingMap = new Map<string, any>();
      for (const ex of existingData || []) {
        existingMap.set(makeKey(ex.row_id || null, ex.column_key || '', ex.anomaly_type), ex);
      }

      const detectedMap = new Map<string, (typeof detected)[number]>();
      for (const cand of detected) {
        detectedMap.set(makeKey(cand.rowId, cand.columnKey, cand.anomalyType), cand);
      }

      const nowIso = new Date().toISOString();
      const toResolveIds: string[] = [];
      const toUpdateOpen: Array<{ id: string; severity: string; message: string }> = [];
      const toInsert: Array<Record<string, unknown>> = [];

      for (const [k, ex] of existingMap.entries()) {
        const match = detectedMap.get(k);
        if (!match) {
          if (ex.status === 'open') toResolveIds.push(ex.id);
        } else if (ex.status === 'verified_ignored') {
          continue;
        } else if (ex.status !== 'open' || ex.message !== match.message || ex.severity !== match.severity) {
          toUpdateOpen.push({ id: ex.id, severity: match.severity, message: match.message });
        }
      }

      for (const [k, cand] of detectedMap.entries()) {
        if (!existingMap.has(k)) {
          toInsert.push({
            dataset_id: datasetId,
            row_id: cand.rowId,
            column_key: cand.columnKey,
            anomaly_type: cand.anomalyType,
            severity: cand.severity,
            message: cand.message,
            status: 'open',
            updated_at: nowIso
          });
        }
      }

      if (toResolveIds.length > 0) {
        await supabase
          .from('dataset_anomalies')
          .update({ status: 'resolved', updated_at: nowIso })
          .in('id', toResolveIds);
      }

      for (const upd of toUpdateOpen) {
        await supabase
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
        for (let i = 0; i < toInsert.length; i += 200) {
          await supabase.from('dataset_anomalies').insert(toInsert.slice(i, i + 200));
        }
      }

      return this.getDatasetAnomalies(datasetId, 'open');
    } catch (e: any) {
      return { success: false, error: e.message || 'Dataset health check failed.' };
    }
  }

  async checkIndicatorPeriodAnomaly(
    indicatorId: string,
    reportingPeriodId: string,
    actualValue: number | null
  ): Promise<{
    flagged: boolean;
    previousPeriodName?: string;
    previousValue?: number;
    percentChange?: number;
    message?: string;
  }> {
    if (!supabase || actualValue === null) return { flagged: false };
    try {
      const { data, error } = await supabase.rpc('check_indicator_entry_period_anomaly', {
        p_indicator_id: indicatorId,
        p_reporting_period_id: reportingPeriodId,
        p_actual_value: actualValue
      });
      if (error || !data || typeof data !== 'object') return { flagged: false };
      return {
        flagged: Boolean((data as any).flagged),
        previousPeriodName: (data as any).previous_period_name,
        previousValue:
          (data as any).previous_value !== undefined ? Number((data as any).previous_value) : undefined,
        percentChange:
          (data as any).percent_change !== undefined ? Number((data as any).percent_change) : undefined,
        message: (data as any).message
      };
    } catch {
      return { flagged: false };
    }
  }
}

export const mealApiClient = new MealApiClient();
