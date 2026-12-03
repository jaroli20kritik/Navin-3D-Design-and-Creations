/// <reference types="vite/client" />
interface ImportMetaEnv {
  /** Chatbot server address, e.g. https://navin3d-chatbot-api.<you>.workers.dev (no trailing slash). */
  readonly VITE_CHAT_API_URL?: string;
  /** Cloudflare Turnstile site key (public). */
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}
