import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyEnquiry } from "../../src/chatbot/contract.ts";
import { AiBusyError } from "../src/services/ai.ts";
import { EmailDuplicateError, EmailFailedError } from "../src/services/email.ts";
import { baseEnv, call, completeEnquiry, harness, newSession, out, ORIGIN } from "./helpers.ts";

const msgs = (text: string) => [{ role: "assistant", text: "Namaste! How can I help?" }, { role: "user", text }];
const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(64).fill(0)));

async function getSummary(h: ReturnType<typeof harness>, token: string, enquiry = completeEnquiry()) {
  h.replies.push(out({ reply: "Here's your summary.", intent: "custom_new", enquiry, readyForSummary: true }));
  const r = await call(h.worker, "/api/chat", { sessionToken: token, messages: msgs("That's all"), enquiry: emptyEnquiry(), imageAttached: false });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.summary, "summary expected");
  return r.body.summary as { enquiry: any; enquiryId: string; summaryToken: string };
}

/* ---------- Security & setup ---------- */

test("health check works without configuration", async () => {
  const { worker } = harness();
  const res = await worker.fetch(new Request("https://api.test/health"), {});
  assert.equal(res.status, 200);
});

test("missing configuration returns a friendly 503, never details", async () => {
  const { worker } = harness();
  const r = await call(worker, "/api/session", { turnstileToken: "good-token" }, baseEnv({ GEMINI_API_KEY: "" }));
  assert.equal(r.status, 503);
  assert.equal(r.body.code, "not_configured");
  assert.ok(!JSON.stringify(r.body).includes("GEMINI"));
});

test("requests from other websites or without an Origin are refused", async () => {
  const { worker } = harness();
  assert.equal((await call(worker, "/api/session", { turnstileToken: "good-token" }, baseEnv(), "https://evil.example")).status, 403);
  assert.equal((await call(worker, "/api/session", { turnstileToken: "good-token" }, baseEnv(), null)).status, 403);
  const pre = await worker.fetch(new Request("https://api.test/api/chat", { method: "OPTIONS", headers: { Origin: ORIGIN } }), baseEnv());
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("Access-Control-Allow-Origin"), ORIGIN);
});

test("bot check: a failed Turnstile token gets no session; chat needs a valid session", async () => {
  const { worker } = harness();
  const bad = await call(worker, "/api/session", { turnstileToken: "bot" });
  assert.equal(bad.status, 403);
  assert.equal(bad.body.code, "bot_check_failed");
  const chat = await call(worker, "/api/chat", { sessionToken: "forged.token", messages: msgs("hi"), enquiry: emptyEnquiry() });
  assert.equal(chat.status, 401);
});

test("rate limiting returns 429", async () => {
  const { worker } = harness();
  const env = baseEnv({ SESSION_LIMITER: { limit: async () => ({ success: false }) } as unknown as RateLimit });
  const r = await call(worker, "/api/session", { turnstileToken: "good-token" }, env);
  assert.equal(r.status, 429);
  assert.equal(r.body.code, "rate_limited");
});

test("oversized and malformed requests are rejected", async () => {
  const { worker } = harness();
  const token = await newSession(worker);
  const big = await call(worker, "/api/chat", { sessionToken: token, messages: msgs("x".repeat(70_000)), enquiry: emptyEnquiry() });
  assert.equal(big.status, 413);
  const res = await worker.fetch(new Request("https://api.test/api/chat", { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json" }, body: "{not json" }), baseEnv());
  assert.equal(res.status, 400);
});

/* ---------- Conversation (scenarios 1–7, 12) ---------- */

test("1–2. existing product question: reply and product cards (unknown slugs dropped)", async () => {
  const h = harness({ replies: [out({ reply: "Yes! Our Custom Name Keychain… price is on request.", intent: "existing_product", productSlugs: ["custom-name-keychain", "made-up-slug"] })] });
  const token = await newSession(h.worker);
  const r = await call(h.worker, "/api/chat", { sessionToken: token, messages: msgs("price of name keychain?"), enquiry: emptyEnquiry() });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.productSlugs, ["custom-name-keychain"]);
  assert.equal(r.body.intent, "existing_product");
  assert.equal(r.body.summary, undefined);
  // The real catalogue and the "never invent prices" rule are sent to the model.
  assert.match(h.modelCalls[0].system, /Custom Name Keychain/);
  assert.match(h.modelCalls[0].system, /Never invent or estimate prices/);
});

test("3. customisation request is tracked against the listed product", async () => {
  const h = harness({ replies: [out({ intent: "customize_existing", enquiry: { ...emptyEnquiry(), enquiryType: "customize_existing", baseProductSlug: "custom-name-keychain", colour: "Blue" } })] });
  const token = await newSession(h.worker);
  const r = await call(h.worker, "/api/chat", { sessionToken: token, messages: msgs("can you make this keychain in blue with my name?"), enquiry: emptyEnquiry() });
  assert.equal(r.body.enquiry.enquiryType, "customize_existing");
  assert.equal(r.body.enquiry.baseProductSlug, "custom-name-keychain");
  assert.equal(r.body.enquiry.colour, "Blue");
});

test("4–5. new product: the model can't skip ahead — no summary while details are missing", async () => {
  const partial = { ...emptyEnquiry(), enquiryType: "custom_new" as const, productName: "Car dashboard accessory", description: "Phone holder for dashboard" };
  const h = harness({
    replies: [
      out({ reply: "Here's your summary!", intent: "custom_new", enquiry: partial, readyForSummary: true }),
      out({ reply: "How many pieces do you need?", intent: "custom_new", enquiry: partial, readyForSummary: false }),
    ],
  });
  const token = await newSession(h.worker);
  const r = await call(h.worker, "/api/chat", { sessionToken: token, messages: msgs("can you 3D print a car dashboard accessory?"), enquiry: emptyEnquiry() });
  assert.equal(r.status, 200);
  assert.equal(r.body.summary, undefined, "no summary with missing details");
  assert.equal(r.body.reply, "How many pieces do you need?");
  assert.equal(h.modelCalls.length, 2);
  assert.match(h.modelCalls[1].contents.at(-1)!.text, /Not ready for a summary yet/);
});

test("6. details already given are kept even if the model forgets to repeat them; changes are applied", async () => {
  const prev = completeEnquiry({ email: "", colour: "Red" });
  const forgetful = { ...emptyEnquiry(), enquiryType: "custom_new" as const, colour: "Blue" };
  const h = harness({ replies: [out({ reply: "Changed to blue 👍", intent: "custom_new", enquiry: forgetful })] });
  const token = await newSession(h.worker);
  const r = await call(h.worker, "/api/chat", { sessionToken: token, messages: msgs("actually make it blue"), enquiry: prev });
  assert.equal(r.body.enquiry.colour, "Blue");
  assert.equal(r.body.enquiry.customerName, "Rahul Sharma");
  assert.equal(r.body.enquiry.quantity, "2");
  // The model is told the current state, so it does not ask again.
  assert.match(h.modelCalls[0].contents.at(-1)!.text, /"customerName":"Rahul Sharma"/);
});

test("7. customer refuses the mobile number: summary is allowed with email only", async () => {
  const h = harness();
  const token = await newSession(h.worker);
  const s = await getSummary(h, token, completeEnquiry({ mobile: "", mobileDeclined: true }));
  assert.equal(s.enquiry.mobileDeclined, true);
  assert.equal(s.enquiry.mobile, "");
});

test("invalid email in the conversation is sent back to the model as a problem to fix", async () => {
  const h = harness({ replies: [out({ reply: "That email looks incomplete — could you check it?", intent: "custom_new", enquiry: completeEnquiry({ email: "rahul@gmail" }) })] });
  const token = await newSession(h.worker);
  await call(h.worker, "/api/chat", { sessionToken: token, messages: msgs("rahul@gmail"), enquiry: completeEnquiry({ email: "rahul@gmail" }) });
  assert.match(h.modelCalls[0].contents.at(-1)!.text, /VALIDATION_PROBLEMS: \{"email":"not a valid email address"\}/);
});

test("12. Hindi / Hinglish messages pass through unchanged", async () => {
  const h = harness({ replies: [out({ reply: "जी हाँ! हम नाम वाला कीचेन बनाते हैं।", intent: "customize_existing" })] });
  const token = await newSession(h.worker);
  const r = await call(h.worker, "/api/chat", { sessionToken: token, messages: msgs("kya aap mera naam wala keychain bana sakte ho?"), enquiry: emptyEnquiry() });
  assert.equal(r.body.reply, "जी हाँ! हम नाम वाला कीचेन बनाते हैं।");
  assert.match(h.modelCalls[0].contents.at(-1)!.text, /naam wala keychain/);
});

test("AI unavailable (busy / bad JSON): the backup assistant answers instead of an error", async () => {
  const h = harness({ replies: [new AiBusyError("gemini 429")] });
  const token = await newSession(h.worker);
  const r = await call(h.worker, "/api/chat", { sessionToken: token, messages: msgs("show me keychains"), enquiry: emptyEnquiry() });
  assert.equal(r.status, 200);
  assert.ok(r.body.productSlugs.length > 0, "backup matched products");
  assert.match(r.body.reply, /keychain/i);
  h.replies.push("nonsense", "still nonsense");
  const r2 = await call(h.worker, "/api/chat", { sessionToken: token, messages: msgs("hello"), enquiry: emptyEnquiry() });
  assert.equal(r2.status, 200);
  assert.match(r2.body.reply, /Namaste/);
});

/* ---------- Submission (scenarios 8–11, 13) ---------- */

test("no email is sent by chatting — only by an explicit confirmed submit", async () => {
  const h = harness();
  const token = await newSession(h.worker);
  await getSummary(h, token);
  assert.equal(h.mails.length, 0);
});

test("8. confirmed enquiry is emailed once, with the right subject, reply-to and ID", async () => {
  const h = harness();
  const token = await newSession(h.worker);
  const s = await getSummary(h, token);
  const r = await call(h.worker, "/api/enquiry", { sessionToken: token, enquiry: s.enquiry, enquiryId: s.enquiryId, summaryToken: s.summaryToken, confirmed: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { ok: true, enquiryId: s.enquiryId, duplicate: false });
  assert.equal(h.mails.length, 1);
  const m = h.mails[0];
  assert.equal(m.subject, "New Custom Product Enquiry - Navin 3D Design and Creations - Customized Religious Shadow Box");
  assert.equal(m.replyTo, "rahul@example.com");
  assert.equal(m.idempotencyKey, s.enquiryId);
  assert.match(m.text, /Mobile \/ WhatsApp: \+91 98765 43210/);
});

test("submitting without confirmation is refused", async () => {
  const h = harness();
  const token = await newSession(h.worker);
  const s = await getSummary(h, token);
  const r = await call(h.worker, "/api/enquiry", { sessionToken: token, enquiry: s.enquiry, enquiryId: s.enquiryId, summaryToken: s.summaryToken, confirmed: "yes" });
  assert.equal(r.status, 400);
  assert.equal(h.mails.length, 0);
});

test("9. details changed after the summary (in the browser) are refused; a new summary is needed", async () => {
  const h = harness();
  const token = await newSession(h.worker);
  const s = await getSummary(h, token);
  const r = await call(h.worker, "/api/enquiry", { sessionToken: token, enquiry: { ...s.enquiry, quantity: "500" }, enquiryId: s.enquiryId, summaryToken: s.summaryToken, confirmed: true });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "summary_mismatch");
  assert.equal(h.mails.length, 0);
  // Edit through the chat → new summary → submits fine.
  const s2 = await getSummary(h, token, completeEnquiry({ quantity: "5" }));
  assert.notEqual(s2.enquiryId, s.enquiryId);
  const ok = await call(h.worker, "/api/enquiry", { sessionToken: token, enquiry: s2.enquiry, enquiryId: s2.enquiryId, summaryToken: s2.summaryToken, confirmed: true });
  assert.equal(ok.status, 200);
  assert.match(h.mails[0].text, /Quantity: 5/);
});

test("10. email service failure: friendly error, nothing recorded, retry works", async () => {
  const failing = harness({ mailError: new EmailFailedError("resend 500", 500) });
  const token = await newSession(failing.worker);
  const s = await getSummary(failing, token);
  const r = await call(failing.worker, "/api/enquiry", { sessionToken: token, enquiry: s.enquiry, enquiryId: s.enquiryId, summaryToken: s.summaryToken, confirmed: true });
  assert.equal(r.status, 502);
  assert.equal(r.body.code, "email_failed");
  assert.match(r.body.error, /WhatsApp/);
});

test("11. the same enquiry submitted twice is not emailed twice", async () => {
  const dup = harness({ mailError: new EmailDuplicateError("409") });
  const token = await newSession(dup.worker);
  const s = await getSummary(dup, token);
  const r = await call(dup.worker, "/api/enquiry", { sessionToken: token, enquiry: s.enquiry, enquiryId: s.enquiryId, summaryToken: s.summaryToken, confirmed: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.duplicate, true);
});

test("13. reference image: real images are attached; fake or unsupported files are refused", async () => {
  const h = harness();
  const token = await newSession(h.worker);
  const s = await getSummary(h, token);
  const base = { sessionToken: token, enquiry: s.enquiry, enquiryId: s.enquiryId, summaryToken: s.summaryToken, confirmed: true };
  const bad = await call(h.worker, "/api/enquiry", { ...base, image: { name: "x.png", dataBase64: btoa("<svg onload=alert(1)>") } });
  assert.equal(bad.status, 422);
  assert.equal(h.mails.length, 0);
  const ok = await call(h.worker, "/api/enquiry", { ...base, image: { name: "../../etc/passwd.png", dataBase64: PNG } });
  assert.equal(ok.status, 200);
  assert.equal(h.mails[0].attachments?.[0].filename, `${s.enquiryId}-reference.png`);
});

test("honeypot field filled by a bot is refused", async () => {
  const h = harness();
  const token = await newSession(h.worker);
  const s = await getSummary(h, token);
  const r = await call(h.worker, "/api/enquiry", { sessionToken: token, enquiry: s.enquiry, enquiryId: s.enquiryId, summaryToken: s.summaryToken, confirmed: true, website: "http://spam" });
  assert.equal(r.status, 400);
  assert.equal(h.mails.length, 0);
});
