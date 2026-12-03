/**
 * Navin 3D chatbot API — Cloudflare Worker.
 *
 *   POST /api/session  { turnstileToken }                 → { sessionToken, expiresAt }
 *   POST /api/chat     { sessionToken, messages, enquiry, imageAttached } → ChatResponse
 *   POST /api/enquiry  { sessionToken, enquiry, enquiryId, summaryToken, confirmed, image? } → EnquiryResponse
 *   GET  /health
 */
import {
  LIMITS,
  type ApiErrorBody,
  type ChatRequest,
  type ChatResponse,
  type ChatTurn,
  type Enquiry,
  type EnquiryRequest,
  type EnquiryResponse,
  type SessionResponse,
} from "../../src/chatbot/contract.ts";
import { ConfigError, readConfig, type Config, type Env } from "./config.ts";
import { AiBusyError, AiFailedError, buildContents, diagnoseGemini, geminiModel, parseModelOutput, systemInstruction, type ChatModel, type ModelOutput } from "./services/ai.ts";
import { fallbackReply } from "./services/fallback.ts";
import { EmailDuplicateError, EmailFailedError, enquirySubject, renderEnquiryEmail, resendMailer, type Mailer } from "./services/email.ts";
import { createSummary, verifySummary } from "./services/enquiry.ts";
import { productFacts, productSlugs } from "./services/knowledge.ts";
import { corsHeaders, signToken, turnstileVerifier, verifyToken, withinLimit, type TurnstileVerifier } from "./services/security.ts";
import { callMeBotNotifier, productRequestAlert, WhatsAppFailedError, type WhatsAppNotifier } from "./services/whatsapp.ts";
import { decodeBase64, detectImageType, sanitiseEnquiry, validateEnquiry } from "./services/validation.ts";

const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

/** Swappable dependencies (real ones by default; fakes in tests). */
export interface Deps {
  model?: (cfg: Config) => ChatModel;
  mailer?: (cfg: Config) => Mailer;
  turnstile?: (cfg: Config) => TurnstileVerifier;
  /** WhatsApp alert to the owner; undefined result = not configured. */
  whatsapp?: (cfg: Config) => WhatsAppNotifier | undefined;
  now?: () => Date;
}

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Structured log line without customer details. */
const log = (event: string, data: Record<string, unknown> = {}) => console.log(JSON.stringify({ event, ...data }));

async function readJson<T>(req: Request, maxBytes: number): Promise<T> {
  const declared = Number(req.headers.get("Content-Length") ?? "0");
  if (declared > maxBytes) throw new HttpError(413, "too_large", "Request is too large.");
  if (!(req.headers.get("Content-Type") ?? "").includes("application/json")) throw new HttpError(415, "bad_request", "Expected JSON.");
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "too_large", "Request is too large.");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, "bad_request", "Invalid JSON.");
  }
}

function cleanHistory(messages: unknown): ChatTurn[] {
  if (!Array.isArray(messages) || messages.length === 0) throw new HttpError(400, "bad_request", "No message.");
  const turns = messages.slice(-LIMITS.historyTurns).map((m): ChatTurn => {
    const role = (m as ChatTurn)?.role === "assistant" ? "assistant" : "user";
    const raw = typeof (m as ChatTurn)?.text === "string" ? (m as ChatTurn).text : "";
    // Customer messages are capped tightly; earlier assistant replies a bit more loosely.
    const text = raw.replace(/\r\n?/g, "\n").trim().slice(0, role === "user" ? LIMITS.messageChars : 3000);
    return { role, text };
  });
  const last = turns[turns.length - 1];
  if (last.role !== "user" || !last.text) throw new HttpError(400, "bad_request", "The last message must be the customer's.");
  return turns.filter((t) => t.text);
}

/** Keeps earlier answers the model forgot to copy back (it should never blank a field). */
function mergeEnquiry(prev: Enquiry, next: Enquiry): Enquiry {
  const merged = { ...next };
  for (const key of Object.keys(prev) as Array<keyof Enquiry>) {
    if (typeof prev[key] === "string" && prev[key] && !next[key]) (merged as Record<string, unknown>)[key] = prev[key];
  }
  if (!merged.enquiryType && prev.enquiryType) merged.enquiryType = prev.enquiryType;
  if (prev.mobileDeclined && !merged.mobile) merged.mobileDeclined = true;
  return merged;
}

export function createWorker(deps: Deps = {}) {
  const now = deps.now ?? (() => new Date());

  async function session(req: Request, env: Env, cfg: Config, ip: string): Promise<SessionResponse> {
    if (!(await withinLimit(env.SESSION_LIMITER, `s:${ip}`))) throw new HttpError(429, "rate_limited", "Too many requests. Please wait a minute.");
    const body = await readJson<{ turnstileToken?: string }>(req, 4096);
    const verify = (deps.turnstile ?? turnstileVerifier)(cfg);
    if (!(await verify(String(body.turnstileToken ?? ""), ip))) throw new HttpError(403, "bot_check_failed", "Security check failed. Please refresh the page and try again.");
    const expiresAt = now().getTime() + SESSION_TTL_MS;
    const sessionToken = await signToken(cfg.signingSecret, "session", { sid: crypto.randomUUID(), exp: expiresAt });
    return { sessionToken, expiresAt };
  }

  async function requireSession(cfg: Config, token: unknown) {
    const ok = await verifyToken(cfg.signingSecret, "session", token, now().getTime());
    if (!ok) throw new HttpError(401, "session_expired", "Your chat session expired. Please try again.");
  }

  async function chat(req: Request, env: Env, cfg: Config, ip: string): Promise<ChatResponse> {
    if (!(await withinLimit(env.CHAT_LIMITER, `c:${ip}`))) throw new HttpError(429, "rate_limited", "You're sending messages very fast. Please wait a moment.");
    const body = await readJson<ChatRequest>(req, 64 * 1024);
    await requireSession(cfg, body.sessionToken);
    const history = cleanHistory(body.messages);
    const prev = sanitiseEnquiry(body.enquiry);
    const imageAttached = body.imageAttached === true;

    // Only format problems (bad email/mobile) are passed in; the model knows which fields remain.
    const formatProblems = (e: Enquiry) => {
      const { problems } = validateEnquiry(e);
      return Object.fromEntries(Object.entries(problems).filter(([k, v]) => (e as unknown as Record<string, unknown>)[k] && !String(v).startsWith("required") && !String(v).startsWith("not asked")));
    };

    const model = (deps.model ?? ((c: Config) => geminiModel({ apiKey: c.geminiApiKey, model: c.geminiModel, baseUrl: c.geminiBaseUrl })))(cfg);
    const system = systemInstruction();
    const ask = async (problems: Record<string, string>, note?: string): Promise<ModelOutput> => {
      const contents = buildContents(history, prev, problems, imageAttached);
      if (note) contents[contents.length - 1].text += `\n\n[WEBSITE NOTE] ${note}`;
      try {
        return parseModelOutput(await model(system, contents));
      } catch (err) {
        if (err instanceof AiFailedError) return parseModelOutput(await model(system, contents)); // one retry
        throw err;
      }
    };

    // Gemini first; if it's unavailable (quota, key, outage) the backup assistant answers instead.
    let out: ModelOutput;
    let usedBackup = false;
    try {
      out = await ask(formatProblems(prev));
    } catch (err) {
      if (!(err instanceof AiBusyError || err instanceof AiFailedError)) throw err;
      log("ai_unavailable_backup_used", { reason: err.message.slice(0, 600) });
      out = fallbackReply(history, prev);
      usedBackup = true;
    }
    let enquiry = mergeEnquiry(prev, sanitiseEnquiry(out.enquiry));
    let summary: ChatResponse["summary"];

    if (out.readyForSummary && usedBackup) {
      const v = validateEnquiry(enquiry);
      if (v.ok) {
        enquiry = v.enquiry;
        summary = await createSummary(cfg.signingSecret, enquiry, now());
      }
    } else if (out.readyForSummary) {
      const v = validateEnquiry(enquiry);
      if (v.ok) {
        enquiry = v.enquiry;
        summary = await createSummary(cfg.signingSecret, enquiry, now());
      } else {
        // The model thought it was done but the server disagrees: ask it to collect what's missing.
        const missing = Object.entries(v.problems).map(([k, p]) => `${k}: ${p}`).join("; ");
        try {
          out = await ask(formatProblems(enquiry), `Not ready for a summary yet. Still missing or invalid → ${missing}. Ask the customer for the next one (one question). Keep everything already collected.`);
        } catch (err) {
          if (!(err instanceof AiBusyError || err instanceof AiFailedError)) throw err;
          out = fallbackReply(history, enquiry);
        }
        enquiry = mergeEnquiry(enquiry, sanitiseEnquiry(out.enquiry));
        const v2 = validateEnquiry(enquiry);
        if (out.readyForSummary && v2.ok) {
          enquiry = v2.enquiry;
          summary = await createSummary(cfg.signingSecret, enquiry, now());
        }
      }
    }
    if (enquiry.baseProductSlug && !productSlugs.has(enquiry.baseProductSlug)) enquiry.baseProductSlug = "";

    // A product that isn't in the list goes to the owner straight away (no Confirm step).
    if (summary && summary.enquiry.enquiryType === "custom_new") {
      summary.autoSend = true;
      out.reply = `Thank you, ${summary.enquiry.customerName.split(" ")[0]}! 🙏 I'm sending your requirement to our team now — they'll check whether we can make it and reply to you on WhatsApp.`;
    }

    return {
      reply: out.reply.trim().slice(0, 3000),
      intent: out.intent,
      productSlugs: [...new Set(out.productSlugs.filter((s) => productSlugs.has(s)))].slice(0, 3),
      enquiry,
      ...(summary ? { summary } : {}),
    };
  }

  async function enquiryRoute(req: Request, env: Env, cfg: Config, ip: string): Promise<EnquiryResponse> {
    if (!(await withinLimit(env.ENQUIRY_LIMITER, `e:${ip}`))) throw new HttpError(429, "rate_limited", "Too many submissions. Please wait a minute.");
    const body = await readJson<EnquiryRequest>(req, 8 * 1024 * 1024);
    if (body.website) throw new HttpError(400, "bad_request", "Invalid submission."); // honeypot
    await requireSession(cfg, body.sessionToken);
    if (body.confirmed !== true) throw new HttpError(400, "not_confirmed", "Please confirm the enquiry before submitting.");

    const enquiry = sanitiseEnquiry(body.enquiry);
    const enquiryId = String(body.enquiryId ?? "");
    if (!/^N3D-\d{8}-[A-Z0-9]{6}$/.test(enquiryId)) throw new HttpError(400, "bad_request", "Invalid enquiry.");
    if (!(await verifySummary(cfg.signingSecret, enquiry, enquiryId, body.summaryToken, now().getTime()))) {
      throw new HttpError(409, "summary_mismatch", "These details don't match the summary you reviewed, or the summary expired. Please review it again.");
    }
    const v = validateEnquiry(enquiry);
    if (!v.ok) throw new HttpError(422, "invalid_enquiry", "Some enquiry details are missing or invalid.");

    let attachment: { filename: string; contentBase64: string } | undefined;
    if (body.image) {
      const bytes = decodeBase64(String(body.image.dataBase64 ?? ""), LIMITS.imageBytes);
      const type = bytes && detectImageType(bytes);
      if (!bytes || !type) throw new HttpError(422, "invalid_image", "The image must be a JPG, PNG or WebP under 5 MB.");
      attachment = { filename: `${enquiryId}-reference.${type.ext}`, contentBase64: String(body.image.dataBase64) };
    }

    const base = productFacts.find((p) => p.slug === v.enquiry.baseProductSlug);
    const submittedAt = now();
    const { html, text } = renderEnquiryEmail(v.enquiry, {
      enquiryId,
      submittedAt,
      business: cfg.business,
      baseProductName: base?.name,
      baseProductUrl: base?.pageUrl,
      imageName: attachment?.filename,
    });
    const mailer = (deps.mailer ?? ((c: Config) => resendMailer({ apiKey: c.resendApiKey, baseUrl: c.resendBaseUrl, from: c.emailFrom, to: c.ownerEmail })))(cfg);
    try {
      await mailer({
        subject: enquirySubject(v.enquiry, cfg.business.name),
        html,
        text,
        replyTo: v.enquiry.email || undefined,
        attachments: attachment ? [attachment] : undefined,
        idempotencyKey: enquiryId,
      });
    } catch (err) {
      if (err instanceof EmailDuplicateError) {
        log("enquiry_duplicate", { enquiryId });
        return { ok: true, enquiryId, duplicate: true };
      }
      log("email_failed", { enquiryId, reason: err instanceof EmailFailedError ? err.message : "unknown" });
      throw new HttpError(502, "email_failed", "We couldn't send your enquiry right now. Please try again in a minute, or contact us on WhatsApp.");
    }
    log("enquiry_sent", { enquiryId, type: v.enquiry.enquiryType, image: !!attachment });

    // Product requests also reach the owner on WhatsApp (best effort: the email is already sent).
    if (v.enquiry.enquiryType === "custom_new") {
      const notify = (deps.whatsapp ?? ((c: Config) => (c.whatsapp ? callMeBotNotifier(c.whatsapp) : undefined)))(cfg);
      if (notify) {
        try {
          await notify(productRequestAlert(v.enquiry, enquiryId, !!attachment));
          log("whatsapp_sent", { enquiryId });
        } catch (err) {
          log("whatsapp_failed", { enquiryId, reason: err instanceof WhatsAppFailedError ? err.message : "unknown" });
        }
      }
    }
    return { ok: true, enquiryId, duplicate: false };
  }

  return {
    async fetch(req: Request, env: Env): Promise<Response> {
      const url = new URL(req.url);
      const origin = req.headers.get("Origin");

      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/health") && url.searchParams.get("check") !== "ai") {
        return Response.json({ ok: true, service: "navin3d-chatbot-api" });
      }

      // Self-check: /health?check=ai — shows which settings exist (never their values)
      // and which Google service/model accepts the Gemini key. Rate-limited.
      if (req.method === "GET" && url.pathname === "/health") {
        const ip = req.headers.get("CF-Connecting-IP") ?? "unknown";
        if (!(await withinLimit(env.SESSION_LIMITER, `d:${ip}`))) return Response.json({ error: "Too many checks. Wait a minute." }, { status: 429 });
        const has = (k: keyof Env) => !!(env[k] as string | undefined)?.trim();
        const settings = {
          GEMINI_API_KEY: has("GEMINI_API_KEY"),
          GEMINI_KEY_TYPE: !has("GEMINI_API_KEY") ? "missing" : env.GEMINI_API_KEY!.trim().startsWith("AIza") ? "Google AI Studio (AIza…)" : env.GEMINI_API_KEY!.trim().startsWith("AQ.") ? "Vertex AI express (AQ.…)" : "unknown format",
          RESEND_API_KEY: has("RESEND_API_KEY"),
          OWNER_EMAIL: has("OWNER_EMAIL"),
          TURNSTILE_SECRET_KEY: has("TURNSTILE_SECRET_KEY"),
          SIGNING_SECRET_OK: (env.SIGNING_SECRET?.trim().length ?? 0) >= 32,
          WHATSAPP_ALERTS: has("OWNER_WHATSAPP") && has("CALLMEBOT_API_KEY"),
        };
        let gemini: unknown = "skipped (no key)";
        if (settings.GEMINI_API_KEY) {
          gemini = await diagnoseGemini({ apiKey: env.GEMINI_API_KEY!.trim(), model: env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite" });
        }
        return Response.json({ settings, gemini }, { headers: { "Cache-Control": "no-store" } });
      }

      let cfg: Config;
      try {
        cfg = readConfig(env);
      } catch (err) {
        log("config_error", { message: err instanceof ConfigError ? err.message : "unknown" });
        return Response.json({ error: "The chat service is not set up yet.", code: "not_configured" } satisfies ApiErrorBody, { status: 503 });
      }

      const cors = corsHeaders(cfg, origin);
      if (!cors) return Response.json({ error: "Origin not allowed.", code: "forbidden" } satisfies ApiErrorBody, { status: 403 });
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      if (req.method !== "POST") return Response.json({ error: "Not found.", code: "not_found" }, { status: 404, headers: cors });

      const ip = req.headers.get("CF-Connecting-IP") ?? "unknown";
      try {
        let data: unknown;
        if (url.pathname === "/api/session") data = await session(req, env, cfg, ip);
        else if (url.pathname === "/api/chat") data = await chat(req, env, cfg, ip);
        else if (url.pathname === "/api/enquiry") data = await enquiryRoute(req, env, cfg, ip);
        else throw new HttpError(404, "not_found", "Not found.");
        return Response.json(data, { headers: { ...cors, "Cache-Control": "no-store" } });
      } catch (err) {
        let status = 500;
        let body: ApiErrorBody = { error: "Something went wrong. Please try again.", code: "server_error" };
        if (err instanceof HttpError) {
          status = err.status;
          body = { error: err.message, code: err.code };
        } else if (err instanceof AiBusyError) {
          status = 503;
          body = { error: "I'm getting a lot of messages right now. Please try again in a minute, or message us on WhatsApp.", code: "ai_busy" };
        } else if (err instanceof AiFailedError) {
          status = 502;
          body = { error: "Sorry, I couldn't answer that just now. Please try again.", code: "ai_failed" };
        }
        if (status >= 500) log("request_failed", { path: url.pathname, status, code: body.code, reason: err instanceof Error ? err.message.slice(0, 600) : "unknown" });
        return Response.json(body, { status, headers: { ...cors, "Cache-Control": "no-store" } });
      }
    },
  };
}

export default createWorker();
