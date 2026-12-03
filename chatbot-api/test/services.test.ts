import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyEnquiry } from "../../src/chatbot/contract.ts";
import { cleanText, decodeBase64, detectImageType, isValidEmail, normaliseMobile, sanitiseEnquiry, validateEnquiry } from "../src/services/validation.ts";
import { createSummary, enquiryIdFor, verifySummary } from "../src/services/enquiry.ts";
import { signToken, verifyToken, corsHeaders } from "../src/services/security.ts";
import { renderEnquiryEmail, resendMailer, EmailDuplicateError, EmailFailedError } from "../src/services/email.ts";
import { buildContents, parseModelOutput, systemInstruction } from "../src/services/ai.ts";
import { productFacts } from "../src/services/knowledge.ts";
import { readConfig } from "../src/config.ts";
import { baseEnv, completeEnquiry } from "./helpers.ts";

const SECRET = "s".repeat(40);

test("email validation", () => {
  for (const ok of ["rahul@example.com", "a.b+c@sub.domain.in", "x_y@mail.co"]) assert.ok(isValidEmail(ok), ok);
  for (const bad of ["rahul@", "rahul@example", "@example.com", "rahul example@x.com", "a@b.c"]) assert.ok(!isValidEmail(bad), bad);
});

test("mobile validation accepts Indian formats and +country codes", () => {
  assert.equal(normaliseMobile("9876543210"), "+91 98765 43210");
  assert.equal(normaliseMobile("+91 98765-43210"), "+91 98765 43210");
  assert.equal(normaliseMobile("919876543210"), "+91 98765 43210");
  assert.equal(normaliseMobile("09876543210"), "+91 98765 43210");
  assert.equal(normaliseMobile("+44 7911 123456"), "+447911123456");
  for (const bad of ["12345", "5876543210", "98765 4321", "abcdefghij", "+91 12345 67890"]) assert.equal(normaliseMobile(bad), "", bad);
});

test("sanitising strips control and invisible characters, caps length, drops unknown keys", () => {
  assert.equal(cleanText("  Hi\u0000 there​  ", 50), "Hi there");
  assert.equal(cleanText("a".repeat(500), 80).length, 80);
  const e = sanitiseEnquiry({ customerName: "Ravi", evil: "x", enquiryType: "hack", mobileDeclined: "yes", email: "RAVI@X.COM" });
  assert.equal((e as unknown as Record<string, unknown>).evil, undefined);
  assert.equal(e.enquiryType, "");
  assert.equal(e.mobileDeclined, false);
  assert.equal(e.email, "ravi@x.com");
});

test("complete enquiry validates and normalises the mobile number", () => {
  const v = validateEnquiry(sanitiseEnquiry(completeEnquiry()));
  assert.ok(v.ok, JSON.stringify(v.problems));
  assert.equal(v.enquiry.mobile, "+91 98765 43210");
});

test("incomplete or invalid details are reported", () => {
  const v = validateEnquiry(sanitiseEnquiry(completeEnquiry({ email: "nope", quantity: "skip", budget: "", mobile: "" })));
  assert.ok(!v.ok);
  assert.match(v.problems.email ?? "", /valid email/);
  assert.equal(v.problems.quantity, "required");
  assert.match(v.problems.budget ?? "", /not asked/);
  assert.match(v.problems.mobile ?? "", /required/);
});

test("customer may decline the mobile number; skipped askable fields are accepted", () => {
  const v = validateEnquiry(sanitiseEnquiry(completeEnquiry({ mobile: "", mobileDeclined: true, budget: "Not decided", dimensions: "Not specified" })));
  assert.ok(v.ok, JSON.stringify(v.problems));
});

test("image type is detected from bytes, not the file name", () => {
  assert.deepEqual(detectImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])), { mime: "image/jpeg", ext: "jpg" });
  assert.deepEqual(detectImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), { mime: "image/png", ext: "png" });
  assert.equal(detectImageType(new TextEncoder().encode("<svg onload=alert(1)>")), null);
  assert.equal(detectImageType(new TextEncoder().encode("GIF89a......")), null);
  assert.equal(decodeBase64("not base64!!", 100), null);
  assert.equal(decodeBase64(btoa("x".repeat(200)), 100), null);
});

test("enquiry ID is stable for the same details and changes when details change", async () => {
  const d = new Date("2026-12-03T06:00:00Z");
  const a = await enquiryIdFor(completeEnquiry(), d);
  assert.match(a, /^N3D-20261203-[A-Z0-9]{6}$/);
  assert.equal(await enquiryIdFor(completeEnquiry(), d), a);
  assert.notEqual(await enquiryIdFor(completeEnquiry({ quantity: "3" }), d), a);
});

test("summary signature: valid only for the exact enquiry, ID and before expiry", async () => {
  const e = validateEnquiry(sanitiseEnquiry(completeEnquiry())).enquiry;
  const s = await createSummary(SECRET, e, new Date());
  assert.ok(await verifySummary(SECRET, e, s.enquiryId, s.summaryToken));
  assert.ok(!(await verifySummary(SECRET, { ...e, quantity: "200" }, s.enquiryId, s.summaryToken)), "edited after summary");
  assert.ok(!(await verifySummary(SECRET, e, "N3D-20990101-AAAAAA", s.summaryToken)), "different id");
  assert.ok(!(await verifySummary("y".repeat(40), e, s.enquiryId, s.summaryToken)), "different secret");
  assert.ok(!(await verifySummary(SECRET, e, s.enquiryId, s.summaryToken, Date.now() + 4 * 3600e3)), "expired");
});

test("tokens: tampering and purpose mix-ups are rejected", async () => {
  const t = await signToken(SECRET, "session", { sid: "a", exp: Date.now() + 1000 });
  assert.ok(await verifyToken(SECRET, "session", t));
  assert.equal(await verifyToken(SECRET, "summary", t), null);
  const [body, sig] = t.split(".");
  assert.equal(await verifyToken(SECRET, "session", `${body}x.${sig}`), null);
  assert.equal(await verifyToken(SECRET, "session", 123), null);
});

test("CORS only for the configured website origin", () => {
  const cfg = { allowedOrigins: ["https://jaroli20kritik.github.io"] };
  assert.ok(corsHeaders(cfg, "https://jaroli20kritik.github.io"));
  assert.equal(corsHeaders(cfg, "https://evil.example"), null);
  assert.equal(corsHeaders(cfg, null), null);
});

test("configuration: production requires the bot-check secret; secrets never default", () => {
  assert.throws(() => readConfig(baseEnv({ TURNSTILE_SECRET_KEY: "" })), /TURNSTILE_SECRET_KEY/);
  assert.throws(() => readConfig(baseEnv({ OWNER_EMAIL: "" })), /OWNER_EMAIL/);
  assert.throws(() => readConfig(baseEnv({ SIGNING_SECRET: "short" })), /SIGNING_SECRET/);
  assert.doesNotThrow(() => readConfig(baseEnv({ ENVIRONMENT: "development", TURNSTILE_SECRET_KEY: "" })));
  assert.equal(readConfig(baseEnv({ GEMINI_BASE_URL: "http://localhost:1" })).geminiBaseUrl, undefined, "mock URLs ignored in production");
});

test("email template escapes customer text and has all sections", () => {
  const e = validateEnquiry(sanitiseEnquiry(completeEnquiry({ description: `<script>alert("x")</script> & more` }))).enquiry;
  const { html, text } = renderEnquiryEmail(e, { enquiryId: "N3D-20261203-ABCDEF", submittedAt: new Date("2026-12-03T06:00:00Z"), business: { name: "Navin 3D Design and Creations", phone: "", websiteUrl: "https://x.test/" } });
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  for (const s of ["CUSTOMER INFORMATION", "PRODUCT REQUIREMENTS", "ADDITIONAL REQUIREMENTS", "REFERENCE IMAGE", "ENQUIRY STATUS: New", "N3D-20261203-ABCDEF", "3 December 2026"]) assert.ok(text.includes(s), s);
  assert.ok(html.includes("wa.me/919876543210"));
});

test("Resend mailer sends the right request and maps errors", async () => {
  let seen: { url: string; init: RequestInit } | undefined;
  const ok = resendMailer({ apiKey: "re_1", baseUrl: "https://api.resend.com", from: "A <a@x.com>", to: "o@x.com" }, (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
  }) as typeof fetch);
  assert.deepEqual(await ok({ subject: "S", html: "<p>h</p>", text: "t", replyTo: "c@x.com", idempotencyKey: "N3D-1", attachments: [{ filename: "a.jpg", contentBase64: "AAAA" }] }), { id: "em_1" });
  assert.equal(seen!.url, "https://api.resend.com/emails");
  const h = seen!.init.headers as Record<string, string>;
  assert.equal(h.Authorization, "Bearer re_1");
  assert.equal(h["Idempotency-Key"], "N3D-1");
  const b = JSON.parse(String(seen!.init.body));
  assert.deepEqual(b.to, ["o@x.com"]);
  assert.equal(b.reply_to, "c@x.com");
  assert.deepEqual(b.attachments, [{ filename: "a.jpg", content: "AAAA" }]);
  const mk = (status: number) => resendMailer({ apiKey: "k", baseUrl: "https://r", from: "f", to: "t" }, (async () => new Response("{}", { status })) as unknown as typeof fetch);
  await assert.rejects(mk(409)({ subject: "", html: "", text: "", idempotencyKey: "k" }), EmailDuplicateError);
  await assert.rejects(mk(500)({ subject: "", html: "", text: "", idempotencyKey: "k" }), EmailFailedError);
});

test("knowledge comes from the website data and never invents prices", () => {
  assert.ok(productFacts.length >= 20);
  const kc = productFacts.find((p) => p.slug === "custom-name-keychain")!;
  assert.ok(kc.customisable);
  assert.match(kc.price, /Not listed/);
  assert.match(kc.material, /Not listed/);
  const sys = systemInstruction();
  assert.ok(sys.includes("custom-name-keychain") && sys.includes("Never invent"));
});

test("conversation contents alternate roles and carry the enquiry state in the last user turn", () => {
  const c = buildContents(
    [{ role: "assistant", text: "Namaste!" }, { role: "user", text: "hi" }, { role: "user", text: "keychain chahiye" }],
    emptyEnquiry(),
    {},
    true,
  );
  assert.equal(c[0].role, "user");
  for (let i = 1; i < c.length; i++) assert.notEqual(c[i].role, c[i - 1].role);
  assert.match(c[c.length - 1].text, /REFERENCE_IMAGE_ATTACHED: yes/);
  assert.match(c[c.length - 1].text, /keychain chahiye/);
});

test("model output parsing tolerates code fences and rejects garbage", () => {
  assert.equal(parseModelOutput('```json\n{"reply":"Hi","intent":"weird","productSlugs":[1,"a"],"enquiry":{},"readyForSummary":"yes"}\n```').intent, "general");
  assert.throws(() => parseModelOutput("not json"));
  assert.throws(() => parseModelOutput('{"reply":""}'));
});
