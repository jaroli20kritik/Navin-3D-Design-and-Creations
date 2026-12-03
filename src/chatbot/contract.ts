/**
 * ============================================================
 *  CHATBOT CONTRACT — shared by the website chat window (src/chatbot)
 *  and the chatbot server (chatbot-api). Change it in one place only.
 * ============================================================
 * No secrets live here: this file is part of the public website.
 */

/** What the customer is asking about. */
export type Intent =
  | "existing_product" // A: info/price about a listed product
  | "customize_existing" // B: a listed product with changes (colour, name…)
  | "custom_new" // C: a product we don't list
  | "general" // D: ordering, delivery, business questions
  | "smalltalk";

export type EnquiryType = "existing_product" | "customize_existing" | "custom_new";

/** Every enquiry field. Values are plain text; "" means not collected yet. */
export interface Enquiry {
  enquiryType: EnquiryType | "";
  /** Listed product this is based on (product page slug), if any. */
  baseProductSlug: string;
  customerName: string;
  email: string;
  mobile: string;
  /** true when the customer chose not to share a mobile number. */
  mobileDeclined: boolean;
  productName: string;
  category: string;
  description: string;
  designRequirements: string;
  dimensions: string;
  colour: string;
  quantity: string;
  budget: string;
  purpose: string;
  deliveryDate: string;
  deliveryCity: string;
  additionalInstructions: string;
}

export type TextField = Exclude<keyof Enquiry, "mobileDeclined" | "enquiryType">;

export const emptyEnquiry = (): Enquiry => ({
  enquiryType: "",
  baseProductSlug: "",
  customerName: "",
  email: "",
  mobile: "",
  mobileDeclined: false,
  productName: "",
  category: "",
  description: "",
  designRequirements: "",
  dimensions: "",
  colour: "",
  quantity: "",
  budget: "",
  purpose: "",
  deliveryDate: "",
  deliveryCity: "",
  additionalInstructions: "",
});

/**
 * Field rules.
 *  - "required": a real answer is needed ("skip" is not accepted).
 *  - "askable": must be asked; the customer may answer "Not decided", "Approx …"
 *    or skip it, which is recorded as "Not specified".
 *  - "optional": filled only if the customer mentions it.
 */
export const FIELDS: ReadonlyArray<{ key: TextField; label: string; rule: "required" | "askable" | "optional"; max: number }> = [
  { key: "customerName", label: "Customer name", rule: "required", max: 80 },
  { key: "email", label: "Email", rule: "required", max: 120 },
  { key: "mobile", label: "Mobile / WhatsApp", rule: "required", max: 25 },
  { key: "productName", label: "Product", rule: "required", max: 120 },
  { key: "category", label: "Product category", rule: "optional", max: 80 },
  { key: "baseProductSlug", label: "Based on listed product", rule: "optional", max: 80 },
  { key: "description", label: "Description", rule: "required", max: 1500 },
  { key: "designRequirements", label: "Design requirements", rule: "askable", max: 1000 },
  { key: "dimensions", label: "Dimensions", rule: "askable", max: 200 },
  { key: "colour", label: "Preferred colour", rule: "askable", max: 200 },
  { key: "quantity", label: "Quantity", rule: "required", max: 60 },
  { key: "budget", label: "Budget", rule: "askable", max: 120 },
  { key: "purpose", label: "Purpose", rule: "askable", max: 200 },
  { key: "deliveryDate", label: "Required by", rule: "askable", max: 120 },
  { key: "deliveryCity", label: "Delivery location", rule: "required", max: 120 },
  { key: "additionalInstructions", label: "Additional requirements", rule: "askable", max: 1500 },
];

/**
 * A product that isn't in our list ("custom_new") is a quick *product request*:
 * only what they need, their name and WhatsApp number are required, and it is
 * sent to the owner straight away (email + WhatsApp) so the owner can reply
 * whether it can be made. Everything else is optional.
 */
export const QUICK_REQUEST_REQUIRED: ReadonlySet<TextField> = new Set<TextField>(["productName", "description", "customerName", "mobile"]);

/** The rule for a field, for this kind of enquiry. */
export function fieldRule(type: EnquiryType | "", key: TextField): "required" | "askable" | "optional" {
  if (type === "custom_new") return QUICK_REQUEST_REQUIRED.has(key) ? "required" : "optional";
  return FIELDS.find((f) => f.key === key)?.rule ?? "optional";
}

export const ENQUIRY_TYPE_LABEL: Record<EnquiryType, string> = {
  existing_product: "Product enquiry",
  customize_existing: "Customisation of a listed product",
  custom_new: "New product request (not in our list)",
};

/** Chat history item sent to the server. */
export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

/* ---------------- API requests / responses ---------------- */

export interface SessionRequest {
  turnstileToken: string;
}
export interface SessionResponse {
  sessionToken: string;
  expiresAt: number;
}

export interface ChatRequest {
  sessionToken: string;
  /** Conversation so far, oldest first, ending with the customer's new message. */
  messages: ChatTurn[];
  /** Enquiry details collected so far (as last returned by the server). */
  enquiry: Enquiry;
  /** The customer has attached a reference image in the chat window. */
  imageAttached: boolean;
}

export interface EnquirySummary {
  enquiry: Enquiry;
  enquiryId: string;
  /** Server signature over exactly this enquiry; required to submit it. */
  summaryToken: string;
  expiresAt: number;
  /** Product request: the website sends it at once, without the Confirm button. */
  autoSend?: boolean;
}

export interface ChatResponse {
  reply: string;
  intent: Intent;
  /** Listed products the reply talks about (slugs), shown as cards. */
  productSlugs: string[];
  enquiry: Enquiry;
  /** Present only when every required detail is collected and valid. */
  summary?: EnquirySummary;
}

export interface ReferenceImage {
  name: string;
  /** Base64 (no data: prefix). The server checks the real type from the bytes. */
  dataBase64: string;
}

export interface EnquiryRequest {
  sessionToken: string;
  enquiry: Enquiry;
  enquiryId: string;
  summaryToken: string;
  /** Must be exactly true: the customer pressed "Confirm & submit". */
  confirmed: true;
  image?: ReferenceImage;
  /** Honeypot: real visitors never fill this. */
  website?: string;
}

export interface EnquiryResponse {
  ok: true;
  enquiryId: string;
  /** The same enquiry had already been sent; nothing new was emailed. */
  duplicate: boolean;
}

export interface ApiErrorBody {
  error: string;
  /** Machine-readable reason, e.g. "rate_limited", "ai_busy", "email_failed". */
  code: string;
}

export const LIMITS = {
  messageChars: 1000,
  historyTurns: 40,
  imageBytes: 5 * 1024 * 1024,
} as const;
