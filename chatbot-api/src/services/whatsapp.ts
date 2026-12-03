/**
 * WhatsApp alert to the owner's own number, through CallMeBot (free, for
 * personal notifications). Used for product requests (items not in the list).
 * Optional: without OWNER_WHATSAPP + CALLMEBOT_API_KEY only the email is sent.
 */
import type { Enquiry } from "../../../src/chatbot/contract.ts";

export type WhatsAppNotifier = (text: string) => Promise<void>;

export class WhatsAppFailedError extends Error {}

export function callMeBotNotifier(opts: { phone: string; apiKey: string; baseUrl?: string; timeoutMs?: number }): WhatsAppNotifier {
  return async (text) => {
    const url = new URL("/whatsapp.php", opts.baseUrl ?? "https://api.callmebot.com");
    url.searchParams.set("phone", opts.phone);
    url.searchParams.set("text", text);
    url.searchParams.set("apikey", opts.apiKey);
    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000) });
    } catch {
      throw new WhatsAppFailedError("network error");
    }
    const body = (await res.text().catch(() => "")).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    // CallMeBot answers 200 with an HTML page; failures mention an error / invalid key.
    if (!res.ok || /error|invalid|not (been )?activated|blocked/i.test(body.slice(0, 600))) {
      throw new WhatsAppFailedError(`callmebot ${res.status}: ${body.replace(/apikey=\S+/gi, "apikey=[key]").slice(0, 160)}`);
    }
  };
}

/** Short plain-text alert (WhatsApp formatting: *bold*). */
export function productRequestAlert(e: Enquiry, enquiryId: string, hasImage: boolean): string {
  const waDigits = e.mobile.replace(/\D/g, "");
  const extra = [
    e.quantity && `Quantity: ${e.quantity}`,
    e.colour && `Colour: ${e.colour}`,
    e.dimensions && `Size: ${e.dimensions}`,
    e.budget && `Budget: ${e.budget}`,
    e.deliveryDate && `Needed by: ${e.deliveryDate}`,
    e.deliveryCity && `City: ${e.deliveryCity}`,
    e.email && `Email: ${e.email}`,
  ].filter(Boolean);
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  return [
    `🆕 *New product request* (not in your list)`,
    `${enquiryId}`,
    ``,
    `*Wants:* ${cut(e.productName, 120)}`,
    `*Details:* ${cut(e.description, 600)}`,
    ...extra.map((x) => cut(String(x), 160)),
    hasImage ? `📎 Reference photo: see the email` : "",
    ``,
    `*Customer:* ${cut(e.customerName, 80)}`,
    `*WhatsApp:* ${e.mobile}${waDigits ? `  →  wa.me/${waDigits}` : ""}`,
    ``,
    `Reply to the customer whether you can make it.`,
  ]
    .filter((l, i, a) => l !== "" || a[i - 1] !== "")
    .join("\n");
}
