import { SYSTEM_PROMPT, buildTurnPrompt, parseMoveResponse } from '../format.js';

function addUsage(acc, delta) {
  if (!delta) return;
  acc.inputTokens += Number(delta.inputTokens || 0);
  acc.outputTokens += Number(delta.outputTokens || 0);
  acc.reasoningTokens += Number(delta.reasoningTokens || 0);
}

// Account-level failures (billing, auth, permissions) aren't the model's fault:
// abort the run instead of scoring the game as a forfeit.
export class FatalProviderError extends Error {}

function isFatalProviderError(err) {
  const status = Number(err?.status || 0);
  const msg = String(err?.message || '');
  if (status === 401 || status === 402 || status === 403) return true;
  return /credit|billing|prepay|insufficient.?(funds|balance)|payment required|invalid.?api.?key|permission denied/i.test(msg);
}

class BaseLLMAgent {
  constructor(options = {}) {
    this.kind = 'llm';
    this.provider = options.provider;
    this.model = options.model;
    this.name = options.name || `${options.provider}:${options.model}`;
    this.spec = options.spec || `${options.provider}:${options.model}`;
    this.temperature = options.temp !== undefined ? Number(options.temp) : 0.2;
    this.maxTokens = options.maxTokens !== undefined ? Number(options.maxTokens) : 1024;
    this.thinking = options.thinking === undefined || options.thinking === null
      ? null
      : (options.thinking === 'adaptive' ? 'adaptive' : Number(options.thinking));
    this.effort = options.effort || null;
    this.reasoningEffort = options.reasoning || null;
    this.maxRetries = options.maxRetries !== undefined ? Number(options.maxRetries) : 2;
    this.timeoutMs = options.timeoutMs !== undefined ? Number(options.timeoutMs) : 60000;
  }

  async chooseMove(ctx) {
    const messages = [{ role: 'user', content: buildTurnPrompt(ctx) }];
    const usage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
    let totalLatencyMs = 0;
    let invalidAttempts = 0;
    let lastError = '';
    let lastRaw = '';
    let lastReasoning = '';
    let lastThoughtSummary = '';
    const popts = ctx.promptOptions || {};
    const systemPrompt = ctx.systemPrompt || SYSTEM_PROMPT;
    // In retry-until-legal mode, illegal moves are re-asked (without revealing the legal list)
    // up to a safety cap; API errors keep the normal retry budget.
    const illegalBudget = popts.retryUntilLegal ? Number(popts.maxIllegalRetries || 25) : this.maxRetries;
    let apiFailures = 0;

    for (let attempt = 0; attempt <= Math.max(this.maxRetries, illegalBudget); attempt++) {
      const t0 = performance.now();
      let res;
      try {
        res = await this.callModel(systemPrompt, messages);
      } catch (err) {
        totalLatencyMs += performance.now() - t0;
        lastError = err?.message || String(err);
        if (isFatalProviderError(err)) {
          throw new FatalProviderError(`[${this.name}] ${lastError}`);
        }
        const isDailyQuota = /\bper day\b/i.test(lastError) || /retry in \d+h/i.test(lastError);
        apiFailures++;
        if (!isDailyQuota && apiFailures <= this.maxRetries) {
          const retryMatch = lastError.match(/retry in (\d+(?:\.\d+)?)s/i);
          const delayMs = retryMatch
            ? Math.min(25000, Math.ceil(Number(retryMatch[1]) * 1000) + 500)
            : 1500 * (attempt + 1);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        return {
          move: null,
          reasoning: lastReasoning,
          thoughtSummary: lastThoughtSummary,
          raw: lastRaw,
          latencyMs: totalLatencyMs,
          usage,
          invalidAttempts,
          failed: true,
          failureType: 'api_error',
          error: lastError,
        };
      }

      totalLatencyMs += performance.now() - t0;
      addUsage(usage, res.usage);
      lastRaw = res.text || '';
      if (res.thoughtSummary) lastThoughtSummary = res.thoughtSummary;

      const parsed = parseMoveResponse(lastRaw, ctx.legalMoves);
      if (parsed.reasoning) lastReasoning = parsed.reasoning;
      else if (res.thoughtSummary) lastReasoning = res.thoughtSummary;

      if (parsed.ok) {
        return {
          move: parsed.move,
          note: parsed.note || '',
          reasoning: lastReasoning,
          thoughtSummary: lastThoughtSummary,
          raw: lastRaw,
          latencyMs: totalLatencyMs,
          usage,
          invalidAttempts,
          failed: false,
          error: null,
        };
      }

      invalidAttempts++;
      lastError = parsed.error;
      if (invalidAttempts > illegalBudget) break;
      messages.push({ role: 'assistant', content: lastRaw || '(empty)' });
      messages.push({
        role: 'user',
        content: popts.legalMoves === false
          ? `Invalid response: ${parsed.error}. That move cannot be played in this position. Choose a different legal move and reply ONLY with the same JSON format as before.`
          : `Invalid response: ${parsed.error}. Pick a single legal UCI move from the legal moves list and reply ONLY with JSON: {"reasoning": "...", "move": "<uci>"}`,
      });
    }

    return {
      move: null,
      reasoning: lastReasoning,
      thoughtSummary: lastThoughtSummary,
      raw: lastRaw,
      latencyMs: totalLatencyMs,
      usage,
      invalidAttempts,
      failed: true,
      failureType: 'illegal_move',
      error: lastError || 'Failed to produce a legal move',
    };
  }
}

export class AnthropicAgent extends BaseLLMAgent {
  constructor(options = {}) {
    super({ ...options, provider: 'anthropic' });
    this.apiKeyEnv = options.apiKeyEnv || 'ANTHROPIC_API_KEY';
    this.baseUrl = (options.baseUrl || process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1/messages').replace(/\/$/, '');
  }

  getApiKey() {
    return process.env[this.apiKeyEnv] || '';
  }

  validateConfig() {
    if (!this.getApiKey()) {
      throw new Error(
        `Missing API key for ${this.name}. Set environment variable ${this.apiKeyEnv} before running.`,
      );
    }
  }

  // Claude 4.7+ and the 5.x family reject sampling params (temperature) and
  // fixed thinking budgets; thinking is adaptive and controlled via effort.
  isModernClaude() {
    return /^claude-(opus-4-[78]|(opus|sonnet|haiku|fable|mythos)-5)/.test(this.model);
  }

  async callModel(systemPrompt, messages) {
    const apiKey = this.getApiKey();
    const modern = this.isModernClaude();
    const body = {
      model: this.model,
      max_tokens:
        modern || this.thinking === 'adaptive'
          ? Math.max(this.maxTokens, 8000)
          : typeof this.thinking === 'number' && this.thinking > 0
          ? Math.max(this.maxTokens, this.thinking + 512)
          : this.maxTokens,
      system: systemPrompt,
      messages,
    };

    if (modern) {
      // Omit `thinking` (runs adaptive by default) and `temperature`.
    } else if (this.thinking === 'adaptive') {
      body.thinking = { type: 'adaptive' };
    } else if (typeof this.thinking === 'number' && this.thinking > 0) {
      body.thinking = { type: 'enabled', budget_tokens: this.thinking };
    } else if (Number.isFinite(this.temperature)) {
      body.temperature = this.temperature;
    }

    if (this.effort) {
      body.output_config = { effort: this.effort };
    }

    const resp = await fetch(this.baseUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = data?.error?.message || `HTTP ${resp.status}`;
      throw Object.assign(new Error(`Anthropic API error: ${msg}`), { status: resp.status });
    }

    const textParts = [];
    const thoughtParts = [];
    for (const block of data.content || []) {
      if (block.type === 'text' && block.text) textParts.push(block.text);
      if (block.type === 'thinking' && block.thinking) thoughtParts.push(block.thinking);
    }

    return {
      text: textParts.join('\n').trim(),
      thoughtSummary: thoughtParts.join('\n').trim(),
      usage: {
        inputTokens: data.usage?.input_tokens || 0,
        outputTokens: data.usage?.output_tokens || 0,
        reasoningTokens: 0,
      },
    };
  }
}

export class GeminiAgent extends BaseLLMAgent {
  constructor(options = {}) {
    super({ ...options, provider: 'gemini' });
    this.apiKeyEnv = options.apiKeyEnv || 'GEMINI_API_KEY';
    this.explicitBaseUrl = options.baseUrl || process.env.GEMINI_BASE_URL || null;
  }

  getApiKey() {
    return process.env[this.apiKeyEnv] || process.env.GOOGLE_API_KEY || '';
  }

  getBaseUrl() {
    if (this.explicitBaseUrl) {
      return this.explicitBaseUrl.replace(/\/$/, '');
    }
    if (process.env.GEMINI_VERTEX_EXPRESS === '1') {
      return 'https://aiplatform.googleapis.com/v1/publishers/google';
    }
    return 'https://generativelanguage.googleapis.com/v1beta';
  }

  validateConfig() {
    if (!this.getApiKey()) {
      throw new Error(
        `Missing API key for ${this.name}. Set environment variable ${this.apiKeyEnv} (or GOOGLE_API_KEY) before running.`,
      );
    }
  }

  async callModel(systemPrompt, messages) {
    const apiKey = this.getApiKey();
    const url = `${this.getBaseUrl()}/models/${encodeURIComponent(this.model)}:generateContent`;

    const contents = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

    const generationConfig = {
      maxOutputTokens: this.maxTokens,
    };

    if (Number.isFinite(this.temperature)) {
      generationConfig.temperature = this.temperature;
    }

    if (this.thinking === 'adaptive') {
      generationConfig.thinkingConfig = {
        includeThoughts: true,
      };
      generationConfig.maxOutputTokens = Math.max(this.maxTokens, 1600);
    } else if (typeof this.thinking === 'number' && this.thinking > 0) {
      generationConfig.thinkingConfig = {
        thinkingBudget: this.thinking,
        includeThoughts: true,
      };
      generationConfig.maxOutputTokens = Math.max(this.maxTokens, this.thinking + 512);
    } else if (this.thinking === 0) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
      generationConfig.responseMimeType = 'application/json';
    } else {
      generationConfig.responseMimeType = 'application/json';
    }

    const body = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig,
    };

    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = data?.error?.message || `HTTP ${resp.status}`;
      throw Object.assign(new Error(`Gemini API error: ${msg}`), { status: resp.status });
    }

    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    const textParts = [];
    const thoughtParts = [];
    for (const part of parts) {
      if (part.thought && part.text) {
        thoughtParts.push(part.text);
      } else if (part.text) {
        textParts.push(part.text);
      }
    }

    return {
      text: textParts.join('\n').trim(),
      thoughtSummary: thoughtParts.join('\n').trim(),
      usage: {
        inputTokens: data.usageMetadata?.promptTokenCount || 0,
        outputTokens: data.usageMetadata?.candidatesTokenCount || 0,
        reasoningTokens: data.usageMetadata?.thoughtsTokenCount || 0,
      },
    };
  }
}

export class OpenAIAgent extends BaseLLMAgent {
  constructor(options = {}) {
    super({ ...options, provider: 'openai' });
    this.apiKeyEnv = options.apiKeyEnv || 'OPENAI_API_KEY';
    this.baseUrl = (options.baseUrl || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
    // 'responses' (default for api.openai.com) returns reasoning summaries; 'chat' uses
    // Chat Completions, the default for any other base URL (vLLM, Ollama, etc.).
    this.isLocal = !/api\.openai\.com/.test(this.baseUrl);
    this.api = options.api || (this.isLocal ? 'chat' : 'responses');
  }

  getApiKey() {
    // Local OpenAI-compatible servers usually don't check the key.
    return process.env[this.apiKeyEnv] || (this.isLocal ? 'EMPTY' : '');
  }

  async callResponses(systemPrompt, messages) {
    const body = {
      model: this.model,
      instructions: systemPrompt,
      input: messages.map((m) => ({ role: m.role, content: m.content })),
      max_output_tokens: this.maxTokens,
    };
    if (this.reasoningEffort) {
      body.reasoning = { effort: this.reasoningEffort, summary: 'auto' };
    } else if (Number.isFinite(this.temperature)) {
      body.temperature = this.temperature;
    }
    const resp = await fetch(`${this.baseUrl}/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.getApiKey()}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = data?.error?.message || `HTTP ${resp.status}`;
      throw Object.assign(new Error(`OpenAI API error: ${msg}`), { status: resp.status });
    }
    const textParts = [], thoughtParts = [];
    for (const item of data.output || []) {
      if (item.type === 'message') {
        for (const c of item.content || []) if (c.type === 'output_text' && c.text) textParts.push(c.text);
      } else if (item.type === 'reasoning') {
        for (const sm of item.summary || []) if (sm.text) thoughtParts.push(sm.text);
      }
    }
    const reasoningTokens = data.usage?.output_tokens_details?.reasoning_tokens || 0;
    return {
      text: (data.output_text || textParts.join('\n')).trim(),
      thoughtSummary: thoughtParts.join('\n\n').trim(),
      usage: {
        inputTokens: data.usage?.input_tokens || 0,
        // output_tokens includes reasoning tokens; split so totals don't double-count.
        outputTokens: Math.max(0, (data.usage?.output_tokens || 0) - reasoningTokens),
        reasoningTokens,
      },
    };
  }

  validateConfig() {
    if (!this.getApiKey()) {
      throw new Error(
        `Missing API key for ${this.name}. Set environment variable ${this.apiKeyEnv} before running.`,
      );
    }
  }

  async callModel(systemPrompt, messages) {
    if (this.api !== 'chat') return this.callResponses(systemPrompt, messages);
    const apiKey = this.getApiKey();
    const url = `${this.baseUrl}/chat/completions`;

    const fullMessages = [
      { role: 'system', content: systemPrompt },
      ...messages,
    ];

    const body = {
      model: this.model,
      messages: fullMessages,
      max_completion_tokens: this.maxTokens,
    };

    if (this.reasoningEffort) {
      body.reasoning_effort = this.reasoningEffort;
    } else if (Number.isFinite(this.temperature)) {
      body.temperature = this.temperature;
    }

    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = data?.error?.message || `HTTP ${resp.status}`;
      throw Object.assign(new Error(`OpenAI API error: ${msg}`), { status: resp.status });
    }

    const msg = data.choices?.[0]?.message || {};
    const text = msg.content || '';
    return {
      text: String(text).trim(),
      thoughtSummary: String(msg.reasoning_content || msg.reasoning || '').trim(),
      usage: {
        inputTokens: data.usage?.prompt_tokens || 0,
        // completion_tokens already includes reasoning tokens; split them so totals don't double-count.
        outputTokens: Math.max(0, (data.usage?.completion_tokens || 0) - (data.usage?.completion_tokens_details?.reasoning_tokens || 0)),
        reasoningTokens: data.usage?.completion_tokens_details?.reasoning_tokens || 0,
      },
    };
  }
}
