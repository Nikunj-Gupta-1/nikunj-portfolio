import { buildAgentSystemPrompt } from "../data/portfolioData.js";
import { generateLocalAgentResponse } from "../utils/localAgentFallback.js";

const SYSTEM_PROMPT = buildAgentSystemPrompt();

export const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
export const DEFAULT_OPENROUTER_MODEL = "openrouter/free";
export const DEFAULT_OPENROUTER_FALLBACK_MODELS = [
  "meta-llama/llama-3.1-8b-instruct",
  "openai/gpt-4o-mini"
];
const DEFAULT_SITE_URL = "https://nikunj-gupta.netlify.app";
const DEFAULT_APP_TITLE = "nikunj-agent portfolio assistant";

const PLACEHOLDER_KEYS = new Set([
  "your_openrouter_api_key_here",
  "your_api_key_here",
  "sk-or-v1-your-key-here"
]);

/**
 * Resolves the ordered, deduplicated list of OpenRouter models to attempt.
 * Set OPENROUTER_FALLBACK_MODELS="none" to force primary-only (e.g. strictly free).
 */
export function resolveOpenRouterModels(env = {}) {
  const primary = String(env.OPENROUTER_MODEL || "").trim() || DEFAULT_OPENROUTER_MODEL;
  const rawFallbacks = env.OPENROUTER_FALLBACK_MODELS;

  let fallbacks;
  if (rawFallbacks === undefined) {
    fallbacks = DEFAULT_OPENROUTER_FALLBACK_MODELS;
  } else {
    const trimmed = String(rawFallbacks).trim();
    if (!trimmed || trimmed.toLowerCase() === "none") {
      fallbacks = [];
    } else {
      fallbacks = trimmed
        .split(",")
        .map((m) => m.trim())
        .filter(Boolean);
    }
  }

  return [...new Set([primary, ...fallbacks])];
}

export function isFreeOpenRouterModel(model) {
  const m = String(model || "").trim().toLowerCase();
  return m === "openrouter/free" || m.endsWith(":free");
}

/**
 * Strips any <think>...</think> reasoning traces emitted by reasoning LLMs
 * before returning the final answer.
 */
export function stripReasoningTags(text) {
  return String(text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
}

/**
 * Builds sanitized OpenAI-compatible messages from prior history and the current query,
 * dropping any trailing duplicate user turn if the caller already included it in history.
 */
export function buildChatMessages(message, history = []) {
  const cleanUserText = String(message || "").trim().slice(0, 1000);
  const sanitizedHistory = [];

  for (const turn of Array.isArray(history) ? history.slice(-6) : []) {
    if (!turn || !turn.content) continue;
    const text = String(turn.content).trim().slice(0, 1500);
    if (!text) continue;
    sanitizedHistory.push({
      role: turn.role === "assistant" ? "assistant" : "user",
      content: text
    });
  }

  const lastTurn = sanitizedHistory[sanitizedHistory.length - 1];
  if (lastTurn && lastTurn.role === "user" && lastTurn.content === cleanUserText) {
    sanitizedHistory.pop();
  }

  return [
    { role: "system", content: SYSTEM_PROMPT },
    ...sanitizedHistory,
    { role: "user", content: cleanUserText }
  ];
}

/**
 * Maps an OpenRouter fetch or HTTP error to a concise, non-secret fallbackReason code.
 */
export function classifyOpenRouterError(err) {
  if (!err) return "upstream_error";
  if (err.name === "TimeoutError" || err.name === "AbortError") return "timeout";
  if (typeof err.code === "string" && err.code) return err.code;
  const status = err.status;
  const detail = String(err.message || "").toLowerCase();
  if (status === 401 || status === 403) return "auth_error";
  if (status === 402) return "insufficient_credits";
  if (status === 429) return "rate_limited";
  if (status === 404 && (detail.includes("data policy") || detail.includes("privacy"))) {
    return "data_policy_blocked";
  }
  if (status === 404 || status === 410) return "model_unavailable";
  if (status === 400) return "bad_request";
  return "upstream_error";
}

async function callOpenRouterModel({
  apiKey,
  model,
  messages,
  siteUrl,
  appTitle,
  timeoutMs = 9000,
  fetchImpl = fetch,
  disableReasoning = isFreeOpenRouterModel(model)
}) {
  const maxTokens = isFreeOpenRouterModel(model) ? 1024 : 900;
  const payload = {
    model,
    messages,
    temperature: 0.25,
    top_p: 0.95,
    max_tokens: maxTokens
  };
  if (disableReasoning) {
    payload.reasoning = { enabled: false };
  }

  const response = await fetchImpl(OPENROUTER_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "HTTP-Referer": siteUrl,
      "X-Title": appTitle
    },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const errText = await response.text();
    if (disableReasoning && response.status === 400 && /reasoning/i.test(errText)) {
      return callOpenRouterModel({
        apiKey,
        model,
        messages,
        siteUrl,
        appTitle,
        timeoutMs,
        fetchImpl,
        disableReasoning: false
      });
    }
    const err = new Error(`OpenRouter (${model}) HTTP ${response.status}: ${errText.slice(0, 220)}`);
    err.status = response.status;
    throw err;
  }

  const data = await response.json();
  const msgObj = data?.choices?.[0]?.message || {};
  const rawText = typeof msgObj.content === "string" ? msgObj.content : "";
  const cleaned = stripReasoningTags(rawText);
  if (!cleaned) {
    const err = new Error(`Empty content from OpenRouter (${model})`);
    err.code = "empty_response";
    throw err;
  }

  const resolvedModel = String(data?.model || model).trim();
  return {
    reply: cleaned,
    provider: `openrouter (${resolvedModel})`
  };
}

/**
 * Shared Environment-Agnostic Chat Processor
 * Used by Netlify Functions (`netlify/functions/chat.mjs`),
 * Cloudflare Pages Functions (`functions/api/chat.js`), and the local dev server.
 */
export async function processChatRequest({
  message,
  history = [],
  env = {},
  fetchImpl = fetch
}) {
  const cleanMessage = String(message || "").trim();
  if (!cleanMessage) {
    return { statusCode: 400, payload: { error: "Message is required." } };
  }

  // Tier 0: Instant CLI slash commands & privacy guardrails (0ms, $0)
  if (cleanMessage.startsWith("/") || /phone|whatsapp|student\s*id/i.test(cleanMessage)) {
    return {
      statusCode: 200,
      payload: {
        reply: generateLocalAgentResponse(cleanMessage),
        provider: "nikunj-agent-cli"
      }
    };
  }

  // Tier 1: OpenRouter (primary + optional fallback models)
  const apiKey = String(env.OPENROUTER_API_KEY || "").trim();
  let fallbackReason = "missing_api_key";

  if (apiKey && !PLACEHOLDER_KEYS.has(apiKey.toLowerCase())) {
    const modelsToTry = resolveOpenRouterModels(env);
    const messages = buildChatMessages(cleanMessage, history);
    const siteUrl = String(env.OPENROUTER_SITE_URL || "").trim() || DEFAULT_SITE_URL;
    const appTitle = String(env.OPENROUTER_APP_TITLE || "").trim() || DEFAULT_APP_TITLE;
    const timeoutMs = Number(env.OPENROUTER_TIMEOUT_MS) || 9000;

    for (const model of modelsToTry) {
      try {
        const res = await callOpenRouterModel({
          apiKey,
          model,
          messages,
          siteUrl,
          appTitle,
          timeoutMs,
          fetchImpl
        });
        return { statusCode: 200, payload: res };
      } catch (err) {
        fallbackReason = classifyOpenRouterError(err);
        console.warn(`[nikunj-agent] ${err.message} [${fallbackReason}]`);
        if (fallbackReason === "auth_error" || fallbackReason === "insufficient_credits") {
          break;
        }
      }
    }
  } else {
    console.warn("[nikunj-agent] OPENROUTER_API_KEY not configured; using local fallback.");
  }

  // Tier 2: Deterministic Local Knowledge-Base Fallback
  return {
    statusCode: 200,
    payload: {
      reply: generateLocalAgentResponse(cleanMessage),
      provider: "local-knowledge-engine",
      fallbackReason
    }
  };
}
