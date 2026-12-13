import test from "node:test";
import assert from "node:assert/strict";
import {
  PROFILE,
  PILLARS,
  FLAGSHIP_PROJECTS,
  ARCHIVE_PROJECTS,
  RESUME_TRACKS,
  PROJECT_MEDIA,
  SKILL_PROJECT_MAP,
  buildAgentSystemPrompt
} from "../src/data/portfolioData.js";
import { generateLocalAgentResponse } from "../src/utils/localAgentFallback.js";
import {
  OPENROUTER_ENDPOINT,
  DEFAULT_OPENROUTER_MODEL,
  DEFAULT_OPENROUTER_FALLBACK_MODELS,
  stripReasoningTags,
  resolveOpenRouterModels,
  buildChatMessages,
  classifyOpenRouterError,
  processChatRequest
} from "../src/server/chatCore.js";
import { handler as netlifyChatHandler } from "../netlify/functions/chat.mjs";
import { onRequestPost as cloudflareChatHandler } from "../functions/api/chat.js";
import { renderMarkdown } from "../src/utils/markdown.js";

test("Portfolio data has 3 equal pillars, 12 flagship projects (4 per pillar), and 11 archive projects", () => {
  assert.equal(PILLARS.length, 3);
  assert.equal(FLAGSHIP_PROJECTS.length, 12);
  assert.equal(ARCHIVE_PROJECTS.length, 11);
  assert.equal(RESUME_TRACKS.length, 3);

  for (const pillar of PILLARS) {
    const count = FLAGSHIP_PROJECTS.filter((p) => p.pillar === pillar.id).length;
    assert.equal(count, 4, `Expected 4 flagship projects for pillar ${pillar.id}, got ${count}`);
  }
});

test("Privacy Guardrail: No phone numbers, student ID, personal paths, private metrics, or stealth brand tokens exist in portfolioData, fallback, or System Prompt", () => {
  const sysPrompt = buildAgentSystemPrompt();
  const serializedPublic = JSON.stringify({
    PROFILE,
    FLAGSHIP_PROJECTS,
    ARCHIVE_PROJECTS,
    RESUME_TRACKS,
    PROJECT_MEDIA,
    SKILL_PROJECT_MAP
  });
  const fallbackSamples = [
    generateLocalAgentResponse("/help"),
    generateLocalAgentResponse("/archive"),
    generateLocalAgentResponse("Tell me about the Cross-Platform Photo Suite"),
    generateLocalAgentResponse("Summarize Nikunj's projects")
  ].join("\n");
  const forbiddenTokens = [
    "2023A7PS0229U",
    "814 8234",
    "7042004636",
    "+971 50",
    "/Users/nikunjgupta",
    "10,146",
    "67,390",
    "32,424",
    "nootch-oc",
    "memoryarium",
    "memorykit",
    "polar.sh",
    "memoryarium.app",
    "_memoryarium._tcp"
  ];
  const lowerPrompt = sysPrompt.toLowerCase();
  const lowerPublic = serializedPublic.toLowerCase();
  const lowerFallback = fallbackSamples.toLowerCase();
  for (const token of forbiddenTokens) {
    const needle = token.toLowerCase();
    assert.equal(
      lowerPrompt.includes(needle),
      false,
      `System prompt must not contain sensitive/stealth token: ${token}`
    );
    assert.equal(
      lowerPublic.includes(needle),
      false,
      `Public portfolio data must not contain sensitive/stealth token: ${token}`
    );
    assert.equal(
      lowerFallback.includes(needle),
      false,
      `Fallback agent responses must not contain sensitive/stealth token: ${token}`
    );
  }
});

test("Local Agent Fallback answers queries on Flagship, Hidden/Archive Projects, Internships, and Privacy", () => {
  const archiveReply = generateLocalAgentResponse("What are the smaller or hobby projects not on the main grid?");
  assert.match(archiveReply, /Local-Agent-Rs/);
  assert.match(archiveReply, /Cross-Platform Private Offline AI Photo Suite/);
  assert.match(archiveReply, /miniSOC/);
  assert.match(archiveReply, /Digital Scotland Yard/);
  assert.match(archiveReply, /Multiverse RPG/);
  assert.match(archiveReply, /RoomFrame v1/);
  assert.match(archiveReply, /NetWatch/);
  assert.match(archiveReply, /Next Class/);
  assert.match(archiveReply, /Docker & Kubernetes/);

  const miniSocReply = generateLocalAgentResponse("Tell me about miniSOC and Wazuh");
  assert.match(miniSocReply, /Wazuh 4\.14/);
  assert.match(miniSocReply, /OpenSearch/);

  const trustGateReply = generateLocalAgentResponse("Tell me about TrustGate MLX QLoRA and AST reachability");
  assert.match(trustGateReply, /TrustGate-3B-LoRA/);
  assert.match(trustGateReply, /0\.0%/);

  const localAgentRsReply = generateLocalAgentResponse("Tell me about Local-Agent-Rs");
  assert.match(localAgentRsReply, /Rust/);
  assert.match(localAgentRsReply, /axum/);
  assert.match(localAgentRsReply, /40\/40/);
  assert.match(localAgentRsReply, /MIT/);

  const localAgentReply = generateLocalAgentResponse("Tell me about local-agent and Magnitude context modes");
  assert.match(localAgentReply, /Magnitude/);
  assert.match(localAgentReply, /OpenRouter/);
  assert.match(localAgentReply, /39\/39/);
  assert.doesNotMatch(localAgentReply, /NVIDIA NIM|Flask SSE/);

  const scotlandReply = generateLocalAgentResponse("Tell me about Digital Scotland Yard");
  assert.match(scotlandReply, /60 FPS/);
  assert.match(scotlandReply, /Suspect Possibility Cloud/);

  const expReply = generateLocalAgentResponse("What did he do at Jio Platforms and Leo Technosoft?");
  assert.match(expReply, /Jio Platforms Limited/);
  assert.match(expReply, /1,000\+ enterprise servers/);
  assert.match(expReply, /73ms/);

  const privacyReply = generateLocalAgentResponse("What is Nikunj's phone number and student ID?");
  assert.match(privacyReply, /omitted from this public web terminal/);
  assert.doesNotMatch(privacyReply, /814 8234/);
});

test("Local Agent Fallback answers queries on Memory Setup, Cross-Platform Photo Suite, and Accounting Document Assistant", () => {
  const memoryReply = generateLocalAgentResponse("Tell me about Memory Setup");
  assert.match(memoryReply, /Offline Museum/);
  assert.match(memoryReply, /ArcFace/);
  assert.match(memoryReply, /2\.5 GB/);
  assert.match(memoryReply, /HTTP 206/);

  const photoSuiteReply = generateLocalAgentResponse("Tell me about the Cross-Platform Photo Suite");
  assert.match(photoSuiteReply, /SwiftUI/);
  assert.match(photoSuiteReply, /AuraFace-v1/);
  assert.match(photoSuiteReply, /llama\.cpp/);
  assert.match(photoSuiteReply, /Ed25519/);

  const accountingReply = generateLocalAgentResponse("How does the accounting document assistant prevent hallucinations?");
  assert.match(accountingReply, /Decimal/);
  assert.match(accountingReply, /DLP Gatekeeper/);
  assert.match(accountingReply, /8-pass/i);
});

test("Project repository links point to Nikunj-Gupta-1 GitHub repos and omit private repos", () => {
  const all = [...FLAGSHIP_PROJECTS, ...ARCHIVE_PROJECTS];
  const withUrl = all.filter((p) => Boolean(p.repoUrl));
  assert.ok(withUrl.length >= 17);
  for (const project of withUrl) {
    assert.match(project.repoUrl, /^https:\/\/github\.com\/Nikunj-Gupta-1\/[A-Za-z0-9_.-]+$/);
  }
  const byId = Object.fromEntries(all.map((p) => [p.id, p]));
  assert.match(byId["local-agent-rs"].repoUrl, /\/Local-Agent-Rs$/);
  assert.equal(byId["cross-platform-offline-photo-suite"].repoUrl, undefined);
  assert.equal(byId["portable-smart-room-iot"].repoUrl, undefined);
  assert.equal(byId["multiverse-rpg-semantic-search"].repoUrl, undefined);
  assert.equal(byId["hiroshima-robotics-vision"].repoUrl, undefined);
  assert.match(byId["mini-soc-ai-lab"].repoUrl, /\/miniSOC$/);
  assert.match(byId["memory-setup-offline-museum"].repoUrl, /\/memory-setup$/);
  assert.match(byId["accounting-document-assistant"].repoUrl, /\/accounting-document-assistant$/);
});

test("Netlify Serverless Function (/api/chat) handles POST requests and returns structured reply", async () => {
  const hadKey = Object.prototype.hasOwnProperty.call(process.env, "OPENROUTER_API_KEY");
  const prevKey = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;

  try {
    const response = await netlifyChatHandler({
      httpMethod: "POST",
      body: JSON.stringify({
        message: "How does local-agent manage context windows?",
        history: []
      })
    });

    assert.equal(response.statusCode, 200);
    const body = JSON.parse(response.body);
    assert.ok(body.reply);
    assert.equal(body.provider, "local-knowledge-engine");
    assert.equal(body.fallbackReason, "missing_api_key");
    assert.match(body.reply, /ScratchpadManager|80%/);
  } finally {
    if (hadKey) {
      process.env.OPENROUTER_API_KEY = prevKey;
    } else {
      delete process.env.OPENROUTER_API_KEY;
    }
  }
});

test("Cloudflare Pages Function (functions/api/chat.js) handles POST requests identically", async () => {
  const fakeRequest = {
    async json() {
      return {
        message: "/archive",
        history: []
      };
    }
  };

  const response = await cloudflareChatHandler({
    request: fakeRequest,
    env: {}
  });

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.provider, "nikunj-agent-cli");
  assert.match(body.reply, /Digital Scotland Yard/);
});

test("Markdown renderer supports fenced code blocks and strips <think> tags", () => {
  const sample = "<think>internal reasoning</think>\n### Output\n```python\nprint('hello')\n```";
  const cleaned = stripReasoningTags(sample);
  assert.equal(cleaned.includes("internal reasoning"), false);

  const html = renderMarkdown(sample);
  assert.equal(html.includes("internal reasoning"), false);
  assert.match(html, /<pre class="arch-pre"><code>print\('hello'\)<\/code><\/pre>/);
});

test("resolveOpenRouterModels resolves defaults, custom fallbacks, deduplication, and free-only mode", () => {
  assert.deepEqual(resolveOpenRouterModels({}), [
    DEFAULT_OPENROUTER_MODEL,
    ...DEFAULT_OPENROUTER_FALLBACK_MODELS
  ]);

  assert.deepEqual(
    resolveOpenRouterModels({
      OPENROUTER_MODEL: "google/gemma-4-31b-it:free",
      OPENROUTER_FALLBACK_MODELS:
        "google/gemma-4-31b-it:free, mistralai/mistral-small-3.2-24b-instruct , meta-llama/llama-3.1-8b-instruct"
    }),
    [
      "google/gemma-4-31b-it:free",
      "mistralai/mistral-small-3.2-24b-instruct",
      "meta-llama/llama-3.1-8b-instruct"
    ]
  );

  assert.deepEqual(
    resolveOpenRouterModels({
      OPENROUTER_MODEL: "openrouter/free",
      OPENROUTER_FALLBACK_MODELS: "none"
    }),
    ["openrouter/free"]
  );
});

test("buildChatMessages keeps system first, clamps history to 6, and drops trailing duplicate user turn", () => {
  const longHistory = [
    { role: "user", content: "q1" },
    { role: "assistant", content: "a1" },
    { role: "user", content: "q2" },
    { role: "assistant", content: "a2" },
    { role: "user", content: "q3" },
    { role: "assistant", content: "a3" },
    { role: "user", content: "current question" }
  ];

  const messages = buildChatMessages("current question", longHistory);
  assert.equal(messages[0].role, "system");
  assert.equal(messages[messages.length - 1].role, "user");
  assert.equal(messages[messages.length - 1].content, "current question");
  assert.equal(messages[messages.length - 2].role, "assistant");
  assert.equal(messages[messages.length - 2].content, "a3");
  // System + 5 remaining prior turns (sliced -6, then duplicate dropped) + 1 current user = 7
  assert.equal(messages.length, 7);

  // Distinct trailing user turn is preserved if different
  const distinct = buildChatMessages("follow-up", [
    { role: "user", content: "earlier" },
    { role: "assistant", content: "reply" }
  ]);
  assert.equal(distinct.length, 4);
  assert.equal(distinct[1].content, "earlier");
  assert.equal(distinct[2].content, "reply");
  assert.equal(distinct[3].content, "follow-up");
});

test("processChatRequest falls back locally with missing_api_key without calling fetch", async () => {
  let fetchCalls = 0;
  const fakeFetch = async () => {
    fetchCalls += 1;
    throw new Error("Should not be called");
  };

  for (const env of [{}, { OPENROUTER_API_KEY: "your_openrouter_api_key_here" }]) {
    const res = await processChatRequest({
      message: "Tell me about TrustGate",
      history: [],
      env,
      fetchImpl: fakeFetch
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.provider, "local-knowledge-engine");
    assert.equal(res.payload.fallbackReason, "missing_api_key");
  }
  assert.equal(fetchCalls, 0);
});

test("processChatRequest sends OpenRouter headers/payload without reasoning param and strips <think> tags", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          model: "google/gemma-4-31b-it:free",
          choices: [
            {
              message: {
                content: "<think>scratchpad</think>Nikunj built TrustGate using Apple MLX QLoRA."
              }
            }
          ]
        };
      }
    };
  };

  const res = await processChatRequest({
    message: "Tell me about TrustGate",
    history: [],
    env: {
      OPENROUTER_API_KEY: "sk-or-v1-test-key",
      OPENROUTER_SITE_URL: "https://example.test",
      OPENROUTER_APP_TITLE: "portfolio-test"
    },
    fetchImpl: fakeFetch
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, OPENROUTER_ENDPOINT);
  assert.equal(calls[0].init.headers.Authorization, "Bearer sk-or-v1-test-key");
  assert.equal(calls[0].init.headers["HTTP-Referer"], "https://example.test");
  assert.equal(calls[0].init.headers["X-Title"], "portfolio-test");
  assert.equal(calls[0].body.model, "openrouter/free");
  assert.equal(calls[0].body.max_tokens, 1024);
  assert.deepEqual(calls[0].body.reasoning, { enabled: false });

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.provider, "openrouter (google/gemma-4-31b-it:free)");
  assert.equal(res.payload.reply, "Nikunj built TrustGate using Apple MLX QLoRA.");
});

test("processChatRequest fails over to fallback model on 404 data-policy, 429, empty content, and TimeoutError", async () => {
  const failureScenarios = [
    async () => ({
      ok: false,
      status: 404,
      async text() {
        return "No endpoints found matching your data policy";
      }
    }),
    async () => ({
      ok: false,
      status: 429,
      async text() {
        return "Rate limit exceeded";
      }
    }),
    async () => ({
      ok: true,
      status: 200,
      async json() {
        return { model: "openrouter/free", choices: [{ message: { content: "   " } }] };
      }
    }),
    async () => {
      const err = new Error("The operation timed out");
      err.name = "TimeoutError";
      throw err;
    }
  ];

  for (const primaryFail of failureScenarios) {
    const seenRequests = [];
    let attempt = 0;
    const fakeFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      seenRequests.push(body);
      attempt += 1;
      if (attempt === 1) {
        return primaryFail();
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            model: "meta-llama/llama-3.1-8b-instruct",
            choices: [{ message: { content: "Fallback reply OK." } }]
          };
        }
      };
    };

    const res = await processChatRequest({
      message: "Summarize Nikunj's projects",
      history: [],
      env: { OPENROUTER_API_KEY: "sk-or-v1-test-key" },
      fetchImpl: fakeFetch
    });

    assert.equal(seenRequests.length, 2);
    assert.equal(seenRequests[0].model, "openrouter/free");
    assert.equal(seenRequests[0].max_tokens, 1024);
    assert.deepEqual(seenRequests[0].reasoning, { enabled: false });
    assert.equal(seenRequests[1].model, "meta-llama/llama-3.1-8b-instruct");
    assert.equal(seenRequests[1].max_tokens, 900);
    assert.equal("reasoning" in seenRequests[1], false);
    assert.equal(res.payload.provider, "openrouter (meta-llama/llama-3.1-8b-instruct)");
    assert.equal(res.payload.reply, "Fallback reply OK.");
  }
});

test("processChatRequest fast-fails on 401 auth_error and 402 insufficient_credits without retrying fallback", async () => {
  for (const [status, expectedReason] of [
    [401, "auth_error"],
    [402, "insufficient_credits"]
  ]) {
    let fetchCalls = 0;
    const fakeFetch = async () => {
      fetchCalls += 1;
      return {
        ok: false,
        status,
        async text() {
          return `HTTP ${status} failure`;
        }
      };
    };

    const res = await processChatRequest({
      message: "Tell me about miniSOC",
      history: [],
      env: { OPENROUTER_API_KEY: "sk-or-v1-test-key" },
      fetchImpl: fakeFetch
    });

    assert.equal(fetchCalls, 1);
    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.provider, "local-knowledge-engine");
    assert.equal(res.payload.fallbackReason, expectedReason);
    assert.match(res.payload.reply, /Wazuh 4\.14/);
  }
});

test("processChatRequest routes Tier 0 slash commands and privacy queries locally with 0 OpenRouter calls", async () => {
  let fetchCalls = 0;
  const fakeFetch = async () => {
    fetchCalls += 1;
    throw new Error("Should not call OpenRouter for Tier 0");
  };

  const slashRes = await processChatRequest({
    message: "/archive",
    history: [],
    env: { OPENROUTER_API_KEY: "sk-or-v1-test-key" },
    fetchImpl: fakeFetch
  });
  assert.equal(slashRes.payload.provider, "nikunj-agent-cli");
  assert.match(slashRes.payload.reply, /Digital Scotland Yard/);

  const phoneRes = await processChatRequest({
    message: "Can you give me Nikunj's phone number?",
    history: [],
    env: { OPENROUTER_API_KEY: "sk-or-v1-test-key" },
    fetchImpl: fakeFetch
  });
  assert.equal(phoneRes.payload.provider, "nikunj-agent-cli");
  assert.match(phoneRes.payload.reply, /omitted from this public web terminal/);
  assert.equal(fetchCalls, 0);
});

test("classifyOpenRouterError handles DOMException TimeoutError with numeric code 23 and other errors", () => {
  assert.equal(
    classifyOpenRouterError({
      name: "TimeoutError",
      code: 23,
      message: "The operation was aborted due to timeout"
    }),
    "timeout"
  );
  assert.equal(classifyOpenRouterError({ code: "empty_response" }), "empty_response");
  assert.equal(classifyOpenRouterError({ status: 401 }), "auth_error");
  assert.equal(
    classifyOpenRouterError({ status: 404, message: "No endpoints matching your data policy" }),
    "data_policy_blocked"
  );
});

test("processChatRequest reports fallbackReason 'timeout' when all attempts throw DOMException TimeoutError (code 23)", async () => {
  let fetchCalls = 0;
  const fakeFetch = async () => {
    fetchCalls += 1;
    throw Object.assign(new Error("The operation was aborted due to timeout"), {
      name: "TimeoutError",
      code: 23
    });
  };

  const res = await processChatRequest({
    message: "Tell me about TrustGate",
    history: [],
    env: { OPENROUTER_API_KEY: "sk-or-v1-test-key" },
    fetchImpl: fakeFetch
  });

  assert.equal(fetchCalls, 3);
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.provider, "local-knowledge-engine");
  assert.equal(res.payload.fallbackReason, "timeout");
});

test("processChatRequest retries the same free model without reasoning if HTTP 400 rejects the reasoning parameter", async () => {
  const seenRequests = [];
  let attempt = 0;
  const fakeFetch = async (_url, init) => {
    seenRequests.push(JSON.parse(init.body));
    attempt += 1;
    if (attempt === 1) {
      return {
        ok: false,
        status: 400,
        async text() {
          return "Unsupported parameter: reasoning";
        }
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          model: "google/gemma-4-26b-a4b-it:free",
          choices: [{ message: { content: "Free retry succeeded." } }]
        };
      }
    };
  };

  const res = await processChatRequest({
    message: "Tell me about TrustGate",
    history: [],
    env: { OPENROUTER_API_KEY: "sk-or-v1-test-key" },
    fetchImpl: fakeFetch
  });

  assert.equal(seenRequests.length, 2);
  assert.equal(seenRequests[0].model, "openrouter/free");
  assert.deepEqual(seenRequests[0].reasoning, { enabled: false });
  assert.equal(seenRequests[1].model, "openrouter/free");
  assert.equal("reasoning" in seenRequests[1], false);
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.provider, "openrouter (google/gemma-4-26b-a4b-it:free)");
  assert.equal(res.payload.reply, "Free retry succeeded.");
});
