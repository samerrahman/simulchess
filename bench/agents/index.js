import { RandomAgent, CaptureBiasedAgent, TacticalStochasticAgent } from './stochastic.js';
import { AnthropicAgent, GeminiAgent, OpenAIAgent } from './llm.js';
import { EngineAgent } from './engine.js';

function parseParams(parts) {
  const params = {};
  for (const part of parts) {
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) params[key] = val;
  }
  return params;
}

/**
 * Parses an agent specification string into a configured agent instance.
 *
 * Examples:
 *   random
 *   capture:temp=0.5
 *   tactical:temp=0.45
 *   anthropic:claude-opus-5-5
 *   anthropic:claude-opus-4-5:thinking=4096
 *   gemini:gemini-carbon:temp=0.2
 *   openai:gpt-5:reasoning=medium
 */
export function createAgent(spec, globalOptions = {}) {
  if (!spec || typeof spec !== 'string') {
    throw new Error('Agent spec must be a non-empty string');
  }

  // A baseUrl contains ':' (scheme, port), so pull it out before splitting on ':'.
  // It ends at the next ':key=' segment or the end of the spec.
  let baseUrlFromSpec;
  const urlMatch = spec.match(/:baseUrl=(.+?)(?=:[A-Za-z][A-Za-z0-9]*=|$)/);
  const specForSplit = urlMatch ? spec.replace(urlMatch[0], '') : spec;
  if (urlMatch) baseUrlFromSpec = urlMatch[1];

  const parts = specForSplit.split(':');
  const head = parts[0].toLowerCase().trim();

  if (head === 'random') {
    const params = parseParams(parts.slice(1));
    return new RandomAgent({
      spec,
      name: globalOptions.name || params.name || 'Random',
    });
  }

  if (head === 'engine') {
    const params = parseParams(parts.slice(1));
    return new EngineAgent({ spec, name: globalOptions.name || params.name, depth: params.depth, tau: params.tau, pick: params.pick, draws: params.draws });
  }

  if (head === 'capture') {
    const params = parseParams(parts.slice(1));
    return new CaptureBiasedAgent({
      spec,
      temp: params.temp !== undefined ? Number(params.temp) : undefined,
      name: globalOptions.name || params.name,
    });
  }

  if (head === 'tactical') {
    const params = parseParams(parts.slice(1));
    return new TacticalStochasticAgent({
      spec,
      temp: params.temp !== undefined ? Number(params.temp) : undefined,
      name: globalOptions.name || params.name,
    });
  }

  if (head === 'anthropic' || head === 'gemini' || head === 'openai') {
    if (parts.length < 2 || !parts[1].trim()) {
      throw new Error(`Provider "${head}" requires a model ID, e.g. "${head}:model-name"`);
    }
    const model = parts[1].trim();
    const params = parseParams(parts.slice(2));

    const llmOptions = {
      spec,
      model,
      name: globalOptions.name || params.name || `${head}:${model}`,
      temp: params.temp !== undefined ? Number(params.temp) : globalOptions.temp,
      maxTokens: params.maxTokens !== undefined ? Number(params.maxTokens) : globalOptions.maxTokens,
      thinking: params.thinking !== undefined
        ? (params.thinking === 'adaptive' ? 'adaptive' : Number(params.thinking))
        : globalOptions.thinking,
      effort: params.effort || globalOptions.effort,
      reasoning: params.reasoning || globalOptions.reasoning,
      maxRetries: globalOptions.maxRetries,
      timeoutMs: globalOptions.timeoutMs,
      apiKeyEnv: params.keyEnv,
      baseUrl: baseUrlFromSpec || params.baseUrl,
      api: params.api,
    };

    if (head === 'anthropic') return new AnthropicAgent(llmOptions);
    if (head === 'gemini') return new GeminiAgent(llmOptions);
    return new OpenAIAgent(llmOptions);
  }

  throw new Error(
    `Unknown agent spec "${spec}". Valid prefixes: random, capture, tactical, anthropic:<model>, gemini:<model>, openai:<model>`,
  );
}

export function listAvailableAgents() {
  return [
    'random                           Uniform random legal moves (seeded)',
    'capture[:temp=0.5]               Stochastic capture/promotion-biased policy',
    'tactical[:temp=0.45]             Stochastic tactical policy (king safety, defend ambushes, captures)',
    'engine[:depth=2][:tau=1][:pick=sample|best][:draws=zero|lead]   Grader-based engine: equilibrium play 1 or 2 turns deep; draws=lead scores draws as losing your lead',
    'anthropic:<model>[:options]      Anthropic Messages API (uses ANTHROPIC_API_KEY)',
    'gemini:<model>[:options]         Google Gemini REST API (uses GEMINI_API_KEY / GOOGLE_API_KEY)',
    'openai:<model>[:options]         OpenAI-compatible Chat Completions API (uses OPENAI_API_KEY)',
  ];
}
