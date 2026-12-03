import { isArtifact } from "../lib/runtime";

/** Chatbot server URL, set at build time (GitHub repository variable CHAT_API_URL). */
export const chatApiUrl = (import.meta.env.VITE_CHAT_API_URL ?? "").trim().replace(/\/+$/, "");
/** Public Turnstile site key (GitHub repository variable TURNSTILE_SITE_KEY). */
export const turnstileSiteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY ?? "").trim();
/** The widget only appears once the server is configured, so the site never shows a broken chat. */
export const chatEnabled = !!chatApiUrl && !isArtifact;

export const WELCOME_TEXT =
  "Namaste! 🙏 Welcome to **Navin 3D Design and Creations**.\n\n" +
  "I can help you explore our existing products, understand customisation options, and place enquiries for your own custom designs.\n\n" +
  "What are you looking for today?";

export const SUGGESTIONS = [
  "Show me your keychains",
  "Customised name keychain",
  "I need a custom 3D design",
  "How do I place an order?",
];
