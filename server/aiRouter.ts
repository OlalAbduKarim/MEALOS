import express from 'express';
import { GoogleGenAI } from '@google/genai';
import { createUserScopedSupabaseClient } from './supabaseAuth';

export const GEMINI_MODEL = 'gemini-4-hydrogen';
const MAX_SERIALIZED_CONTEXT_CHARS = 32000;

export interface AiAuthContext {
  userId: string;
  email: string;
  organisationId: string;
}

export interface AiRouterDeps {
  authenticate?: (req: express.Request) => Promise<AiAuthContext>;
  generateText?: (params: { systemInstruction: string; prompt: string }) => Promise<string>;
}

async function defaultAuthenticate(req: express.Request): Promise<AiAuthContext> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    const err: any = new Error('Missing Authorization Bearer token. Please sign in to use AI features.');
    err.status = 401;
    throw err;
  }
  const jwt = match[1].trim();
  const client = createUserScopedSupabaseClient(jwt);
  const { data: userData, error: userErr } = await client.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    const err: any = new Error('Invalid or expired session token. Please sign in again.');
    err.status = 401;
    throw err;
  }

  const { data: profile } = await client
    .from('user_profiles')
    .select('id, organisation_id')
    .eq('id', userData.user.id)
    .maybeSingle();

  return {
    userId: userData.user.id,
    email: userData.user.email || '',
    organisationId: profile?.organisation_id || ''
  };
}

function getConfiguredGeminiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim();
}

async function defaultGenerateText(params: {
  systemInstruction: string;
  prompt: string;
}): Promise<string> {
  const apiKey = getConfiguredGeminiKey();
  if (!apiKey) {
    const err: any = new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets and restart the server.'
    );
    err.status = 503;
    throw err;
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });

  try {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: params.prompt,
      config: {
        systemInstruction: params.systemInstruction
      }
    });
    const text = (response.text || '').trim();
    if (!text) {
      const err: any = new Error('Gemini returned an empty response. Please try again.');
      err.status = 502;
      throw err;
    }
    return text;
  } catch (rawErr: any) {
    if (rawErr?.status && rawErr.status >= 400 && rawErr.status < 600 && rawErr.message) {
      throw rawErr;
    }
    const msg = String(rawErr?.message || rawErr || 'Gemini request failed');
    const lower = msg.toLowerCase();
    if (
      lower.includes('api_key_invalid') ||
      lower.includes('api key not valid') ||
      lower.includes('permission_denied') ||
      lower.includes('unauthorized') ||
      rawErr?.status === 401 ||
      rawErr?.status === 403
    ) {
      const err: any = new Error(
        'Gemini API rejected the configured GEMINI_API_KEY. Please verify GEMINI_API_KEY in Settings > Secrets.'
      );
      err.status = 502;
      throw err;
    }
    if (
      lower.includes('resource_exhausted') ||
      lower.includes('rate limit') ||
      lower.includes('quota') ||
      rawErr?.status === 429
    ) {
      const err: any = new Error(
        'Gemini API quota or rate limit was reached. Please wait a moment and try again.'
      );
      err.status = 429;
      throw err;
    }
    const err: any = new Error(`Gemini request failed: ${msg}`);
    err.status = 502;
    throw err;
  }
}

export function safeSerializePayload(value: unknown, maxChars = MAX_SERIALIZED_CONTEXT_CHARS): string {
  const json = JSON.stringify(value, null, 2);
  if (json.length <= maxChars) return json;
  return `${json.slice(0, maxChars)}\n... [truncated ${json.length - maxChars} additional characters for context limits]`;
}

function assertOrgMatchIfPresent(auth: AiAuthContext, candidateOrgId?: unknown) {
  if (
    auth.organisationId &&
    typeof candidateOrgId === 'string' &&
    candidateOrgId.trim() &&
    candidateOrgId.trim() !== auth.organisationId
  ) {
    const err: any = new Error('Forbidden: Project does not belong to your organisation workspace.');
    err.status = 403;
    throw err;
  }
}

function handleAiError(res: express.Response, err: any) {
  const status = Number(err?.status) || 500;
  const safeStatus = status >= 400 && status <= 599 ? status : 500;
  res.status(safeStatus).json({
    success: false,
    error: err?.message || 'Unexpected AI server error.'
  });
}

export function createAiRouter(deps: AiRouterDeps = {}): express.Router {
  const router = express.Router();
  const authenticate = deps.authenticate || defaultAuthenticate;
  const generateText = deps.generateText || defaultGenerateText;

  // POST /api/ai/insights — Comprehensive project insights grounded in live M&E records
  router.post('/insights', async (req, res) => {
    try {
      const auth = await authenticate(req);
      const body = req.body || {};
      const project = body.project;

      if (!project || typeof project !== 'object' || !String(project.name || '').trim()) {
        return res.status(400).json({
          success: false,
          error: 'A valid project payload with project.name is required.'
        });
      }
      assertOrgMatchIfPresent(auth, project.organisationId);

      const contextPayload = {
        organisation: body.organisation || null,
        project,
        indicators: Array.isArray(body.indicators) ? body.indicators.slice(0, 60) : [],
        recentDataPoints: Array.isArray(body.dataPoints) ? body.dataPoints.slice(0, 80) : [],
        reportingPeriods: Array.isArray(body.reportingPeriods) ? body.reportingPeriods.slice(0, 30) : [],
        periodEntries: Array.isArray(body.indicatorEntries) ? body.indicatorEntries.slice(0, 120) : [],
        datasetsSummary: Array.isArray(body.datasetsSummary) ? body.datasetsSummary.slice(0, 15) : [],
        anomaliesSummary: body.anomaliesSummary || null,
        risks: Array.isArray(body.risks) ? body.risks.slice(0, 30) : [],
        evaluations: Array.isArray(body.evaluations) ? body.evaluations.slice(0, 15) : [],
        frameworks: {
          theoryOfChange: body.theoryOfChange || null,
          logFrame: body.logFrame || null,
          resultsChain: body.resultsChain || null
        },
        successStories: Array.isArray(body.successStories) ? body.successStories.slice(0, 15) : [],
        lessonsLearned: Array.isArray(body.lessonsLearned) ? body.lessonsLearned.slice(0, 20) : []
      };

      const focusNote =
        typeof body.focusArea === 'string' && body.focusArea.trim()
          ? `Special analysis focus requested by user: ${body.focusArea.trim()}`
          : '';

      const systemInstruction = [
        'You are the Senior M&E Strategist in Mealos Analytica (produced by Analytica Technologies).',
        'Your analysis must be 100% domain-agnostic and strictly adapted to the sector, indicators, datasets, and terminology present in the user project data.',
        'Ground every quantitative claim, percentage, comparison, or gap strictly in the JSON evidence provided.',
        'Never invent metrics, sample sizes, or outcomes that are not present in the data. If data is sparse or missing, state that transparently as a monitoring gap.'
      ].join(' ');

      const prompt = [
        'Analyze the live Monitoring, Evaluation, Accountability, and Learning (MEAL) project data below and produce structured, decision-ready insights.',
        focusNote,
        '',
        'Required Markdown structure:',
        '## Executive Performance Summary',
        '(2-4 concise sentences summarizing project status, overall indicator attainment, and data coverage.)',
        '',
        '## Key Strengths & Positive Signals',
        '(Bullet list citing exact indicators, reporting period progress, or data sheet patterns performing well.)',
        '',
        '## Risks, Anomalies & Monitoring Gaps',
        '(Bullet list highlighting off-track/at-risk indicators, active risks, open dataset anomalies, missing periods, or low sample completeness.)',
        '',
        '## Priority Actionable Recommendations',
        '(Numbered list of 3-5 concrete, practical M&E and programmatic next steps tied directly to the evidence.)',
        '',
        'Project Workspace Data (JSON):',
        safeSerializePayload(contextPayload)
      ]
        .filter(Boolean)
        .join('\n');

      const content = await generateText({ systemInstruction, prompt });
      return res.json({
        success: true,
        data: {
          content,
          model: GEMINI_MODEL,
          generatedAt: new Date().toISOString()
        }
      });
    } catch (err) {
      return handleAiError(res, err);
    }
  });

  // POST /api/ai/explain-analysis — Plain-language statistical interpretation
  router.post('/explain-analysis', async (req, res) => {
    try {
      const auth = await authenticate(req);
      const body = req.body || {};
      const statsPayload = body.statsPayload;

      if (!statsPayload || typeof statsPayload !== 'object' || Object.keys(statsPayload).length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Statistical results payload (statsPayload) is required.'
        });
      }
      assertOrgMatchIfPresent(auth, body.organisationId);

      const systemInstruction = [
        'You are the Applied M&E Statistician in Mealos Analytica (produced by Analytica Technologies).',
        'Translate statistical test outputs (descriptive stats, paired/independent t-tests, Pearson correlation, one-way ANOVA, pivot disaggregations, and period trajectories) into clear, accurate, jargon-free guidance for program teams and M&E leads.',
        'Always distinguish statistical significance (p < 0.05) from practical significance (effect size, percentage change, R², group spread).',
        'Highlight methodological caveats when relevant (small sample sizes n < 10 or n < 30, missing data, high standard deviation vs mean, correlation vs causation).',
        'Cite only numbers present in the supplied statistical results.'
      ].join(' ');

      const contextObj = {
        projectName: body.projectName || 'Current Project',
        sourceLabel: body.sourceLabel || 'Project Data',
        selectedMethod: body.selectedMethod || 'all',
        analysisScope: body.analysisScope || 'Statistical Analysis',
        results: statsPayload
      };

      const prompt = [
        'Explain what these computed statistical analysis results mean for the program team in plain language.',
        '',
        'Required Markdown structure:',
        '## Plain-Language Summary',
        '(2-3 sentences answering: what happened overall, and is there reliable statistical evidence?)',
        '',
        '## Detailed Results Interpretation',
        '(Bullet breakdown of each computed test/metric present in the payload, citing exact values, p-values, effect sizes, group means, or period shifts.)',
        '',
        '## Statistical Reliability & Data Caveats',
        '(Bullet points covering sample size sufficiency, missing values, spread/outliers, and any limits on causal inference.)',
        '',
        '## Recommended Program & M&E Actions',
        '(2-4 concrete follow-up actions based on these findings.)',
        '',
        'Computed Statistical Output (JSON):',
        safeSerializePayload(contextObj)
      ].join('\n');

      const content = await generateText({ systemInstruction, prompt });
      return res.json({
        success: true,
        data: {
          content,
          model: GEMINI_MODEL,
          generatedAt: new Date().toISOString()
        }
      });
    } catch (err) {
      return handleAiError(res, err);
    }
  });

  // POST /api/ai/donor-report — Generate a structured, evidence-grounded donor progress report
  router.post('/donor-report', async (req, res) => {
    try {
      const auth = await authenticate(req);
      const body = req.body || {};
      const project = body.project;

      if (!project || typeof project !== 'object' || !String(project.name || '').trim()) {
        return res.status(400).json({
          success: false,
          error: 'A valid project payload with project.name is required.'
        });
      }
      assertOrgMatchIfPresent(auth, project.organisationId);

      const reportConfig = body.reportConfig || {};
      const donorLabel =
        String(reportConfig.donorName || '').trim() ||
        String(project.donor || '').trim() ||
        'Funding Partner / Donor';
      const periodLabel =
        String(reportConfig.reportingPeriodLabel || '').trim() ||
        'Current Reporting Period';
      const tone = String(reportConfig.reportTone || '').trim() || 'Formal Institutional Donor Narrative';
      const customNotes = String(reportConfig.customNotes || '').trim();

      const contextPayload = {
        organisation: body.organisation || null,
        project,
        reportParameters: {
          donorAudience: donorLabel,
          reportingPeriod: periodLabel,
          tone,
          customNotes: customNotes || undefined
        },
        frameworks: {
          theoryOfChange: body.theoryOfChange || null,
          logFrame: body.logFrame || null,
          resultsChain: body.resultsChain || null
        },
        indicators: Array.isArray(body.indicators) ? body.indicators.slice(0, 60) : [],
        recentDataPoints: Array.isArray(body.dataPoints) ? body.dataPoints.slice(0, 80) : [],
        reportingPeriods: Array.isArray(body.reportingPeriods) ? body.reportingPeriods.slice(0, 30) : [],
        periodEntries: Array.isArray(body.indicatorEntries) ? body.indicatorEntries.slice(0, 120) : [],
        datasetsSummary: Array.isArray(body.datasetsSummary) ? body.datasetsSummary.slice(0, 15) : [],
        anomaliesSummary: body.anomaliesSummary || null,
        risks: Array.isArray(body.risks) ? body.risks.slice(0, 30) : [],
        evaluations: Array.isArray(body.evaluations) ? body.evaluations.slice(0, 15) : [],
        successStories: Array.isArray(body.successStories) ? body.successStories.slice(0, 15) : [],
        lessonsLearned: Array.isArray(body.lessonsLearned) ? body.lessonsLearned.slice(0, 20) : []
      };

      const systemInstruction = [
        'You are an Institutional M&E Report Writer for Mealos Analytica (produced by Analytica Technologies).',
        'Draft clear, donor-ready progress reports grounded 100% in the project records supplied.',
        'Maintain strict factual integrity: use only figures, targets, baselines, dates, dataset stats, risks, and stories present in the JSON payload. Where an expected detail is absent, mark it transparently as "[Not yet recorded in workspace]" instead of inventing figures.'
      ].join(' ');

      const prompt = [
        `Draft a ${tone} report for "${project.name}" addressed to "${donorLabel}" covering "${periodLabel}".`,
        customNotes ? `Additional author guidance: ${customNotes}` : '',
        '',
        'Required Markdown structure:',
        `# Donor Progress Report: ${project.name}`,
        `**Prepared by:** ${body.organisation?.name || 'Implementing Organisation'}  `,
        `**Submitted to:** ${donorLabel}  `,
        `**Reporting Period:** ${periodLabel}  `,
        '',
        '## 1. Executive Summary',
        '## 2. Strategic Alignment & Results Framework Progress',
        '## 3. Indicator Performance Summary',
        '(Include a clean Markdown table with columns: Indicator | Baseline | Target | Latest Actual | Progress / Status, followed by concise narrative analysis.)',
        '## 4. Field Evidence & Data Sheet Findings',
        '## 5. Risks, Implementation Challenges & Mitigation Measures',
        '## 6. Success Stories, Lessons Learned & Next-Period Priorities',
        '',
        'Verified Project Workspace Data (JSON):',
        safeSerializePayload(contextPayload)
      ]
        .filter(Boolean)
        .join('\n');

      const content = await generateText({ systemInstruction, prompt });
      return res.json({
        success: true,
        data: {
          content,
          model: GEMINI_MODEL,
          generatedAt: new Date().toISOString()
        }
      });
    } catch (err) {
      return handleAiError(res, err);
    }
  });

  // POST /api/ai/generate-framework — Optional AI Theory of Change & LogFrame generator (Interactions API)
  router.post('/generate-framework', async (req, res) => {
    try {
      const auth = await authenticate(req);
      const body = req.body || {};
      const project = body.project;

      if (!project || typeof project !== 'object' || !String(project.name || '').trim()) {
        return res.status(400).json({
          success: false,
          error: 'A valid project payload with project.name is required.'
        });
      }
      assertOrgMatchIfPresent(auth, project.organisationId);

      const problemStatement = String(body.problemStatement || '').trim();
      if (problemStatement.length < 10) {
        return res.status(400).json({
          success: false,
          error: 'Please enter a brief problem statement (at least 10 characters) so the draft fits your programme.'
        });
      }

      const apiKey = getConfiguredGeminiKey();
      if (!apiKey) {
        return res.status(503).json({
          success: false,
          error: 'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets and restart the server.'
        });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: { 'User-Agent': 'aistudio-build' }
        }
      });

      const systemInstruction = [
        'You are a senior MEAL framework architect in Mealos Analytica.',
        'Draft a rigorous, realistic, domain-agnostic Theory of Change and 4x4 Logical Framework tailored exclusively to the user-supplied project details and problem statement.',
        'Return concise, newline-separated bullet lines (no markdown bullet characters) inside each string field.',
        'Do NOT invent real-world historical statistics or pretend measurements already happened; write indicators as measurable target formulations (e.g., "% of ... reaching target by project end").'
      ].join(' ');

      const prompt = [
        `Project Name: ${project.name}`,
        project.description ? `Description: ${project.description}` : '',
        body.sector || project.sector ? `Sector: ${body.sector || project.sector}` : '',
        body.geography || project.location ? `Geography / Location: ${body.geography || project.location}` : '',
        body.targetGroup ? `Target Group / Beneficiaries: ${body.targetGroup}` : '',
        `Problem Statement & Desired Change: ${problemStatement}`,
        body.timeframe ? `Timeframe: ${body.timeframe}` : '',
        '',
        'Generate both the Theory of Change (toc) and the Logical Framework (logframe) aligned to each other.'
      ]
        .filter(Boolean)
        .join('\n');

      const schema = {
        type: 'object',
        properties: {
          toc: {
            type: 'object',
            properties: {
              inputs: { type: 'string' },
              activities: { type: 'string' },
              outputs: { type: 'string' },
              outcomes: { type: 'string' },
              impact: { type: 'string' },
              assumptions: { type: 'string' }
            },
            required: ['inputs', 'activities', 'outputs', 'outcomes', 'impact', 'assumptions']
          },
          logframe: {
            type: 'object',
            properties: {
              goal: { type: 'string' },
              goalIndicators: { type: 'string' },
              goalMov: { type: 'string' },
              goalAssumptions: { type: 'string' },
              outcomes: { type: 'string' },
              outcomeIndicators: { type: 'string' },
              outcomeMov: { type: 'string' },
              outcomeAssumptions: { type: 'string' },
              outputs: { type: 'string' },
              outputIndicators: { type: 'string' },
              outputMov: { type: 'string' },
              outputAssumptions: { type: 'string' },
              activities: { type: 'string' },
              activityIndicators: { type: 'string' },
              activityMov: { type: 'string' },
              activityAssumptions: { type: 'string' }
            },
            required: [
              'goal',
              'goalIndicators',
              'goalMov',
              'goalAssumptions',
              'outcomes',
              'outcomeIndicators',
              'outcomeMov',
              'outcomeAssumptions',
              'outputs',
              'outputIndicators',
              'outputMov',
              'outputAssumptions',
              'activities',
              'activityIndicators',
              'activityMov',
              'activityAssumptions'
            ]
          }
        },
        required: ['toc', 'logframe']
      };

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema
        }
      });

      const rawText = (interaction.output_text || '').trim();
      if (!rawText) {
        return res.status(502).json({
          success: false,
          error: 'Gemini returned an empty framework draft. Please try again.'
        });
      }

      const parsed = JSON.parse(rawText);
      return res.json({
        success: true,
        data: {
          ...parsed,
          model: 'gemini-helium',
          generatedAt: new Date().toISOString()
        }
      });
    } catch (err: any) {
      return handleAiError(res, err);
    }
  });

  return router;
}
