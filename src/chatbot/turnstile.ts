/**
 * Cloudflare Turnstile (invisible bot check). Only shows a challenge to
 * visitors it is unsure about ("interaction-only").
 */
import { turnstileSiteKey } from "./config";

interface TurnstileApi {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  remove(id: string): void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error("turnstile script failed"));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

/** Resolves with a one-time token. Without a site key (local development) returns "dev". */
export async function getTurnstileToken(container: HTMLElement): Promise<string> {
  if (!turnstileSiteKey) return "dev";
  await loadScript();
  return new Promise<string>((resolve, reject) => {
    const api = window.turnstile!;
    const id = api.render(container, {
      sitekey: turnstileSiteKey,
      appearance: "interaction-only",
      action: "chat",
      callback: (token: string) => {
        resolve(token);
        setTimeout(() => api.remove(id), 0);
      },
      "error-callback": () => {
        reject(new Error("turnstile error"));
        setTimeout(() => api.remove(id), 0);
      },
      "expired-callback": () => reject(new Error("turnstile expired")),
    });
  });
}
