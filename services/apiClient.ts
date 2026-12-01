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
  Project, Indicator, DataPoint, CollectionForm, FormSubmission,
  RiskItem, AccountabilityComplaint, Evaluation, MealReport,
  AuditLog, GeoSite, SuccessStory, LessonLearned, UserProfile, UserRole,
  TheoryOfChangeFramework, LogFrameFramework, ResultsChainFramework, Organisation,
  PaginatedResult
} from '../types';

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  source?: 'supabase';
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
      const row = {
        id: org.id,
        name: org.name,
        code: org.code,
        sector: org.sector || null,
        country: org.country || null,
        currency: org.currency || 'USD ($)',
        date_format: org.dateFormat || 'YYYY-MM-DD',
        is_demo: Boolean(org.isDemo)
      };
      const { error } = await supabase.from('organisations').upsert(row);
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
          managerName: d.manager_name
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
      const row = {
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
      const { error } = await supabase.from('projects').upsert(row);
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
    return {
      id: d.id,
      projectId: d.project_id,
      code: d.code,
      name: d.name,
      description: d.description || '',
      unitOfMeasure: d.unit_of_measure,
      dataType: d.data_type,
      targetValue: d.target_value,
      baselineValue: d.baseline_value,
      baselineDate: d.baseline_date,
      directionality: d.directionality,
      sector: d.sector,
      frequency: d.frequency,
      responsibleOfficer: d.responsible_officer,
      calculationFormula: d.calculation_formula,
      aggregationType: d.aggregation_type,
      targetPeriod: d.target_period,
      statusThresholds: d.status_thresholds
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
      const row = {
        id: indicator.id,
        project_id: indicator.projectId,
        code: indicator.code || null,
        name: indicator.name,
        description: indicator.description || null,
        unit_of_measure: indicator.unitOfMeasure,
        data_type: indicator.dataType,
        target_value: Number(indicator.targetValue) || 0,
        baseline_value: Number(indicator.baselineValue) || 0,
        baseline_date: indicator.baselineDate || null,
        directionality: indicator.directionality || 'higher_is_better',
        sector: indicator.sector || null,
        frequency: indicator.frequency || null,
        responsible_officer: indicator.responsibleOfficer || null,
        calculation_formula: indicator.calculationFormula || null,
        aggregation_type: indicator.aggregationType || 'Sum',
        target_period: indicator.targetPeriod || 'cumulative',
        status_thresholds: indicator.statusThresholds || null
      };
      const { error } = await supabase.from('indicators').upsert(row);
      if (error) {
        console.error('[ApiClient] Supabase save indicator error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true, data: indicator, source: 'supabase' };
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

    return {
      id: d.id,
      indicatorId: d.indicator_id,
      projectId: d.project_id || undefined,
      actualValue: textActual !== undefined ? textActual : d.actual_value,
      collectionDate: d.collection_date,
      notes: d.notes,
      numerator: d.numerator,
      denominator: d.denominator,
      verificationStatus: d.verification_status,
      verifiedBy: d.verified_by,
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

      const row = {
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

      const { data: savedRow, error } = await supabase
        .from('data_points')
        .upsert(row)
        .select('*')
        .maybeSingle();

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
        gpsLocation: d.gps_location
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
          gpsLocation: data.gps_location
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

      const row = {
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
      const { error } = await supabase.from('form_submissions').upsert(row);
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
        createdAt: d.created_at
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
      const row = {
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
      const { error } = await supabase.from('meal_reports').upsert(row);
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
}

export const mealApiClient = new MealApiClient();
