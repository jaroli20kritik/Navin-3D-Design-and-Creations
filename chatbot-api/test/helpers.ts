import { emptyEnquiry, type Enquiry } from "../../src/chatbot/contract.ts";
import { createWorker } from "../src/index.ts";
import type { Env } from "../src/config.ts";
import type { MailMessage } from "../src/services/email.ts";
import type { ModelOutput } from "../src/services/ai.ts";

export const ORIGIN = "https://jaroli20kritik.github.io";

export const baseEnv = (over: Partial<Env> = {}): Env => ({
  ENVIRONMENT: "production",
  ALLOWED_ORIGINS: ORIGIN,
  GEMINI_API_KEY: "test-gemini",
  RESEND_API_KEY: "test-resend",
  OWNER_EMAIL: "owner@example.com",
  TURNSTILE_SECRET_KEY: "test-turnstile",
  SIGNING_SECRET: "x".repeat(40),
  BUSINESS_NAME: "Navin 3D Design and Creations",
  BUSINESS_PHONE: "+91 63754 11047",
  WEBSITE_URL: "https://jaroli20kritik.github.io/Navin-3D-Design-and-Creations/",
  ...over,
});

export const completeEnquiry = (over: Partial<Enquiry> = {}): Enquiry => ({
  ...emptyEnquiry(),
  enquiryType: "customize_existing",
  customerName: "Rahul Sharma",
  email: "Rahul@Example.com",
  mobile: "98765 43210",
  productName: "Customized Religious Shadow Box",
  category: "Festival & Occasion Products",
  description: "A shadow box with Ganesha and family name",
  designRequirements: "Family name at the bottom",
  dimensions: "8 x 8 inches",
  colour: "White and Gold",
  quantity: "2",
  budget: "₹1,000",
  purpose: "Home Decoration",
  deliveryDate: "15 December",
  deliveryCity: "Udaipur",
  additionalInstructions: "Customized name and LED lighting.",
  ...over,
});

export const out = (o: Partial<ModelOutput> = {}): string =>
  JSON.stringify({ reply: "Okay!", intent: "general", productSlugs: [], enquiry: emptyEnquiry(), readyForSummary: false, ...o });

/** A worker wired to fakes. `replies` are returned by the fake model in order. */
export function harness(opts: { replies?: Array<string | Error>; mailError?: Error; whatsappError?: Error; turnstileOk?: boolean } = {}) {
  const replies = [...(opts.replies ?? [])];
  const modelCalls: Array<{ system: string; contents: Array<{ role: string; text: string }> }> = [];
  const mails: MailMessage[] = [];
  const alerts: string[] = [];
  const worker = createWorker({
    whatsapp: () => async (text) => {
      if (opts.whatsappError) throw opts.whatsappError;
      alerts.push(text);
    },
    model: () => async (system, contents) => {
      modelCalls.push({ system, contents: contents.map((c) => ({ ...c })) });
      const next = replies.shift();
      if (next === undefined) throw new Error("fake model: no reply queued");
      if (next instanceof Error) throw next;
      return next;
    },
    mailer: () => async (msg) => {
      if (opts.mailError) throw opts.mailError;
      mails.push(msg);
      return { id: `email_${mails.length}` };
    },
    turnstile: () => async (token) => (opts.turnstileOk ?? true) && token === "good-token",
  });
  return { worker, modelCalls, mails, alerts, replies };
}

export async function call(worker: ReturnType<typeof createWorker>, path: string, body: unknown, env: Env = baseEnv(), origin: string | null = ORIGIN) {
  const headers: Record<string, string> = { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7" };
  if (origin) headers.Origin = origin;
  const res = await worker.fetch(new Request(`https://api.test${path}`, { method: "POST", headers, body: JSON.stringify(body) }), env);
  return { status: res.status, body: (await res.json()) as any, headers: res.headers };
}

export async function newSession(worker: ReturnType<typeof createWorker>, env?: Env): Promise<string> {
  const r = await call(worker, "/api/session", { turnstileToken: "good-token" }, env);
  if (r.status !== 200) throw new Error(`session failed: ${JSON.stringify(r.body)}`);
  return r.body.sessionToken;
}
