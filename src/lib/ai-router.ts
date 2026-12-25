import {
  ExtractionResponseSchema,
  REQUIRED_EXTRACTION_FIELDS,
  extractBilingualRequirementsFallback,
  sanitizeTextForCloudAi,
  type ExtractedCitation,
  type OcrPageChunk,
} from "./extraction";

export type AiUsageMode = "free_relay" | "smart_hybrid" | "best_result_everywhere";

export interface AiEngineRecord {
  id: number;
  engineKey: string;
  displayName: string;
  category: "llm" | "ocr";
  costTier: "free" | "paid";
  isEnabled: boolean;
  priorityOrder: number;
  usageMode?: AiUsageMode;
  secretConfigured?: boolean;
  status: "ready" | "cooldown" | "disabled";
  note: string;
}

export const DEFAULT_AI_ENGINES: AiEngineRecord[] = [
  {
    id: 1,
    engineKey: "gemini_free",
    displayName: "Google Gemini (Free Tier)",
    category: "llm",
    costTier: "free",
    isEnabled: true,
    priorityOrder: 1,
    status: "ready",
    note: "Free Relay #1 — Primary long-context tender PDF reader & scanned PDF multimodal OCR.",
  },
  {
    id: 2,
    engineKey: "groq_free",
    displayName: "Groq (Free Tier)",
    category: "llm",
    costTier: "free",
    isEnabled: true,
    priorityOrder: 2,
    status: "ready",
    note: "Free Relay #2 — Fast automatic failover when Gemini free limits hit.",
  },
  {
    id: 3,
    engineKey: "openrouter_free",
    displayName: "OpenRouter (:free Models)",
    category: "llm",
    costTier: "free",
    isEnabled: true,
    priorityOrder: 3,
    status: "ready",
    note: "Free Relay #3 — Backup across open-weight :free models.",
  },
  {
    id: 4,
    engineKey: "ollama_local",
    displayName: "Local Ollama (On-Mac Private)",
    category: "llm",
    costTier: "free",
    isEnabled: false,
    priorityOrder: 4,
    status: "disabled",
    note: "Optional ₹0 local fallback when Ollama app is running on this Mac.",
  },
  {
    id: 5,
    engineKey: "anthropic_paid",
    displayName: "Anthropic Claude (Paid Best-Result)",
    category: "llm",
    costTier: "paid",
    isEnabled: false,
    priorityOrder: 10,
    status: "disabled",
    note: "Switched OFF in $0 free mode. Activate anytime for dense ATC & legal drafts.",
  },
  {
    id: 6,
    engineKey: "openai_paid",
    displayName: "OpenAI GPT (Paid Best-Result)",
    category: "llm",
    costTier: "paid",
    isEnabled: false,
    priorityOrder: 11,
    status: "disabled",
    note: "Switched OFF in $0 free mode.",
  },
  {
    id: 7,
    engineKey: "pymupdf_local",
    displayName: "Direct Digital PDF Reader (pypdf)",
    category: "ocr",
    costTier: "free",
    isEnabled: true,
    priorityOrder: 1,
    status: "ready",
    note: "Free OCR #1 — Extracts selectable Hindi & English PDF text locally.",
  },
  {
    id: 8,
    engineKey: "docling_paddleocr",
    displayName: "Docling + PaddleOCR (Hindi + English)",
    category: "ocr",
    costTier: "free",
    isEnabled: true,
    priorityOrder: 2,
    status: "ready",
    note: "Free OCR #2 — Optional open-source table & scan OCR binary.",
  },
  {
    id: 9,
    engineKey: "surya_ocr",
    displayName: "Surya OCR (Devanagari Fallback)",
    category: "ocr",
    costTier: "free",
    isEnabled: true,
    priorityOrder: 3,
    status: "ready",
    note: "Free OCR #3 — Optional Devanagari scan fallback.",
  },
  {
    id: 10,
    engineKey: "azure_doc_intel",
    displayName: "Azure Document Intelligence (Paid)",
    category: "ocr",
    costTier: "paid",
    isEnabled: false,
    priorityOrder: 10,
    status: "disabled",
    note: "Switched OFF in $0 free mode.",
  },
];

export interface AiEngineConfigRow {
  engine_key: string;
  display_name: string;
  engine_category: "llm" | "ocr";
  cost_tier: "free" | "paid";
  is_enabled: boolean;
  priority_order: number;
  usage_mode: AiUsageMode;
  secret_env_var_name: string | null;
}

export interface AiAttemptTrace {
  engine_key: string;
  engine_category: "llm" | "ocr";
  cost_tier: "free" | "paid";
  outcome: "succeeded" | "rate_limited" | "quota_exhausted" | "invalid_json" | "failed";
  failover_to_engine: string | null;
  latency_ms: number;
  estimated_cost_inr: number;
  detail: string;
}

export interface AiFailoverExecutionResult {
  ocrToolUsed: string;
  llmProviderUsed: string;
  extractions: ExtractedCitation[];
  attempts: AiAttemptTrace[];
}

export type ProviderInvoker = (prompt: string) => Promise<unknown>;

/**
 * Select active LLM or OCR engines in deterministic failover priority order.
 * In `$0 Free Relay` mode, paid engines stay skipped even if left enabled.
 */
export function selectActiveEnginesForMode(
  configs: AiEngineConfigRow[],
  category: "llm" | "ocr",
  usageMode: AiUsageMode
): AiEngineConfigRow[] {
  return configs
    .filter((cfg) => {
      if (cfg.engine_category !== category) return false;
      if (!cfg.is_enabled) return false;
      if (usageMode === "free_relay" && cfg.cost_tier === "paid") return false;
      return true;
    })
    .sort((a, b) => a.priority_order - b.priority_order);
}

function classifyErrorOutcome(
  err: unknown
): "rate_limited" | "quota_exhausted" | "invalid_json" | "failed" {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  if (msg.includes("429") || msg.includes("rate_limited") || msg.includes("rate limit")) {
    return "rate_limited";
  }
  if (msg.includes("quota") || msg.includes("resource_exhausted") || msg.includes("credit")) {
    return "quota_exhausted";
  }
  if (msg.includes("json") || msg.includes("rule #3") || msg.includes("zod")) {
    return "invalid_json";
  }
  return "failed";
}

function stripMarkdownJsonFence(raw: string): unknown {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(trimmed);
}

function buildStrictJsonPrompt(sourceFileName: string, pages: OcrPageChunk[]): string {
  const safeBody = pages
    .map(
      (p) =>
        `--- PAGE ${p.page_number} (${p.language_hint}) ---\n${sanitizeTextForCloudAi(p.text).slice(0, 6000)}`
    )
    .join("\n\n");

  const targets = REQUIRED_EXTRACTION_FIELDS.map((f) => `- ${f.key}: ${f.label}`).join("\n");

  return [
    "You are BidCommand's strict Indian government tender requirement extractor for YURAPC.",
    "Extract ONLY verbatim facts from the English or Hindi pages below. Never invent numbers or certificates.",
    'Return strict JSON: {"extractions":[{"field_key":"...","field_label":"...","extracted_value_text":"...","extracted_payload":{},"source_file_name":"' +
      sourceFileName +
      '","page_number":1,"source_snippet":"<exact quote>","confidence_score":90}]}.',
    "Targets:\n" + targets,
    "Document Pages:\n" + safeBody,
  ].join("\n\n");
}

function redactSecretDetail(raw: string): string {
  return raw
    .replace(/([?&](?:key|api_key)=)[^&\s'"]+/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]")
    .replace(/\b(?:AIza|gsk_|sk-or-|AQ\.)[A-Za-z0-9._-]{10,}/g, "[REDACTED]");
}

async function callDefaultProvider(engineKey: string, prompt: string): Promise<unknown> {
  if (engineKey === "gemini_free" || engineKey === "gemini_paid") {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) throw new Error("GEMINI_API_KEY missing in environment.");
    const model =
      engineKey === "gemini_free" ? "gemini-3-flash-preview" : "gemini-3.1-pro-preview";
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: {
          "x-goog-api-key": key,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
        }),
      }
    );
    if (res.status === 429) throw new Error("RATE_LIMITED: Gemini returned HTTP 429.");
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    return stripMarkdownJsonFence(text);
  }

  if (engineKey === "groq_free") {
    const key = process.env.GROQ_API_KEY?.trim();
    if (!key) throw new Error("GROQ_API_KEY missing in environment.");
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "openai/gpt-oss-120b",
        temperature: 0.1,
        messages: [{ role: "user", content: prompt }],
        response_format: { type: "json_object" },
      }),
    });
    if (res.status === 429) throw new Error("RATE_LIMITED: Groq returned HTTP 429.");
    if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return stripMarkdownJsonFence(data.choices?.[0]?.message?.content ?? "");
  }

  if (engineKey === "openrouter_free") {
    const key = process.env.OPENROUTER_API_KEY?.trim();
    if (!key) throw new Error("OPENROUTER_API_KEY missing in environment.");
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://yurapc.com",
        "X-Title": "BidCommand",
      },
      body: JSON.stringify({
        model: "openrouter/free",
        temperature: 0.1,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (res.status === 429) throw new Error("RATE_LIMITED: OpenRouter returned HTTP 429.");
    if (!res.ok) throw new Error(`OpenRouter HTTP ${res.status}`);
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return stripMarkdownJsonFence(data.choices?.[0]?.message?.content ?? "");
  }

  if (engineKey === "ollama_local") {
    const baseUrl = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").trim();
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "qwen2.5:7b-instruct",
        prompt,
        format: "json",
        stream: false,
      }),
    });
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
    const data = (await res.json()) as { response?: string };
    return stripMarkdownJsonFence(data.response ?? "");
  }

  if (engineKey === "anthropic_paid") {
    const key = process.env.ANTHROPIC_API_KEY?.trim();
    if (!key) throw new Error("ANTHROPIC_API_KEY missing in environment.");
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-20250514",
        max_tokens: 4096,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (res.status === 429) throw new Error("RATE_LIMITED: Anthropic returned HTTP 429.");
    if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
    const data = (await res.json()) as { content?: Array<{ text?: string }> };
    return stripMarkdownJsonFence(data.content?.[0]?.text ?? "");
  }

  if (engineKey === "openai_paid") {
    const key = process.env.OPENAI_API_KEY?.trim();
    if (!key) throw new Error("OPENAI_API_KEY missing in environment.");
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4.1-mini",
        temperature: 0.1,
        messages: [{ role: "user", content: prompt }],
        response_format: { type: "json_object" },
      }),
    });
    if (res.status === 429) throw new Error("RATE_LIMITED: OpenAI returned HTTP 429.");
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return stripMarkdownJsonFence(data.choices?.[0]?.message?.content ?? "");
  }

  throw new Error(`Unsupported LLM engine key: ${engineKey}`);
}

/**
 * Execute swappable AI extraction with automatic failover across ordered engines,
 * validating every output row with Rule #3 Zod guardrails.
 */
export async function runAiExtractionWithFailover(params: {
  sourceFileName: string;
  pages: OcrPageChunk[];
  ocrToolUsed: string;
  configs: AiEngineConfigRow[];
  usageMode?: AiUsageMode;
  customInvokers?: Partial<Record<string, ProviderInvoker>>;
}): Promise<AiFailoverExecutionResult> {
  const {
    sourceFileName,
    pages,
    ocrToolUsed,
    configs,
    usageMode = "free_relay",
    customInvokers,
  } = params;

  const activeChain = selectActiveEnginesForMode(configs, "llm", usageMode);
  const prompt = buildStrictJsonPrompt(sourceFileName, pages);
  const attempts: AiAttemptTrace[] = [];

  for (let i = 0; i < activeChain.length; i += 1) {
    const engine = activeChain[i];
    const nextEngine =
      i + 1 < activeChain.length ? activeChain[i + 1].engine_key : "bilingual_rule_parser";
    const started = Date.now();

    try {
      const invoker = customInvokers?.[engine.engine_key];
      const rawJson = invoker
        ? await invoker(prompt)
        : await callDefaultProvider(engine.engine_key, prompt);

      // Inject source_file_name fallback if provider omitted file name while supplying page+snippet
      const candidate =
        rawJson && typeof rawJson === "object" && Array.isArray((rawJson as { extractions?: unknown[] }).extractions)
          ? {
              extractions: (rawJson as { extractions: Array<Record<string, unknown>> }).extractions.map(
                (item) => {
                  const rawConf = item.confidence_score;
                  const normalizedConf =
                    typeof rawConf === "number" && rawConf > 0 && rawConf <= 1
                      ? Math.round(rawConf * 10000) / 100
                      : rawConf;
                  return {
                    ...item,
                    confidence_score: normalizedConf,
                    source_file_name: item.source_file_name || sourceFileName,
                  };
                }
              ),
            }
          : rawJson;

      const parsed = ExtractionResponseSchema.safeParse(candidate);
      if (!parsed.success) {
        throw new Error(`Rule #3 / JSON validation failed: ${parsed.error.issues[0]?.message ?? "invalid"}`);
      }

      const latencyMs = Math.max(1, Date.now() - started);
      attempts.push({
        engine_key: engine.engine_key,
        engine_category: "llm",
        cost_tier: engine.cost_tier,
        outcome: "succeeded",
        failover_to_engine: null,
        latency_ms: latencyMs,
        estimated_cost_inr: engine.cost_tier === "free" ? 0 : 1.5,
        detail: `Extracted ${parsed.data.extractions.length} Rule #3 cited clause(s).`,
      });

      return {
        ocrToolUsed,
        llmProviderUsed: engine.engine_key,
        extractions: parsed.data.extractions,
        attempts,
      };
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - started);
      attempts.push({
        engine_key: engine.engine_key,
        engine_category: "llm",
        cost_tier: engine.cost_tier,
        outcome: classifyErrorOutcome(err),
        failover_to_engine: nextEngine,
        latency_ms: latencyMs,
        estimated_cost_inr: 0,
        detail: redactSecretDetail(
          err instanceof Error ? err.message : "Unknown provider error"
        ),
      });
    }
  }

  // Zero-cost bilingual deterministic fallback guarantees operation even with no API keys
  const started = Date.now();
  const fallbackCitations = extractBilingualRequirementsFallback(sourceFileName, pages);
  attempts.push({
    engine_key: "bilingual_rule_parser",
    engine_category: "llm",
    cost_tier: "free",
    outcome: "succeeded",
    failover_to_engine: null,
    latency_ms: Math.max(1, Date.now() - started),
    estimated_cost_inr: 0,
    detail: `Extracted ${fallbackCitations.length} English/Hindi citation(s) locally at ₹0 cost.`,
  });

  return {
    ocrToolUsed,
    llmProviderUsed: "bilingual_rule_parser",
    extractions: fallbackCitations,
    attempts,
  };
}
