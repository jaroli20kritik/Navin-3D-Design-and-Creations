/**
 * Environment configuration. Plain settings live in wrangler.toml [vars];
 * secrets are set with `wrangler secret` (or the GitHub deploy workflow).
 * Nothing here is ever sent to the browser.
 */
export interface Env {
  ENVIRONMENT?: string;
  ALLOWED_ORIGINS?: string;
  GEMINI_MODEL?: string;
  /** Development/testing only: point the AI and email clients at local mocks. */
  GEMINI_BASE_URL?: string;
  RESEND_BASE_URL?: string;
  CALLMEBOT_BASE_URL?: string;
  EMAIL_FROM?: string;
  BUSINESS_NAME?: string;
  BUSINESS_PHONE?: string;
  WEBSITE_URL?: string;

  // Secrets
  GEMINI_API_KEY?: string;
  RESEND_API_KEY?: string;
  OWNER_EMAIL?: string;
  TURNSTILE_SECRET_KEY?: string;
  SIGNING_SECRET?: string;
  /** Optional: WhatsApp alerts for product requests (owner's number + CallMeBot key). */
  OWNER_WHATSAPP?: string;
  CALLMEBOT_API_KEY?: string;

  // Rate limiters (wrangler.toml [[ratelimits]])
  SESSION_LIMITER?: RateLimit;
  CHAT_LIMITER?: RateLimit;
  ENQUIRY_LIMITER?: RateLimit;
}

export interface Config {
  isDev: boolean;
  allowedOrigins: string[];
  geminiModel: string;
  geminiBaseUrl?: string;
  geminiApiKey: string;
  resendBaseUrl: string;
  resendApiKey: string;
  ownerEmail: string;
  emailFrom: string;
  turnstileSecret: string;
  signingSecret: string;
  business: { name: string; phone: string; websiteUrl: string };
  /** Present only when both WhatsApp settings are set. */
  whatsapp?: { phone: string; apiKey: string; baseUrl?: string };
}

export class ConfigError extends Error {}

export function readConfig(env: Env): Config {
  const isDev = (env.ENVIRONMENT ?? "").toLowerCase() === "development";
  const missing: string[] = [];
  const need = (name: keyof Env): string => {
    const v = (env[name] as string | undefined)?.trim() ?? "";
    if (!v) missing.push(name);
    return v;
  };
  const cfg: Config = {
    isDev,
    allowedOrigins: (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean),
    geminiModel: env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
    geminiBaseUrl: isDev ? env.GEMINI_BASE_URL?.trim() || undefined : undefined,
    geminiApiKey: need("GEMINI_API_KEY"),
    resendBaseUrl: (isDev && env.RESEND_BASE_URL?.trim()) || "https://api.resend.com",
    resendApiKey: need("RESEND_API_KEY"),
    ownerEmail: need("OWNER_EMAIL"),
    emailFrom: env.EMAIL_FROM?.trim() || "Navin 3D Website <onboarding@resend.dev>",
    turnstileSecret: env.TURNSTILE_SECRET_KEY?.trim() ?? "",
    signingSecret: need("SIGNING_SECRET"),
    business: {
      name: env.BUSINESS_NAME?.trim() || "Navin 3D Design and Creations",
      phone: env.BUSINESS_PHONE?.trim() || "",
      websiteUrl: env.WEBSITE_URL?.trim() || "",
    },
  };
  const waPhone = env.OWNER_WHATSAPP?.replace(/\D/g, "") ?? "";
  const waKey = env.CALLMEBOT_API_KEY?.trim() ?? "";
  if (waPhone && waKey) {
    cfg.whatsapp = { phone: waPhone.length === 10 ? `91${waPhone}` : waPhone, apiKey: waKey, baseUrl: (isDev && env.CALLMEBOT_BASE_URL?.trim()) || undefined };
  }
  // Outside development the bot check is mandatory.
  if (!isDev && !cfg.turnstileSecret) missing.push("TURNSTILE_SECRET_KEY");
  if (cfg.signingSecret && cfg.signingSecret.length < 32) missing.push("SIGNING_SECRET (at least 32 characters)");
  if (missing.length) throw new ConfigError(`Missing configuration: ${missing.join(", ")}`);
  return cfg;
}
