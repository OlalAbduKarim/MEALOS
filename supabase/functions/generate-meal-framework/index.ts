// Supabase Edge Function: generate-meal-framework
// Deploy with: supabase functions deploy generate-meal-framework
// Secret required: supabase secrets set GEMINI_API_KEY=your_key

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

interface GenerateFrameworkRequest {
  project: {
    id?: string;
    name: string;
    description?: string;
    donorName?: string;
    sector?: string;
    location?: string;
  };
  problemStatement: string;
  targetGroup?: string;
  geography?: string;
  sector?: string;
  timeframe?: string;
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ success: false, error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }

  try {
    const apiKey = Deno.env.get('GEMINI_API_KEY');
    if (!apiKey) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'GEMINI_API_KEY secret is not configured in Supabase Edge Function secrets.'
        }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const body = (await req.json()) as GenerateFrameworkRequest;
    const projectName = String(body?.project?.name || '').trim();
    const problemStatement = String(body?.problemStatement || '').trim();

    if (!projectName || problemStatement.length < 10) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Please supply project.name and a problemStatement of at least 10 characters.'
        }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const prompt = [
      'You are a senior MEAL framework architect.',
      'Generate a structured, domain-agnostic Theory of Change and Logical Framework strictly grounded in the user input below.',
      'Do NOT invent real-world historical achievements or fake baseline numbers; mark suggested baseline/target values as editable placeholders (e.g. 0 or TBD).',
      'Return ONLY valid JSON matching the exact schema:',
      '{',
      '  "toc": { "inputs": "newline items", "activities": "...", "outputs": "...", "outcomes": "...", "impact": "...", "assumptions": "..." },',
      '  "tocNodes": [{ "id": "n1", "level": "impact|outcome|intermediate_outcome|output|activity", "label": "...", "x": 100, "y": 100 }],',
      '  "tocEdges": [{ "id": "e1", "source": "n1", "target": "n2", "assumption": "..." }],',
      '  "logframe": { "goal": "...", "goalIndicators": "...", "goalMov": "...", "goalAssumptions": "...", "outcomes": "...", "outcomeIndicators": "...", "outcomeMov": "...", "outcomeAssumptions": "...", "outputs": "...", "outputIndicators": "...", "outputMov": "...", "outputAssumptions": "...", "activities": "...", "activityIndicators": "...", "activityMov": "...", "activityAssumptions": "..." },',
      '  "logframeItems": [{ "levelType": "goal|outcome|output|activity", "title": "...", "description": "...", "assumptions": "...", "parentTitle": null }],',
      '  "suggestedIndicators": [{ "name": "...", "level": "goal|outcome|output|activity", "unit": "%|count|score", "direction": "increase|decrease|maintain", "baselinePlaceholder": "0", "targetPlaceholder": "80" }]',
      '}',
      '',
      `Project Title: ${projectName}`,
      body.project.donorName ? `Donor: ${body.project.donorName}` : '',
      body.project.description ? `Description: ${body.project.description}` : '',
      body.sector || body.project.sector ? `Sector: ${body.sector || body.project.sector}` : '',
      body.geography || body.project.location ? `Geography: ${body.geography || body.project.location}` : '',
      body.targetGroup ? `Target Group: ${body.targetGroup}` : '',
      body.timeframe ? `Timeframe: ${body.timeframe}` : '',
      `Problem Statement & Goals: ${problemStatement}`
    ]
      .filter(Boolean)
      .join('\n');

    const model = 'gemini-2.5-flash';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const geminiResp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.35
        }
      })
    });

    const geminiJson = await geminiResp.json();
    if (!geminiResp.ok) {
      const msg = geminiJson?.error?.message || `Gemini API returned status ${geminiResp.status}`;
      return new Response(JSON.stringify({ success: false, error: msg }), {
        status: 502,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const rawText = geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(rawText);

    return new Response(
      JSON.stringify({
        success: true,
        data: {
          ...parsed,
          model,
          generatedAt: new Date().toISOString()
        }
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected Edge Function error';
    return new Response(JSON.stringify({ success: false, error: message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
});
