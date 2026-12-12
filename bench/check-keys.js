#!/usr/bin/env node
import { loadEnv } from './env.js';

async function checkAnthropic() {
  const apiKey = process.env.ANTHROPIC_API_KEY || '';
  if (!apiKey) {
    return { ok: false, error: 'ANTHROPIC_API_KEY is not set' };
  }

  const baseUrl = (process.env.ANTHROPIC_MODELS_URL || 'https://api.anthropic.com/v1/models?limit=50');
  const resp = await fetch(baseUrl, {
    method: 'GET',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    signal: AbortSignal.timeout(15000),
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = data?.error?.message || `HTTP ${resp.status}`;
    return { ok: false, status: resp.status, error: msg };
  }

  const models = (data.data || []).map((m) => ({
    id: m.id,
    displayName: m.display_name || m.id,
    createdAt: m.created_at || null,
  }));

  return { ok: true, models };
}

async function checkGemini() {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
  if (!apiKey) {
    return { ok: false, error: 'GEMINI_API_KEY / GOOGLE_API_KEY is not set' };
  }

  const isVertexExpress = apiKey.startsWith('AQ.');
  const aiStudioBase = 'https://generativelanguage.googleapis.com/v1beta';
  const vertexExpressBase = 'https://aiplatform.googleapis.com/v1/publishers/google';

  if (!process.env.GEMINI_BASE_URL) {
    const listUrl = `${aiStudioBase}/models`;
    const listResp = await fetch(listUrl, {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(15000),
    });
    const listData = await listResp.json().catch(() => ({}));
    if (listResp.ok) {
      const models = (listData.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => m.name.replace(/^models\//, ''));
      return { ok: true, endpoint: aiStudioBase, mode: 'ai-studio', models };
    }
    if (!isVertexExpress) {
      return {
        ok: false,
        endpoint: aiStudioBase,
        status: listResp.status,
        error: listData?.error?.message || `HTTP ${listResp.status}`,
      };
    }
  }

  const baseUrl = (
    process.env.GEMINI_BASE_URL ||
    (isVertexExpress ? vertexExpressBase : aiStudioBase)
  ).replace(/\/$/, '');

  // Vertex AI Express Mode doesn't support GET /models listing with AQ. keys;
  // probe the cheapest candidates with a tiny 4-token request.
  const candidates = ['gemini-2.5-flash-lite', 'gemini-2.0-flash-lite', 'gemini-2.5-flash'];
  const errors = [];

  for (const model of candidates) {
    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'ok' }] }],
        generationConfig: { maxOutputTokens: 4, temperature: 0 },
      }),
      signal: AbortSignal.timeout(15000),
    });

    const data = await resp.json().catch(() => ({}));
    if (resp.ok) {
      return {
        ok: true,
        endpoint: baseUrl,
        mode: 'vertex-express',
        workingCheapModel: model,
        usage: {
          inputTokens: data.usageMetadata?.promptTokenCount || 0,
          outputTokens: data.usageMetadata?.candidatesTokenCount || 0,
        },
      };
    }

    const msg = data?.error?.message || `HTTP ${resp.status}`;
    errors.push({ model, status: resp.status, error: msg });
    if (resp.status === 401 || resp.status === 403) {
      return {
        ok: false,
        endpoint: baseUrl,
        mode: 'vertex-express',
        status: resp.status,
        error: msg,
        errors,
      };
    }
  }

  return {
    ok: false,
    endpoint: baseUrl,
    mode: 'vertex-express',
    error: 'No candidate cheap model succeeded',
    errors,
  };
}

async function main() {
  loadEnv();

  console.log('Checking Anthropic and Gemini API keys (minimal/free metadata probes)...');
  const [anthRes, gemRes] = await Promise.all([checkAnthropic(), checkGemini()]);

  console.log('\n--- Anthropic ---');
  if (anthRes.ok) {
    console.log(`Status: OK (${anthRes.models.length} models accessible)`);
    for (const m of anthRes.models) {
      console.log(`  - ${m.id} (${m.displayName})`);
    }
  } else {
    console.error(`Status: FAILED (${anthRes.status || 'N/A'}) - ${anthRes.error}`);
  }

  console.log('\n--- Gemini ---');
  if (gemRes.ok) {
    console.log(`Status: OK (mode=${gemRes.mode}, endpoint=${gemRes.endpoint})`);
    if (gemRes.workingCheapModel) {
      console.log(`  Verified cheap model: ${gemRes.workingCheapModel} (probe tokens: in=${gemRes.usage.inputTokens}, out=${gemRes.usage.outputTokens})`);
    }
    if (gemRes.models) {
      for (const id of gemRes.models) {
        console.log(`  - ${id}`);
      }
    }
  } else {
    console.error(`Status: FAILED (${gemRes.status || 'N/A'}, endpoint=${gemRes.endpoint || 'N/A'}) - ${gemRes.error}`);
    if (gemRes.errors) {
      for (const e of gemRes.errors) {
        console.error(`  - ${e.model}: [${e.status}] ${e.error}`);
      }
    }
  }

  if (!anthRes.ok || !gemRes.ok) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
