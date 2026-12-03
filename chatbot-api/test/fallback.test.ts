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

test("backup: full custom enquiry, with skips, an invalid email fixed, and a summary", () => {
  const { last, enquiry } = play([
    "I want a custom order",
    "Car dashboard phone holder",
    "Clips on the AC vent",
    "skip",
    "approx 10 cm",
    "black",
    "2",
    "not decided",
    "gift",
    "skip",
    "Udaipur",
    "Rahul Sharma",
    "rahul@gmail", // invalid → asked again
    "rahul@gmail.com",
    "98765 43210",
    "no",
  ]);
  assert.equal(enquiry.enquiryType, "custom_new");
  assert.equal(enquiry.designRequirements, "Not specified");
  assert.equal(enquiry.budget, "Not decided");
  assert.equal(enquiry.email, "rahul@gmail.com");
  assert.equal(last.readyForSummary, true);
});

test("backup: required field can't be skipped; mobile can be declined", () => {
  const a = play(["custom order please", "Nameplate", "skip"]);
  assert.match(a.last.reply, /needed/);
  const b = play(["custom order please", "Nameplate", "desk nameplate", "skip", "skip", "skip", "1", "skip", "skip", "skip", "Jaipur", "Asha", "asha@example.com", "no", "no"]);
  assert.equal(b.enquiry.mobileDeclined, true);
  assert.equal(b.last.readyForSummary, true);
});

test("backup: ordering a listed product starts an enquiry based on it; edits work", () => {
  const a = play(["I want to order the custom name keychain with my name"]);
  assert.equal(a.enquiry.baseProductSlug, "custom-name-keychain");
  assert.equal(a.enquiry.enquiryType, "customize_existing");
  const full = play(["custom order", "Box", "gift box", "skip", "skip", "red", "3", "skip", "skip", "skip", "Udaipur", "Ravi", "ravi@example.com", "9876543210", "no", "change quantity to 5"]);
  assert.equal(full.enquiry.quantity, "5");
  assert.equal(full.last.readyForSummary, true);
});

test("backup conversation through the API reaches a signed summary and can be submitted", async () => {
  const h = harness();
  const token = await newSession(h.worker);
  const lines = ["custom order", "Box", "gift box", "skip", "skip", "red", "3", "skip", "skip", "skip", "Udaipur", "Ravi", "ravi@example.com", "9876543210", "no"];
  const history: ChatTurn[] = [];
  let enquiry = emptyEnquiry();
  let summary: any;
  for (const line of lines) {
    h.replies.push(new AiFailedError("gemini down"), new AiFailedError("gemini down"));
    history.push({ role: "user", text: line });
    const r = await call(h.worker, "/api/chat", { sessionToken: token, messages: history, enquiry, imageAttached: false });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    enquiry = r.body.enquiry;
    summary = r.body.summary;
    history.push({ role: "assistant", text: r.body.reply });
  }
  assert.ok(summary, "summary created by the backup assistant");
  const sent = await call(h.worker, "/api/enquiry", { sessionToken: token, enquiry: summary.enquiry, enquiryId: summary.enquiryId, summaryToken: summary.summaryToken, confirmed: true });
  assert.equal(sent.status, 200);
  assert.equal(h.mails.length, 1);
});
