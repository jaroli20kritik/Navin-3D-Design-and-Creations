import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyEnquiry, type ChatTurn, type Enquiry } from "../../src/chatbot/contract.ts";
import { fallbackReply, matchProducts } from "../src/services/fallback.ts";
import { AiFailedError } from "../src/services/ai.ts";
import { call, harness, newSession } from "./helpers.ts";

/** Plays a conversation through the backup assistant; returns the last output and enquiry. */
function play(lines: string[]) {
  const history: ChatTurn[] = [];
  let enquiry: Enquiry = emptyEnquiry();
  let last = fallbackReply([{ role: "user", text: "hi" }], enquiry);
  for (const line of lines) {
    history.push({ role: "user", text: line });
    last = fallbackReply(history, enquiry);
    enquiry = last.enquiry;
    history.push({ role: "assistant", text: last.reply });
  }
  return { last, enquiry };
}

test("backup: product search by keywords, including Hindi words", () => {
  assert.ok(matchProducts("show me keychains").some((s) => s.includes("keychain")));
  assert.ok(matchProducts("ganpati murti").some((s) => s.includes("ganesha")));
  assert.ok(matchProducts("phone stand").some((s) => s.includes("phone-stand")));
  assert.deepEqual(matchProducts("asdfgh"), []);
});

test("backup: price questions never invent a price", () => {
  const { last } = play(["what is the price of name keychain?"]);
  assert.match(last.reply, /aren't listed/);
  assert.ok(!/₹\s?\d/.test(last.reply));
});

test("backup: listed product enquiry, with skips, an invalid email fixed, mobile declined, and a summary", () => {
  const { last, enquiry } = play([
    "I want to order the custom name keychain with my name",
    "Keychain with my name Rahul",
    "skip",
    "approx 5 cm",
    "black",
    "2",
    "not decided",
    "gift",
    "skip",
    "Udaipur",
    "Rahul Sharma",
    "rahul@gmail", // invalid → asked again
    "rahul@gmail.com",
    "no", // mobile declined
    "no",
  ]);
  assert.equal(enquiry.enquiryType, "customize_existing");
  assert.equal(enquiry.designRequirements, "Not specified");
  assert.equal(enquiry.budget, "Not decided");
  assert.equal(enquiry.email, "rahul@gmail.com");
  assert.equal(enquiry.mobileDeclined, true);
  assert.equal(last.readyForSummary, true);
});

test("backup: product not in our list is a quick request — what, name, WhatsApp — and the number can't be refused", () => {
  const a = play(["I want a Ram Darbar wall frame for my pooja room", "Rahul Sharma", "no"]);
  assert.equal(a.enquiry.enquiryType, "custom_new");
  assert.match(a.enquiry.description, /Ram Darbar/);
  assert.equal(a.enquiry.productName, "Ram Darbar wall frame for my pooja room");
  assert.equal(a.enquiry.mobileDeclined, false);
  assert.match(a.last.reply, /WhatsApp/);
  assert.equal(a.last.readyForSummary, false);
  const b = play(["I want a Ram Darbar wall frame for my pooja room", "Rahul Sharma", "98765 43210"]);
  assert.equal(b.last.readyForSummary, true);
  assert.equal(b.enquiry.email, "");
  const c = play(["custom order please", "Nameplate for my desk", "skip"]);
  assert.equal(c.enquiry.description, "Nameplate for my desk");
  assert.match(c.last.reply, /needed/);
});

test("backup: ordering a listed product starts an enquiry based on it; edits work", () => {
  const a = play(["I want to order the custom name keychain with my name"]);
  assert.equal(a.enquiry.baseProductSlug, "custom-name-keychain");
  assert.equal(a.enquiry.enquiryType, "customize_existing");
  const full = play(["I want to order the custom name keychain with my name", "Name Ravi", "skip", "skip", "red", "3", "skip", "skip", "skip", "Udaipur", "Ravi", "ravi@example.com", "9876543210", "no", "change quantity to 5"]);
  assert.equal(full.enquiry.quantity, "5");
  assert.equal(full.last.readyForSummary, true);
});

test("product request through the API is sent at once: email + WhatsApp alert to the owner", async () => {
  const h = harness();
  const token = await newSession(h.worker);
  const lines = ["I need a custom 3D printed drone body cover", "Ravi Kumar", "9876543210"];
  const history: ChatTurn[] = [];
  let enquiry = emptyEnquiry();
  let summary: any;
  let reply = "";
  for (const line of lines) {
    h.replies.push(new AiFailedError("gemini down"), new AiFailedError("gemini down"));
    history.push({ role: "user", text: line });
    const r = await call(h.worker, "/api/chat", { sessionToken: token, messages: history, enquiry, imageAttached: false });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    enquiry = r.body.enquiry;
    summary = r.body.summary;
    reply = r.body.reply;
    history.push({ role: "assistant", text: reply });
  }
  assert.ok(summary, "summary created by the backup assistant");
  assert.equal(summary.autoSend, true);
  assert.match(reply, /sending your requirement/);
  const sent = await call(h.worker, "/api/enquiry", { sessionToken: token, enquiry: summary.enquiry, enquiryId: summary.enquiryId, summaryToken: summary.summaryToken, confirmed: true });
  assert.equal(sent.status, 200);
  assert.equal(h.mails.length, 1);
  assert.match(h.mails[0].subject, /^Can we make this\?/);
  assert.equal(h.mails[0].replyTo, undefined);
  assert.equal(h.alerts.length, 1);
  assert.match(h.alerts[0], /New product request/);
  assert.match(h.alerts[0], /drone body cover/);
  assert.match(h.alerts[0], /wa\.me\/\d+/);
});

test("WhatsApp failure doesn't fail a product request (the email already went out)", async () => {
  const { createSummary } = await import("../src/services/enquiry.ts");
  const h = harness({ whatsappError: new Error("callmebot down") });
  const token = await newSession(h.worker);
  const e = { ...emptyEnquiry(), enquiryType: "custom_new" as const, productName: "Drone cover", description: "Cover for my drone", customerName: "Ravi", mobile: "+919876543210" };
  const s = await createSummary("x".repeat(40), e);
  const sent = await call(h.worker, "/api/enquiry", { sessionToken: token, enquiry: s.enquiry, enquiryId: s.enquiryId, summaryToken: s.summaryToken, confirmed: true });
  assert.equal(sent.status, 200);
  assert.equal(h.mails.length, 1);
});

test("listed-product enquiries keep the Confirm step and send no WhatsApp alert", async () => {
  const { completeEnquiry, out } = await import("./helpers.ts");
  const h = harness({ replies: [out({ reply: "Here's your summary.", intent: "customize_existing", enquiry: completeEnquiry(), readyForSummary: true })] });
  const token = await newSession(h.worker);
  const r = await call(h.worker, "/api/chat", { sessionToken: token, messages: [{ role: "user", text: "done" }], enquiry: emptyEnquiry(), imageAttached: false });
  assert.ok(r.body.summary);
  assert.equal(r.body.summary.autoSend, undefined);
  const s = r.body.summary;
  await call(h.worker, "/api/enquiry", { sessionToken: token, enquiry: s.enquiry, enquiryId: s.enquiryId, summaryToken: s.summaryToken, confirmed: true });
  assert.equal(h.mails.length, 1);
  assert.equal(h.alerts.length, 0);
});
