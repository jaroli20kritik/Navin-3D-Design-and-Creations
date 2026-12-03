/**
 * Backup assistant — used automatically when Gemini is unavailable (no
 * quota, key problem, outage). No AI: it matches products from the website
 * data by keywords and collects the enquiry one question at a time, so
 * customers can always browse and submit enquiries.
 */
import { emptyEnquiry, type ChatTurn, type Enquiry, type Intent, type TextField } from "../../../src/chatbot/contract.ts";
import { businessFacts, productFacts } from "./knowledge.ts";
import type { ModelOutput } from "./ai.ts";
import { isSkipValue, isValidEmail, normaliseMobile, validateEnquiry } from "./validation.ts";

/** Order in which details are asked. */
const ORDER: TextField[] = [
  "productName",
  "description",
  "designRequirements",
  "dimensions",
  "colour",
  "quantity",
  "budget",
  "purpose",
  "deliveryDate",
  "deliveryCity",
  "customerName",
  "email",
  "mobile",
  "additionalInstructions",
];

const QUESTION: Record<string, string> = {
  productName: "What product would you like? (for example: name keychain, idol, phone stand)",
  description: "Please describe what you have in mind — what it is for and how it should look.",
  designRequirements: "Any design details — text/name to print, shape or style? (type **skip** if none)",
  dimensions: "Roughly what size do you need? Approximate is fine (type **skip** if not sure).",
  colour: "Which colour(s) would you like? (type **skip** if not decided)",
  quantity: "How many pieces do you need?",
  budget: "Do you have a budget in mind? You can say **not decided**.",
  purpose: "What is it for — gift, decoration, personal use or business? (type **skip** to skip)",
  deliveryDate: "By when do you need it? (type **skip** if no fixed date)",
  deliveryCity: "Which city should we deliver to?",
  customerName: "May I have your name?",
  email: "What's your email address? Our team will send the quote there.",
  mobile: "Your mobile / WhatsApp number? It's the quickest way for us to reply. (type **no** if you'd rather not share)",
  additionalInstructions: "Anything else we should know? (type **no** if that's all)",
};

/** Product requests (not in our list): just these, then it's sent to the owner. */
const QUICK_ORDER: TextField[] = ["description", "customerName", "mobile"];
const QUICK_QUESTION: Record<string, string> = {
  description: "Please describe what you need — what it is, and any size, colour or quantity you have in mind. You can also attach a photo with the 📎 button.",
  customerName: "Thanks! May I have your name?",
  mobile: "And your WhatsApp / mobile number? Our team will tell you there whether we can make it.",
};
const ask = (e: Enquiry, f: TextField) => (e.enquiryType === "custom_new" ? QUICK_QUESTION[f] : undefined) ?? QUESTION[f];

/** "I want a Ram Darbar frame, 12 inch" → "Ram Darbar frame" (a short product name). */
function shortName(msg: string): string {
  const core = msg
    .replace(/^\s*(hi|hello|hey|namaste)?[\s,!.]*/i, "")
    .replace(/^(i|we)\s+(want|need|would like|am looking for|are looking for)\s+(to\s+(order|make|get)\s+)?/i, "")
    .replace(/^(can you|could you|do you)\s+(make|print|design)\s+/i, "")
    .replace(/^(a|an|the|some)\s+/i, "")
    .split(/[,.;!?\n]/)[0]
    .trim();
  const name = core || msg.trim();
  const short = name.length > 60 ? `${name.slice(0, 57).trim()}…` : name;
  return short.charAt(0).toUpperCase() + short.slice(1);
}

const ASKABLE = new Set<TextField>(["designRequirements", "dimensions", "colour", "budget", "purpose", "deliveryDate", "additionalInstructions"]);

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
const STOP = new Set(
  ("a an the i me my we you your our is are do does can could will would please show want need some any for of to in on with and or have has " +
    "kya ki ka ke hai ho aap mujhe chahiye " +
    // generic shop words that appear in many product names — never a product match on their own
    "custom customs customise customize customised customized personalised personalized order orders product products design designs make made " +
    "bana banao banwana enquiry inquiry quote price prices cost rate kitna buy new").split(" "),
);

/** Up to 3 listed products matching the customer's words. */
export function matchProducts(text: string): string[] {
  // The full product name typed by the customer wins outright.
  const full = norm(text);
  const exact = productFacts.filter((p) => full.includes(norm(p.name)));
  if (exact.length) return exact.sort((a, b) => b.name.length - a.name.length).slice(0, 1).map((p) => p.slug);
  const words = norm(text).split(" ").filter((w) => w.length > 2 && !STOP.has(w));
  if (!words.length) return [];
  const syn: Record<string, string> = { murti: "idol", murtis: "idol", ganpati: "ganesha", ganesh: "ganesha", krishna: "krishna", keychains: "keychain", keyring: "keychain", stands: "stand", planters: "planter", gamla: "planter", naam: "name" };
  const q = words.map((w) => syn[w] ?? w.replace(/s$/, ""));
  const scored = productFacts
    .map((p) => {
      const name = norm(p.name);
      const hay = norm(`${p.name} ${p.categories.join(" ")} ${p.summary}`);
      let score = 0;
      for (const w of q) {
        if (name.includes(w)) score += 3;
        else if (hay.includes(w)) score += 1;
      }
      return { slug: p.slug, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return [];
  const top = scored[0].score;
  return scored.filter((x) => x.score >= Math.max(2, top - 1)).slice(0, 3).map((x) => x.slug);
}

const WANT = /\b(order|enquir|inquir|quote|custom|customi[sz]|personali[sz]|make|bana|banwa|chahiye|want|need|buy|book|kharid)/i;
const GREETING = /^(hi|hello|hey|namaste|namaskar|hii+|good (morning|afternoon|evening)|khamma ghani)\b/i;
const HOW_ORDER = /(how|kaise).*(order|buy|purchase|kharid)|place an order|delivery|shipping|payment|contact|address|location|kahan/i;
const EDIT = /\b(edit|change|update|modify|badal|correct)\b/i;

const ALIASES: Record<string, TextField> = {
  qty: "quantity", quantity: "quantity", pieces: "quantity",
  colour: "colour", color: "colour", rang: "colour",
  size: "dimensions", dimensions: "dimensions", dimension: "dimensions",
  budget: "budget", price: "budget",
  city: "deliveryCity", location: "deliveryCity", delivery: "deliveryCity",
  date: "deliveryDate", deadline: "deliveryDate",
  name: "customerName", email: "email", mail: "email",
  mobile: "mobile", phone: "mobile", whatsapp: "mobile", number: "mobile",
  description: "description", design: "designRequirements", purpose: "purpose",
  product: "productName", notes: "additionalInstructions", instructions: "additionalInstructions",
};

const nextMissing = (e: Enquiry): TextField | undefined =>
  e.enquiryType === "custom_new" ? QUICK_ORDER.find((f) => !e[f]) : ORDER.find((f) => !e[f] && !(f === "mobile" && e.mobileDeclined));

function out(reply: string, intent: Intent, enquiry: Enquiry, productSlugs: string[] = [], readyForSummary = false): ModelOutput {
  return { reply, intent, enquiry, productSlugs, readyForSummary };
}

function productList(slugs: string[]): string {
  return slugs.map((s) => `- **${productFacts.find((p) => p.slug === s)!.name}**`).join("\n");
}

/** Next step of the conversation without AI. */
export function fallbackReply(history: ChatTurn[], current: Enquiry): ModelOutput {
  const msg = (history[history.length - 1]?.text ?? "").trim();
  const e: Enquiry = { ...emptyEnquiry(), ...current };

  /* ---------- An enquiry is in progress ---------- */
  if (e.enquiryType) {
    const missing = nextMissing(e);
    const done = /^(yes|ok|okay|haan|ha|ji|done|confirm|submit|send|no|nahi|that'?s all|nothing( else)?|show (my )?summary|summary)\b/i;
    if (!missing && done.test(msg.trim()) && validateEnquiry(e).ok) {
      return out("Here's your enquiry summary — please review it and press **Confirm & Submit**, or **Edit Details** to change anything.", e.enquiryType, e, [], true);
    }

    // Edits after (or during) the enquiry: "quantity 5", "change colour to blue"
    if (EDIT.test(msg) || (!missing && /\w/.test(msg))) {
      const m = norm(msg).match(/(?:change|update|edit|make)?\s*(?:the\s+)?(\w+)\s+(?:to|=|is|:)?\s*(.+)$/);
      const field = m ? ALIASES[m[1]] : undefined;
      if (field && m && m[2] && !/^(details?|it)$/.test(m[2])) {
        const raw = msg.slice(msg.toLowerCase().lastIndexOf(m[2].split(" ")[0])).trim() || m[2];
        if (field === "mobile") {
          e.mobile = raw;
          e.mobileDeclined = false;
        } else e[field] = raw;
      } else if (EDIT.test(msg) || !missing) {
        return out("Sure — what would you like to change? Type the detail and the new value, for example **quantity 5**, **colour blue** or **city Jaipur**.", e.enquiryType, e);
      }
    } else if (missing) {
      const skip = isSkipValue(msg);
      if (missing === "mobile" && e.enquiryType === "custom_new" && (skip || /don'?t|not share|rather not|nahi/i.test(msg))) {
        return out("Our team replies to product requests on WhatsApp, so we need a number to tell you whether we can make it. Please type your 10-digit mobile number.", e.enquiryType, e);
      } else if (missing === "mobile" && (skip || /don'?t|not share|rather not|nahi/i.test(msg))) {
        e.mobileDeclined = true;
      } else if (skip && ASKABLE.has(missing)) {
        e[missing] = missing === "budget" ? "Not decided" : "Not specified";
      } else if (skip) {
        return out(`This one is needed for your enquiry. ${ask(e, missing)}`, e.enquiryType, e);
      } else if (missing === "email" && !isValidEmail(msg.toLowerCase())) {
        return out("That email doesn't look complete. Could you type it again? (for example name@gmail.com)", e.enquiryType, e);
      } else if (missing === "mobile" && !normaliseMobile(msg)) {
        return out("That number doesn't look right. Please type a 10-digit mobile number, or **no** if you'd rather not share it.", e.enquiryType, e);
      } else {
        e[missing] = msg;
        if (missing === "description" && !e.productName) e.productName = shortName(msg);
      }
    }

    const next = nextMissing(e);
    if (next) return out(ask(e, next), e.enquiryType, e);
    const v = validateEnquiry(e);
    if (!v.ok) {
      const bad = Object.keys(v.problems)[0] as TextField;
      if (bad && QUESTION[bad]) {
        e[bad] = "";
        return out(`Let's fix one detail. ${ask(e, bad)}`, e.enquiryType, e);
      }
    }
    return out("Thank you! Here's a summary of your enquiry — please review it and press **Confirm & Submit**, or **Edit Details** to change anything.", e.enquiryType, e, [], true);
  }

  /* ---------- No enquiry yet ---------- */
  const slugs = matchProducts(msg);

  if (WANT.test(msg) && !/price|kitna|cost|rate/i.test(msg)) {
    const base = slugs.length === 1 ? productFacts.find((p) => p.slug === slugs[0]) : undefined;
    const isCustomise = !!base && /custom|personali|name|naam|colou?r|rang|change|my /i.test(msg);
    e.enquiryType = base ? (isCustomise ? "customize_existing" : "existing_product") : "custom_new";
    if (!base) {
      // "I want a Hanuman idol for my car dashboard" already says what they need.
      const meaningful = norm(msg).split(" ").filter((w) => w.length > 2 && !STOP.has(w) && !WANT.test(w));
      if (meaningful.length >= 2) {
        e.description = msg;
        e.productName = shortName(msg);
      }
    }
    if (base) {
      e.baseProductSlug = base.slug;
      e.productName = base.name;
      e.category = base.categories[0] ?? "";
    }
    const intro = base
      ? `Great choice — the **${base.name}**${base.customisable ? ` can be customised (${base.customisationOptions.join("; ") || "details on request"})` : ""}. I'll take a few details so our team can send you a quote.`
      : "We don't have that in our list yet — but we can check if we can make it for you! I'll send your requirement straight to our team.";
    return out(`${intro}\n\n${ask(e, nextMissing(e)!)}`, e.enquiryType, e, base ? [base.slug] : []);
  }

  if (slugs.length) {
    const priced = slugs.map((s) => productFacts.find((p) => p.slug === s)!).filter((p) => !p.price.startsWith("Not listed"));
    const priceLine = priced.length ? `Listed prices: ${priced.map((p) => `${p.name} ${p.price.replace(" (listed price)", "")}`).join(", ")}.` : "Prices aren't listed on the website — our team quotes them on request.";
    return out(`Here's what we have:\n${productList(slugs)}\n\n${priceLine} Would you like to order or customise one? Type **order** and the product name, or ask me anything about it.`, "existing_product", e, slugs);
  }

  if (HOW_ORDER.test(msg)) {
    return out(
      `Ordering is simple: tell me what you'd like here (type **order**), or message us on WhatsApp ${businessFacts.phone}${businessFacts.email ? ` or email ${businessFacts.email}` : ""}. Our team then confirms price, colours and delivery. We're in ${businessFacts.location}; retail, bulk and custom orders are welcome.`,
      "general",
      e,
    );
  }

  if (GREETING.test(msg)) {
    return out("Namaste! 🙏 I can show you our products (try **keychains**, **idols** or **planters**) or take an enquiry for a custom design (type **custom order**). What are you looking for?", "smalltalk", e);
  }

  return out(
    `I can help you find a product — try words like **keychain**, **Ganesha idol**, **phone stand** or **planter** — or type **custom order** to request your own design. You can also WhatsApp us on ${businessFacts.phone}.`,
    "general",
    e,
  );
}
