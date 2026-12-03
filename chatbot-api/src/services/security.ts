/**
 * Security service: signed tokens (HMAC-SHA256), the Cloudflare Turnstile
 * bot check, rate limiting and CORS.
 */
import type { Config } from "../config.ts";

const enc = new TextEncoder();

const b64url = (bytes: ArrayBuffer | Uint8Array): string => {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64url = (s: string): string => atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

/** Constant-time string comparison. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === "string" ? enc.encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Signs a small JSON payload: "<payload>.<signature>". `purpose` keeps token types apart. */
export async function signToken(secret: string, purpose: string, payload: Record<string, unknown>): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  return `${body}.${await hmac(secret, `${purpose}:${body}`)}`;
}

/** Returns the payload when the signature is valid and `exp` (ms) is in the future, else null. */
export async function verifyToken<T extends { exp: number }>(secret: string, purpose: string, token: unknown, now = Date.now()): Promise<T | null> {
  if (typeof token !== "string" || token.length > 4096) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  if (!safeEqual(sig, await hmac(secret, `${purpose}:${body}`))) return null;
  try {
    const payload = JSON.parse(fromB64url(body)) as T;
    if (typeof payload.exp !== "number" || payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}

/* ---------------- Turnstile ---------------- */

export type TurnstileVerifier = (token: string, ip: string) => Promise<boolean>;

export const turnstileVerifier =
  (cfg: Config, fetchImpl: typeof fetch = fetch): TurnstileVerifier =>
  async (token, ip) => {
    if (!cfg.turnstileSecret) return cfg.isDev; // only skipped in development
    if (!token || token.length > 2048) return false;
    const form = new FormData();
    form.append("secret", cfg.turnstileSecret);
    form.append("response", token);
    if (ip) form.append("remoteip", ip);
    try {
      const res = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
      const data = (await res.json()) as { success?: boolean };
      return data.success === true;
    } catch {
      return false;
    }
  };

/* ---------------- Rate limiting ---------------- */

export async function withinLimit(limiter: RateLimit | undefined, key: string): Promise<boolean> {
  if (!limiter) return true; // not configured (unit tests)
  try {
    return (await limiter.limit({ key })).success;
  } catch {
    return true; // never block customers because the limiter itself failed
  }
}

/* ---------------- CORS ---------------- */

export function corsHeaders(cfg: Pick<Config, "allowedOrigins">, origin: string | null): Record<string, string> | null {
  if (!origin || !cfg.allowedOrigins.includes(origin)) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}
