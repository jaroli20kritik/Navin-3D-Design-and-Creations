/**
 * Email notification service (Resend REST API).
 * Sends one HTML + plain-text email per confirmed enquiry to the owner.
 * The enquiry ID is used as Resend's Idempotency-Key, so a repeated
 * submission of the same enquiry is never emailed twice.
 */
import { ENQUIRY_TYPE_LABEL, type Enquiry } from "../../../src/chatbot/contract.ts";

export class EmailFailedError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}
/** Resend reports this when the same Idempotency-Key was already used. */
export class EmailDuplicateError extends Error {}

export interface Attachment {
  filename: string;
  contentBase64: string;
}

export interface MailMessage {
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  attachments?: Attachment[];
  idempotencyKey: string;
}

export type Mailer = (msg: MailMessage) => Promise<{ id: string }>;

export function resendMailer(opts: { apiKey: string; baseUrl: string; from: string; to: string }, fetchImpl: typeof fetch = fetch): Mailer {
  return async (msg) => {
    let res: Response;
    try {
      res = await fetchImpl(`${opts.baseUrl.replace(/\/$/, "")}/emails`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${opts.apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": msg.idempotencyKey,
        },
        body: JSON.stringify({
          from: opts.from,
          to: [opts.to],
          subject: msg.subject,
          html: msg.html,
          text: msg.text,
          ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
          ...(msg.attachments?.length ? { attachments: msg.attachments.map((a) => ({ filename: a.filename, content: a.contentBase64 })) } : {}),
        }),
      });
    } catch {
      throw new EmailFailedError("network error");
    }
    if (res.status === 409) throw new EmailDuplicateError("idempotency key already used");
    if (!res.ok) throw new EmailFailedError(`resend ${res.status}`, res.status);
    const data = (await res.json().catch(() => ({}))) as { id?: string };
    return { id: data.id ?? "" };
  };
}

/* ---------------- Template ---------------- */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const show = (s: string) => (s && s.trim() ? s : "Not specified");

export interface EmailContext {
  enquiryId: string;
  submittedAt: Date;
  business: { name: string; phone: string; websiteUrl: string };
  baseProductName?: string;
  baseProductUrl?: string;
  imageName?: string;
}

export function enquirySubject(e: Enquiry, business: string): string {
  if (e.enquiryType === "custom_new") return `Can we make this? New product request - ${e.productName}`.slice(0, 180);
  const kind = e.enquiryType === "existing_product" ? "New Product Enquiry" : "New Custom Product Enquiry";
  return `${kind} - ${business} - ${e.productName}`.slice(0, 180);
}

export function formatIST(d: Date): string {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(d) + " IST";
}

export function renderEnquiryEmail(e: Enquiry, ctx: EmailContext): { html: string; text: string } {
  const mobile = e.mobileDeclined ? "Not shared (customer preferred email)" : e.mobile;
  const type = e.enquiryType ? ENQUIRY_TYPE_LABEL[e.enquiryType] : "Enquiry";
  const customer: Array<[string, string]> = [
    ["Name", e.customerName],
    ["Email", show(e.email)],
    ["Mobile / WhatsApp", mobile],
  ];
  const product: Array<[string, string]> = [
    ["Enquiry type", type],
    ...(ctx.baseProductName ? ([["Based on listed product", ctx.baseProductName]] as Array<[string, string]>) : []),
    ["Product name", e.productName],
    ["Product category", show(e.category)],
    ["Description", e.description],
    ["Design requirements", show(e.designRequirements)],
    ["Dimensions", show(e.dimensions)],
    ["Preferred colour", show(e.colour)],
    ["Quantity", show(e.quantity)],
    ["Budget", show(e.budget)],
    ["Purpose", show(e.purpose)],
    ["Required delivery date", show(e.deliveryDate)],
    ["Delivery location", show(e.deliveryCity)],
  ];
  const submitted = formatIST(ctx.submittedAt);
  const waDigits = e.mobile.replace(/\D/g, "");

  const rows = (pairs: Array<[string, string]>) =>
    pairs
      .map(
        ([k, v]) =>
          `<tr><td style="padding:8px 12px;border-bottom:1px solid #e1e5ef;color:#5e6886;font-size:13px;width:38%;vertical-align:top">${esc(k)}</td>` +
          `<td style="padding:8px 12px;border-bottom:1px solid #e1e5ef;color:#0e1a3d;font-size:14px;vertical-align:top;white-space:pre-wrap">${esc(v)}</td></tr>`,
      )
      .join("");
  const section = (title: string, inner: string) =>
    `<h2 style="margin:28px 0 8px;font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#8f6f22">${esc(title)}</h2>${inner}`;
  const table = (pairs: Array<[string, string]>) =>
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#ffffff;border:1px solid #e1e5ef;border-radius:8px">${rows(pairs)}</table>`;
  const button = (href: string, label: string, bg: string) =>
    `<a href="${esc(href)}" style="display:inline-block;margin:4px 8px 4px 0;padding:10px 18px;border-radius:999px;background:${bg};color:#ffffff;font-weight:600;font-size:14px;text-decoration:none">${esc(label)}</a>`;

  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f6f7fb;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7fb"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px">
<tr><td style="background:#0e1a3d;border-radius:12px 12px 0 0;padding:22px 24px;color:#ffffff">
<div style="font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:#c8a24a">Website enquiry · ${esc(type)}</div>
<div style="font-size:22px;font-weight:bold;margin-top:6px">${esc(e.productName)}</div>
<div style="font-size:13px;color:#c4cce0;margin-top:6px">Enquiry ID <b style="color:#ffffff">${esc(ctx.enquiryId)}</b> · ${esc(submitted)}</div>
</td></tr>
<tr><td style="background:#f6f7fb;padding:22px 24px 28px;border:1px solid #e1e5ef;border-top:0;border-radius:0 0 12px 12px;color:#0e1a3d">
<p style="margin:0 0 6px;font-size:15px">Dear ${esc(ctx.business.name)} Team,</p>
<p style="margin:0;font-size:15px;color:#2a3557">${e.enquiryType === "custom_new" ? "A customer asked for a product that is <b>not in your product list</b>. Please let them know on WhatsApp whether you can make it." : `You have received a new ${esc(type.toLowerCase())} through your website.`}</p>
<div style="margin-top:18px">
${e.email ? button(`mailto:${e.email}?subject=${encodeURIComponent(`Re: ${e.productName} (${ctx.enquiryId})`)}`, "Reply by email", "#2445c8") : ""}
${waDigits ? button(`https://wa.me/${waDigits}`, "WhatsApp customer", "#1fa855") : ""}
</div>
${section("Customer information", table(customer))}
${section("Product requirements", table(product))}
${section("Additional requirements", `<div style="background:#ffffff;border:1px solid #e1e5ef;border-radius:8px;padding:12px;font-size:14px;white-space:pre-wrap">${esc(show(e.additionalInstructions))}</div>`)}
${section("Reference image", `<div style="font-size:14px">${ctx.imageName ? `Attached to this email: <b>${esc(ctx.imageName)}</b>` : "No image provided."}</div>`)}
${ctx.baseProductUrl ? section("Listed product page", `<div style="font-size:14px"><a href="${esc(ctx.baseProductUrl)}" style="color:#2445c8">${esc(ctx.baseProductUrl)}</a></div>`) : ""}
<p style="margin:26px 0 0;font-size:14px"><span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#fbf6e9;color:#8f6f22;font-weight:bold;font-size:12px">ENQUIRY STATUS: NEW</span></p>
<p style="margin:16px 0 0;font-size:14px;color:#2a3557">Please contact the customer to discuss pricing, feasibility and delivery details.</p>
<p style="margin:22px 0 0;font-size:14px;color:#2a3557">Regards,<br><b>${esc(ctx.business.name)}</b><br>${ctx.business.websiteUrl ? `Website: <a href="${esc(ctx.business.websiteUrl)}" style="color:#2445c8">${esc(ctx.business.websiteUrl)}</a>` : ""}</p>
<p style="margin:22px 0 0;font-size:11px;color:#8a93ad">Sent automatically by the website chatbot${e.enquiryType === "custom_new" ? "" : " after the customer reviewed and confirmed these details"}.${e.email ? " Reply to this email to reach the customer." : ""}</p>
</td></tr></table></td></tr></table></body></html>`;

  const line = ([k, v]: [string, string]) => `${k}: ${v}`;
  const text = [
    `Dear ${ctx.business.name} Team,`,
    ``,
    e.enquiryType === "custom_new"
      ? `A customer asked for a product that is not in your product list. Please let them know on WhatsApp whether you can make it.`
      : `You have received a new ${type.toLowerCase()} through your website.`,
    `Enquiry ID: ${ctx.enquiryId}`,
    `Submitted: ${submitted}`,
    ``,
    `CUSTOMER INFORMATION`,
    ...customer.map(line),
    ``,
    `PRODUCT REQUIREMENTS`,
    ...product.map(line),
    ``,
    `ADDITIONAL REQUIREMENTS`,
    show(e.additionalInstructions),
    ``,
    `REFERENCE IMAGE`,
    ctx.imageName ? `Attached: ${ctx.imageName}` : `No image provided.`,
    ``,
    `ENQUIRY STATUS: New`,
    ``,
    `Please contact the customer to discuss pricing, feasibility and delivery details.`,
    ``,
    `Regards,`,
    ctx.business.name,
    ctx.business.websiteUrl ? `Website: ${ctx.business.websiteUrl}` : "",
  ].join("\n");

  return { html, text };
}
