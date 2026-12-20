import { supabase } from './supabaseClient';
import { accessControl } from './authService';

export interface AiGenerationResult {
  content: string;
  model: string;
  generatedAt: string;
}

export interface AiApiResponse<T = AiGenerationResult> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface AiProjectContextPayload {
  organisation?: {
    id: string;
    name: string;
    sector?: string;
    country?: string;
    currency?: string;
  } | null;
  project: {
    id: string;
    organisationId?: string;
    name: string;
    description?: string;
    donor?: string;
    country?: string;
    sector?: string;
    status?: string;
    startDate?: string;
    endDate?: string;
    budget?: number;
  };
  indicators: Array<{
    id: string;
    name: string;
    code?: string;
    category?: string;
    dataType?: string;
    unit?: string;
    baseline?: unknown;
    target?: unknown;
    latestActual?: unknown;
    achievementPct?: number | null;
    status?: string;
    frequency?: string;
  }>;
  dataPoints?: Array<{
    indicatorId: string;
    indicatorName?: string;
    date: string;
    actualValue: unknown;
    status?: string;
    notes?: string;
  }>;
  reportingPeriods?: Array<{
    id: string;
    name: string;
    startDate?: string;
    endDate?: string;
  }>;
  indicatorEntries?: Array<{
    indicatorId: string;
    indicatorName?: string;
    periodName?: string;
    actualValue: unknown;
    status?: string;
    notes?: string;
  }>;
  datasetsSummary?: Array<{
    id: string;
    name: string;
    rowCount: number;
    columnCount: number;
    completenessPct: number;
    columns: Array<{
      label: string;
      type: string;
      statsSummary: string;
    }>;
  }>;
  anomaliesSummary?: {
    openCount: number;
    criticalCount: number;
    warningCount: number;
    samples: Array<{ columnKey?: string; anomalyType: string; severity: string; message: string }>;
  } | null;
  risks?: Array<{
    title: string;
    category: string;
    rating: number;
    status: string;
    mitigation: string;
  }>;
  evaluations?: Array<{
    title: string;
    type: string;
    status: string;
    keyFindings: string;
    recommendations: string[];
  }>;
  theoryOfChange?: Record<string, unknown> | null;
  logFrame?: Record<string, unknown> | null;
  resultsChain?: Record<string, unknown> | null;
  successStories?: Array<{ title: string; narrative: string; dateAdded: string }>;
  lessonsLearned?: Array<{ title: string; category: string; description: string; dateDocumented: string }>;
  focusArea?: string;
  reportConfig?: {
    donorName?: string;
    reportingPeriodLabel?: string;
    reportTone?: string;
    customNotes?: string;
  };
}

export interface ExplainAnalysisRequestPayload {
  organisationId?: string;
  projectName?: string;
  sourceLabel?: string;
  selectedMethod?: string;
  analysisScope?: string;
  statsPayload: Record<string, unknown>;
}

async function resolveUserBearerToken(): Promise<string> {
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    if (data?.session?.access_token) {
      return data.session.access_token;
    }
  }
  const sessionToken = accessControl.getCurrentSession()?.token;
  if (sessionToken && sessionToken.includes('.')) {
    return sessionToken;
  }
  throw new Error('Please sign in with an active account to generate AI insights.');
}

async function postAiEndpoint<T>(path: string, body: unknown): Promise<AiApiResponse<T>> {
  try {
    const token = await resolveUserBearerToken();
    const resp = await fetch(`/api/ai${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(body)
    });

    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || json.success === false) {
      return {
        success: false,
        error: json.error || `AI request failed with status ${resp.status}.`
      };
    }

    return {
      success: true,
      data: json.data as T
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Unable to reach the AI service on the server.'
    };
  }
}

export interface GeneratedFrameworkDraft {
  toc: {
    inputs: string;
    activities: string;
    outputs: string;
    outcomes: string;
    impact: string;
    assumptions: string;
  };
  logframe: {
    goal: string;
    goalIndicators: string;
    goalMov: string;
    goalAssumptions: string;
    outcomes: string;
    outcomeIndicators: string;
    outcomeMov: string;
    outcomeAssumptions: string;
    outputs: string;
    outputIndicators: string;
    outputMov: string;
    outputAssumptions: string;
    activities: string;
    activityIndicators: string;
    activityMov: string;
    activityAssumptions: string;
  };
  model: string;
  generatedAt: string;
}

export const aiClient = {
  generateProjectInsights(payload: AiProjectContextPayload): Promise<AiApiResponse<AiGenerationResult>> {
    return postAiEndpoint<AiGenerationResult>('/insights', payload);
  },

  explainAnalysis(payload: ExplainAnalysisRequestPayload): Promise<AiApiResponse<AiGenerationResult>> {
    return postAiEndpoint<AiGenerationResult>('/explain-analysis', payload);
  },

  generateDonorReport(payload: AiProjectContextPayload): Promise<AiApiResponse<AiGenerationResult>> {
    return postAiEndpoint<AiGenerationResult>('/donor-report', payload);
  },

  generateFramework(payload: {
    project: {
      id: string;
      organisationId?: string;
      name: string;
      description?: string;
      sector?: string;
      location?: string;
    };
    problemStatement: string;
    targetGroup?: string;
    geography?: string;
    sector?: string;
    timeframe?: string;
  }): Promise<AiApiResponse<GeneratedFrameworkDraft>> {
    return postAiEndpoint<GeneratedFrameworkDraft>('/generate-framework', payload);
  }
};
