/**
 * Validation service: cleans and checks every enquiry field on the server.
 * The AI and the browser are never trusted for this.
 */
import { emptyEnquiry, fieldRule, FIELDS, type Enquiry, type EnquiryType, type TextField } from "../../../src/chatbot/contract.ts";

const ENQUIRY_TYPES: EnquiryType[] = ["existing_product", "customize_existing", "custom_new"];

/** Removes control characters and invisible tricks, collapses spaces, trims and caps length. */
export function cleanText(value: unknown, max: number, multiline = false): string {
  if (typeof value !== "string") return "";
  let s = value.normalize("NFC").replace(/[​-‏‪-‮⁦-⁩﻿]/g, "");
  s = multiline
    ? s.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n")
    : s.replace(/\s+/g, " ");
  // eslint-disable-next-line no-control-regex
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  return s.length > max ? s.slice(0, max).trim() : s;
}

const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;

export function isValidEmail(email: string): boolean {
  return email.length <= 120 && EMAIL_RE.test(email);
}

/**
 * Accepts Indian numbers (10 digits starting 6–9, optional +91 / 91 / 0 prefix)
 * and international numbers written with "+" (8–15 digits).
 * Returns a normalised number, or "" when invalid.
 */
export function normaliseMobile(input: string): string {
  const raw = input.trim();
  const plus = raw.startsWith("+");
  const digits = raw.replace(/\D/g, "");
  let local = "";
  if (digits.length === 10) local = digits;
  else if (digits.length === 12 && digits.startsWith("91")) local = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) local = digits.slice(1);
  if (local && /^[6-9]\d{9}$/.test(local)) return `+91 ${local.slice(0, 5)} ${local.slice(5)}`;
  if (plus && /^[1-9]\d{7,14}$/.test(digits) && !digits.startsWith("91")) return `+${digits}`;
  return "";
}

/** Values that mean "the customer skipped / doesn't know" — fine for askable fields only. */
const SKIP_RE = /^(skip(ped)?|not (specified|decided|sure|applicable|provided)|n\/?a|none|no|nahi|nahin|pata nahi|don'?t know|abhi nahi|-|—)$/i;
export const isSkipValue = (v: string) => SKIP_RE.test(v.trim().replace(/[.!]+$/, ""));

/** Coerces any object into a clean Enquiry (unknown keys dropped, lengths capped). */
export function sanitiseEnquiry(input: unknown): Enquiry {
  const src = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out = emptyEnquiry();
  out.enquiryType = ENQUIRY_TYPES.includes(src.enquiryType as EnquiryType) ? (src.enquiryType as EnquiryType) : "";
  out.mobileDeclined = src.mobileDeclined === true;
  for (const f of FIELDS) {
    const multiline = f.max >= 1000;
    out[f.key] = cleanText(src[f.key], f.max, multiline);
  }
  out.email = out.email.toLowerCase();
  out.baseProductSlug = /^[a-z0-9-]{1,80}$/.test(out.baseProductSlug) ? out.baseProductSlug : "";
  if (out.mobile && out.mobileDeclined) out.mobileDeclined = false; // a number given later wins
  return out;
}

export interface ValidationResult {
  ok: boolean;
  /** Field → plain-English problem, for the AI to fix with the customer. */
  problems: Partial<Record<TextField | "enquiryType", string>>;
  /** Enquiry with normalised mobile number. */
  enquiry: Enquiry;
}

/** Full check before a summary is shown and again before the email is sent. */
export function validateEnquiry(e: Enquiry): ValidationResult {
  const problems: ValidationResult["problems"] = {};
  const enquiry = { ...e };
  if (!enquiry.enquiryType) problems.enquiryType = "enquiry type not set";
  const quick = enquiry.enquiryType === "custom_new";
  for (const f of FIELDS) {
    const v = enquiry[f.key];
    if (f.key === "mobile") continue;
    const rule = fieldRule(enquiry.enquiryType, f.key);
    if (rule === "required" && (!v || isSkipValue(v))) problems[f.key] = "required";
    if (rule === "askable" && !v) problems[f.key] = "not asked yet (skip allowed: record 'Not specified')";
  }
  if (quick && enquiry.mobileDeclined) {
    enquiry.mobileDeclined = false; // the owner replies on WhatsApp, so a number is needed
  }
  if (enquiry.email && !isValidEmail(enquiry.email)) problems.email = "not a valid email address";
  if (enquiry.mobileDeclined) {
    enquiry.mobile = "";
  } else if (!enquiry.mobile) {
    problems.mobile = "required (or the customer may decline; then set mobileDeclined true)";
  } else {
    const m = normaliseMobile(enquiry.mobile);
    if (!m) problems.mobile = "not a valid mobile number (10 digits, or +country code)";
    else enquiry.mobile = m;
  }
  if (enquiry.quantity && !isSkipValue(enquiry.quantity) && !/\d|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|char|paanch|dozen/i.test(enquiry.quantity)) {
    problems.quantity = "should be a number (approximate is fine)";
  }
  return { ok: Object.keys(problems).length === 0, problems, enquiry };
}

/** Image types accepted for reference images, detected from the file's bytes. */
export function detectImageType(bytes: Uint8Array): { mime: string; ext: string } | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { mime: "image/png", ext: "png" };
  if (bytes.length > 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return { mime: "image/webp", ext: "webp" };
  return null;
}

export function decodeBase64(b64: string, maxBytes: number): Uint8Array | null {
  if (typeof b64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  if (Math.floor((b64.length * 3) / 4) > maxBytes + 3) return null;
  try {
    const bin = atob(b64);
    if (bin.length > maxBytes) return null;
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}
