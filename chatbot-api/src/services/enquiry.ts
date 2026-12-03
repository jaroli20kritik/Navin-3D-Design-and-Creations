/**
 * Enquiry management service: enquiry IDs and the signed summary that the
 * customer confirms. The email can only be sent for an enquiry whose exact
 * contents were validated and signed by this server.
 */
import { FIELDS, type Enquiry, type EnquirySummary } from "../../../src/chatbot/contract.ts";
import { sha256Hex, signToken, verifyToken } from "./security.ts";

const SUMMARY_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours to review and confirm

/** Stable text form of an enquiry, so the same details always give the same hash. */
export function canonicalEnquiry(e: Enquiry): string {
  const ordered: Record<string, unknown> = { enquiryType: e.enquiryType, mobileDeclined: e.mobileDeclined };
  for (const f of FIELDS) ordered[f.key] = f.key === "email" ? e[f.key].toLowerCase() : e[f.key];
  return JSON.stringify(ordered);
}

/**
 * ID like "N3D-20261203-4F7KQ2". It is derived from the enquiry details, so
 * submitting the same enquiry twice gives the same ID (used for duplicate checks).
 */
export async function enquiryIdFor(e: Enquiry, now = new Date()): Promise<string> {
  const ist = new Date(now.getTime() + 5.5 * 3600 * 1000); // India date
  const day = ist.toISOString().slice(0, 10).replace(/-/g, "");
  const hash = (await sha256Hex(canonicalEnquiry(e))).toUpperCase();
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let code = "";
  for (let i = 0; i < 6; i++) code += alphabet[parseInt(hash.slice(i * 2, i * 2 + 2), 16) % alphabet.length];
  return `N3D-${day}-${code}`;
}

interface SummaryPayload {
  id: string;
  h: string; // hash of the canonical enquiry
  exp: number;
}

export async function createSummary(secret: string, enquiry: Enquiry, now = new Date()): Promise<EnquirySummary> {
  const enquiryId = await enquiryIdFor(enquiry, now);
  const expiresAt = now.getTime() + SUMMARY_TTL_MS;
  const summaryToken = await signToken(secret, "summary", {
    id: enquiryId,
    h: await sha256Hex(canonicalEnquiry(enquiry)),
    exp: expiresAt,
  } satisfies SummaryPayload);
  return { enquiry, enquiryId, summaryToken, expiresAt };
}

/** True only if this exact enquiry (byte for byte) is the one the server signed under this ID. */
export async function verifySummary(secret: string, enquiry: Enquiry, enquiryId: string, token: unknown, now = Date.now()): Promise<boolean> {
  const p = await verifyToken<SummaryPayload>(secret, "summary", token, now);
  if (!p || p.id !== enquiryId) return false;
  return p.h === (await sha256Hex(canonicalEnquiry(enquiry)));
}
