/**
 * Replicate LLM runtime (server only).
 *
 * Every text, script and prompt generation call in the platform — Engine 1.0
 * and the Visual Engine alike — runs through this module. It talks to the
 * Replicate HTTP API directly with `Authorization: Bearer ${LYRIC_ENGINE_API_KEY}`
 * and returns OpenAI- or Gemini-shaped responses so existing callers need no
 * changes. Hybrid Demucs / CWALO calls use REPLICATE_API_TOKEN instead.
 *
 * Video/motion token guards are untouched: this module is text-only.
 */

import { replicateBaseUrl } from "@/lib/ai-provider.server";
import { customerErrorMessage } from "@/lib/customer-error.server";
import { resilientFetch } from "@/lib/resilient-fetch.server";

/** Primary Replicate text model. A non-empty REPLICATE_GEMINI_MODEL replaces it. */
export const REPLICATE_GEMINI_PRIMARY = "google/gemini-3.5-flash";

/** Single fallback when the primary text model throws or times out. */
export const REPLICATE_GEMINI_FALLBACK_MODEL = "google/gemini-4-carbon";

export function geminiTextPrimaryModel(): string {
  const override = typeof process !== "undefined" ? process.env.REPLICATE_GEMINI_MODEL?.trim() : "";
  return override || REPLICATE_GEMINI_PRIMARY;
}

/** Fast Gemini text model for remaining chat completions. */
export const REPLICATE_LLM_MODEL =
  process.env["REPLICATE_LLM_MODEL"]?.trim() || REPLICATE_GEMINI_PRIMARY;

/** Official Google text model on Replicate, used by Co-Producer lyrics. */
export const REPLICATE_GEMINI_MODEL =
  process.env["REPLICATE_GEMINI_MODEL"]?.trim() || REPLICATE_GEMINI_PRIMARY;

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

function env(name: string): string | undefined {
  if (typeof process === "undefined" || !process.env) return undefined;
  const direct = process.env[name];
  if (direct?.trim()) return direct.trim();
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(process.env)) {
    if (key.toLowerCase() === wanted && value?.trim()) return value.trim();
  }
  return undefined;
}

const HYBRID_REPLICATE_ENV_NAMES = ["REPLICATE_API_TOKEN", "REPLICATE_API_KEY"] as const;

/**
 * Isolated LLM / Co-Producer auth.
 * Reads only `process.env.LYRIC_ENGINE_API_KEY` (alias: `ENGINE_API_KEY`).
 * Never falls back to hybrid Demucs/CWALO `REPLICATE_API_TOKEN`.
 */
export function lyricEngineAuthToken(label = "The AI writer"): string {
  // Explicit process.env reads — do not use readEnv() hybrid aliases.
  const token =
    (typeof process !== "undefined" && process.env.LYRIC_ENGINE_API_KEY?.trim()) ||
    (typeof process !== "undefined" && process.env.ENGINE_API_KEY?.trim()) ||
    env("LYRIC_ENGINE_API_KEY") ||
    env("ENGINE_API_KEY") ||
    undefined;

  if (!token) {
    console.log("[Replicate LLM] Using LYRIC_ENGINE_API_KEY:", false);
    throw new Error(`${label} is not configured. Add LYRIC_ENGINE_API_KEY to .env.local.`);
  }

  const hybrid =
    (typeof process !== "undefined" && process.env.REPLICATE_API_TOKEN?.trim()) ||
    (typeof process !== "undefined" && process.env.REPLICATE_API_KEY?.trim()) ||
    undefined;
  if (hybrid && token === hybrid) {
    console.error(
      "[Replicate LLM] Refusing hybrid REPLICATE_API_TOKEN for LLM/Co-Producer — set a distinct LYRIC_ENGINE_API_KEY.",
    );
    throw new Error(
      `${label} misconfigured: LYRIC_ENGINE_API_KEY must not be the hybrid REPLICATE_API_TOKEN.`,
    );
  }

  for (const name of HYBRID_REPLICATE_ENV_NAMES) {
    // Guard against accidental future fallthrough in this module.
    if (token === env(name)) {
      throw new Error(
        `${label} misconfigured: refuse authenticating Gemini with ${name}.`,
      );
    }
  }

  console.log("[Replicate LLM] Using LYRIC_ENGINE_API_KEY:", true, `prefix=${token.slice(0, 3)}…`);
  return token;
}

/** @deprecated Prefer lyricEngineAuthToken — same isolated lyric/Gemini key. */
export function replicateLlmToken(label = "The AI writer"): string {
  return lyricEngineAuthToken(label);
}

/** Step 1 lyrics / Gemini Flash — isolated from REPLICATE_API_TOKEN (hybrid1). */
export function lyricReplicateToken(): string {
  try {
    return lyricEngineAuthToken("The Co-Producer");
  } catch (error) {
    if (error instanceof Error && /misconfigured/i.test(error.message)) throw error;
    throw new Error(
      "The Co-Producer is not configured. Add LYRIC_ENGINE_API_KEY to .env.local.",
    );
  }
}

/** Bearer headers for every Gemini / chat prediction — lyric engine key only. */
function headers(label?: string, token = lyricEngineAuthToken(label)): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
}

/** Splits a chat transcript into a system instruction plus a user prompt. */
function toReplicateInput(messages: ChatMessage[]) {
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const prompt = messages
    .filter((m) => m.role !== "system")
    .map((m) => (m.role === "assistant" ? `Assistant: ${m.content}` : m.content))
    .join("\n\n");
  return { system, prompt };
}

/** Joins a Replicate output stream, array, or object into plain text. */
export function joinReplicateOutput(output: unknown): string {
  if (typeof output === "string") return output;
  if (Array.isArray(output)) return output.map((chunk) => joinReplicateOutput(chunk)).join("");
  if (output && typeof output === "object") {
    const row = output as Record<string, unknown>;
    if (typeof row.text === "string") return row.text;
    return "";
  }
  return output == null ? "" : String(output);
}

export const REPLICATE_GEMINI_FLASH = REPLICATE_GEMINI_MODEL;

export class UpstreamTextError extends Error {
  readonly status: unknown;
  readonly detail: unknown;
  readonly upstreamMessage: unknown;

  constructor(message: string, status: unknown, detail: unknown, upstreamMessage: unknown) {
    super(message);
    this.name = "UpstreamTextError";
    this.status = status;
    this.detail = detail;
    this.upstreamMessage = upstreamMessage;
  }
}

export function logUpstreamTextFailure(tag: string, error: unknown): void {
  const status = error instanceof UpstreamTextError ? error.status : undefined;
  const detail = error instanceof UpstreamTextError ? error.detail : undefined;
  const message =
    error instanceof UpstreamTextError
      ? error.upstreamMessage
      : error instanceof Error
        ? error.message
        : undefined;
  console.error(tag, status, detail, message, error);
}

type PredictionBody = {
  id?: string;
  status?: string;
  output?: unknown;
  error?: unknown;
  detail?: unknown;
  message?: unknown;
};

function upstreamFromBody(body: string): { detail: unknown; message: unknown } {
  try {
    const parsed = JSON.parse(body) as PredictionBody;
    let message: unknown = parsed.message;
    let detail: unknown = parsed.detail;
    if (typeof parsed.error === "string") message = message ?? parsed.error;
    if (parsed.error && typeof parsed.error === "object") {
      const row = parsed.error as { message?: unknown; detail?: unknown };
      if (typeof row.message === "string") message = message ?? row.message;
      detail = detail ?? row.detail;
    }
    return { detail, message };
  } catch {
    return { detail: undefined, message: body.slice(0, 400) };
  }
}

/** Gemini text input. Claude-only fields are never copied. */
export function geminiTextInput(options: {
  prompt: string;
  systemInstruction?: string;
  maxOutputTokens?: number;
  temperature?: number;
  json?: boolean;
  thinkingLevel?: "low";
}): Record<string, unknown> {
  const prompt = options.json
    ? `${options.prompt}\n\nRespond with valid JSON only. No prose, no markdown fences.`
    : options.prompt;
  const input: Record<string, unknown> = { prompt };
  if (options.systemInstruction) input.system_instruction = options.systemInstruction;
  if (typeof options.temperature === "number") input.temperature = options.temperature;
  if (typeof options.maxOutputTokens === "number") input.max_output_tokens = options.maxOutputTokens;
  if (options.thinkingLevel) input.thinking_level = options.thinkingLevel;
  return input;
}

export function normalizeGeminiTextOutput(output: unknown): string {
  return Array.isArray(output) ? output.join("") : String(output ?? "");
}

type GeminiTextCall = {
  label: string;
  prompt: string;
  systemInstruction?: string;
  maxOutputTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  createTimeoutMs?: number;
  pollIntervalMs?: number;
  json?: boolean;
  creditMessage?: string;
  authToken?: string;
};

async function runGeminiTextOnce(
  model: string,
  input: Record<string, unknown>,
  options: GeminiTextCall,
  auth: string,
): Promise<string> {
  const label = options.label;
  const base = replicateBaseUrl();
  let create: Response;
  try {
    create = await resilientFetch(
      `${base}/models/${model}/predictions`,
      {
        method: "POST",
        headers: headers(label, auth),
        body: JSON.stringify({ input }),
      },
      {
        label,
        retries: 2,
        timeoutMs: options.createTimeoutMs ?? 120_000,
        baseDelayMs: 1500,
        respectRetryAfter: true,
      },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : `${label} timed out. Try again.`;
    throw new UpstreamTextError(message, "timeout", undefined, message);
  }

  if (!create.ok) {
    const body = await create.text().catch(() => "");
    const fields = upstreamFromBody(body);
    if (create.status === 402) {
      const message =
        options.creditMessage ??
        `${label}: lyric-engine account (LYRIC_ENGINE_API_KEY) needs credit.`;
      throw new UpstreamTextError(message, create.status, fields.detail, fields.message ?? message);
    }
    const message = `${label} failed [${create.status}]: ${body.slice(0, 400)}`;
    throw new UpstreamTextError(message, create.status, fields.detail, fields.message ?? message);
  }

  let prediction = (await create.json()) as PredictionBody;
  const deadline = Date.now() + (options.timeoutMs ?? 300_000);
  while (
    prediction.id &&
    prediction.status &&
    !["succeeded", "failed", "canceled"].includes(prediction.status)
  ) {
    if (Date.now() > deadline) {
      const message = `${label} timed out. Try again.`;
      throw new UpstreamTextError(message, "timeout", prediction.detail, message);
    }
    await new Promise((resolve) => setTimeout(resolve, options.pollIntervalMs ?? 1500));
    const poll = await resilientFetch(
      `${base}/predictions/${prediction.id}`,
      { method: "GET", headers: headers(label, auth) },
      { label, retries: 2, timeoutMs: 30_000, baseDelayMs: 1000 },
    );
    if (!poll.ok) continue;
    prediction = (await poll.json()) as PredictionBody;
  }

  if (prediction.status !== "succeeded") {
    const reason =
      typeof prediction.error === "string"
        ? prediction.error
        : prediction.status ?? "unknown error";
    const message = `${label} failed: ${reason}`;
    throw new UpstreamTextError(message, prediction.status, prediction.detail, prediction.message ?? reason);
  }

  return normalizeGeminiTextOutput(prediction.output).trim();
}

/**
 * One primary Gemini text prediction, then a single fallback.
 * The fallback uses the same input plus thinking_level "low".
 */
export async function replicateGeminiText(options: GeminiTextCall): Promise<string> {
  const auth = options.authToken?.trim() || lyricEngineAuthToken(options.label);
  const input = geminiTextInput(options);
  const tag = `[${options.label}]`;
  try {
    return await runGeminiTextOnce(geminiTextPrimaryModel(), input, options, auth);
  } catch (error) {
    logUpstreamTextFailure(tag, error);
    try {
      return await runGeminiTextOnce(
        REPLICATE_GEMINI_FALLBACK_MODEL,
        geminiTextInput({ ...options, thinkingLevel: "low" }),
        options,
        auth,
      );
    } catch (fallbackError) {
      logUpstreamTextFailure(tag, fallbackError);
      throw fallbackError;
    }
  }
}

/**
 * Runs one completion and returns the raw text.
 * Creates the prediction, then polls until it settles.
 */
export async function replicateChat(
  messages: ChatMessage[],
  options: {
    label?: string;
    model?: string;
    maxTokens?: number;
    temperature?: number;
    timeoutMs?: number;
    json?: boolean;
  } = {},
): Promise<string> {
  const label = options.label ?? "AI writer";
  const { system, prompt } = toReplicateInput(messages);
  return replicateGeminiText({
    label,
    prompt,
    systemInstruction: system || undefined,
    ...(typeof options.maxTokens === "number" ? { maxOutputTokens: options.maxTokens } : {}),
    temperature: options.temperature ?? 0.7,
    timeoutMs: options.timeoutMs,
    createTimeoutMs: 120_000,
    json: options.json,
    creditMessage: `${label}: lyric-engine account (LYRIC_ENGINE_API_KEY) needs credit.`,
  });
}

/**
 * Co-Producer lyrics on the primary Gemini text model.
 * Authorization uses LYRIC_ENGINE_API_KEY only (not REPLICATE_API_TOKEN).
 */
export async function replicateGeminiFlashLyrics(input: {
  prompt: string;
  systemInstruction: string;
  timeoutMs?: number;
}): Promise<string> {
  const label = "Co-Producer";
  return replicateGeminiText({
    label,
    prompt: input.prompt,
    systemInstruction: input.systemInstruction,
    maxOutputTokens: 2048,
    temperature: 0.7,
    timeoutMs: input.timeoutMs ?? 30_000,
    createTimeoutMs: 30_000,
    authToken: lyricReplicateToken(),
    creditMessage: `${label} lyric-engine account has insufficient credit (LYRIC_ENGINE_API_KEY). Top up that account — not the hybrid Demucs token.`,
  });
}

/** Runs a completion and returns an OpenAI chat-completions shaped Response. */
export async function replicateChatCompletionResponse(
  messages: ChatMessage[],
  options: Parameters<typeof replicateChat>[1] = {},
): Promise<Response> {
  try {
    const text = await replicateChat(messages, options);
    return new Response(
      JSON.stringify({
        id: `text-${Date.now()}`,
        model: geminiTextPrimaryModel(),
        choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    const raw = error instanceof Error ? error.message : "AI request failed";
    return new Response(
      JSON.stringify({ error: { message: customerErrorMessage(raw) } }),
      { status: 502, headers: { "Content-Type": "application/json" } },
    );
  }
}
