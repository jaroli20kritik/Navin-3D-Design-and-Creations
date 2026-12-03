# Navin 3D — AI Customer Assistant (chatbot server)

This folder is the **server** for the website's AI chatbot. GitHub Pages can only host static files, so the chatbot's brain and email sending run here, on **Cloudflare Workers** (free plan).

```
Website (GitHub Pages)                         Cloudflare Worker (this folder)                 Services
src/chatbot/ ── chat window ──► POST /api/session ─► Turnstile bot check ─────────────────► Cloudflare Turnstile
                                POST /api/chat ────► AI conversation + product knowledge ─► Google Gemini (free tier)
                                POST /api/enquiry ─► validate + signed-summary check ─────► Resend → owner's inbox
```

- **The product knowledge comes from the website itself.** The server reads `src/data/products.ts`, `src/data/categories.ts` and `src/config/site.ts` when it is deployed.
- **Secrets live only in Cloudflare and GitHub Secrets**, never in the website or this repository: the Gemini key, the Resend key, the owner's email, the Turnstile secret and the signing secret.

## How an enquiry works

1. **The customer chats.** Gemini answers, using only your product data. It collects the enquiry details one question at a time.
2. **The server checks every detail itself.** Name, email format, Indian or international mobile, quantity, required fields. Only when everything is valid does it return a **summary signed with the server's secret**.
3. **The customer reviews the summary** and presses **Confirm & Submit**, or **Edit Details** to change something in the chat.
4. **The server checks the submission again before sending.** It checks that:
   - the session is valid,
   - `confirmed === true`,
   - the signature matches these exact details (anything changed in the browser is refused),
   - every field is still valid,
   - any image really is a JPG, PNG or WebP under 5 MB.
5. **One email goes to you through Resend.** The enquiry ID (for example `N3D-20261203-KU3VJY`) comes from the details themselves and is used as Resend's duplicate-protection key, so the same enquiry is never emailed twice.

## Products that aren't in the list (product requests)

When a customer asks for something you don't list, the assistant asks only **what they need, their name and their WhatsApp number**. The request then goes to you **at once**, with no Confirm button:
- **by email:** subject "Can we make this? New product request – …", with any photo they attached;
- **on WhatsApp:** a short alert on your own number, if WhatsApp alerts are set up (below).

You then tell the customer on WhatsApp whether you can make it.

### WhatsApp alerts (optional, free, about 2 minutes)
They use **CallMeBot**, a free service for sending WhatsApp messages to your own number.
1. Open https://www.callmebot.com/blog/free-api-whatsapp-messages/ and follow **"How to get the API key"**: save their WhatsApp number in your phone's contacts and send it the activation message shown on that page.
2. You'll get a WhatsApp reply with your **apikey**.
3. In GitHub go to **Settings → Secrets and variables → Actions → New repository secret** and add:
   - `OWNER_WHATSAPP`: your WhatsApp number, for example `916375411047` (country code, no `+`);
   - `CALLMEBOT_API_KEY`: the apikey from step 2.
4. Run **Actions → Deploy chatbot API → Run workflow**.
5. Check `<server address>/health?check=ai`. It should show `"WHATSAPP_ALERTS":true`.

Without these two secrets, product requests are still emailed. If a WhatsApp alert fails, the email has already gone out, so nothing is lost.

## Protection

- **Bot check:** Cloudflare Turnstile, invisible to most visitors, before a chat session starts. It is required in production.
- **Rate limits per visitor:** 6 sessions, 30 messages and 4 enquiries per minute (`wrangler.toml`).
- **Origin check:** only `https://jaroli20kritik.github.io` may call the API (`ALLOWED_ORIGINS`).
- **Input checks:** size limits, cleaning of all text, a hidden honeypot field, and HTML-escaping in the email.
- **Logs:** they record only event names and enquiry IDs, never customer details.

---

## One-time setup (about 30 minutes)

### 1. Google Gemini API key (free)
1. Go to https://aistudio.google.com/apikey and sign in with your Google account.
2. Click **Create API key** and copy it. This is `GEMINI_API_KEY`.
3. On the free tier, Google may use the chats to improve its products. The chat window's privacy note already tells customers their messages are processed by Google Gemini.

### 2. Resend for email (free: 3,000 emails a month)
1. Sign up at https://resend.com **using the email address that should receive enquiries**.
2. Go to **API Keys → Create API key** and choose permission **Sending access**. This is `RESEND_API_KEY`.
3. Until you verify your own domain, emails come from `onboarding@resend.dev` and can only go to the address you signed up with. That's fine here, because enquiries only go to you.
4. `OWNER_EMAIL` is that same address.

### 3. Cloudflare (free)
1. Sign up at https://dash.cloudflare.com.
2. **Turnstile:**
   - Go to **Turnstile → Add widget**.
   - Name it `Navin 3D chatbot` and add the hostname `jaroli20kritik.github.io`.
   - Choose widget mode **Managed**.
   - Copy the **Site key**, which is public (the GitHub variable `TURNSTILE_SITE_KEY`), and the **Secret key** (`TURNSTILE_SECRET_KEY`).
3. **API token:**
   - Go to **My Profile → API Tokens → Create Token** and use the **Edit Cloudflare Workers** template.
   - Copy the token. This is `CLOUDFLARE_API_TOKEN`.
4. **Account ID:** it's shown on the right side of the **Workers & Pages** overview. This is `CLOUDFLARE_ACCOUNT_ID`.

### 4. A signing secret
Any random text of 32 or more characters, for example from https://www.random.org/strings/, or by mashing the keyboard. This is `SIGNING_SECRET`.

### 5. Add everything to GitHub
In the repository go to **Settings → Secrets and variables → Actions**.

**Secrets** tab, then **New repository secret** for each:

| Name | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | from step 3 |
| `CLOUDFLARE_ACCOUNT_ID` | from step 3 |
| `GEMINI_API_KEY` | from step 1 |
| `RESEND_API_KEY` | from step 2 |
| `OWNER_EMAIL` | your enquiry email |
| `TURNSTILE_SECRET_KEY` | from step 3 |
| `SIGNING_SECRET` | from step 4 |

### 6. Deploy the server
1. Go to **Actions → Deploy chatbot API → Run workflow**.
2. When it finishes, open the run's **Deploy to Cloudflare Workers** step. It shows the server address, for example `https://navin3d-chatbot-api.<your-name>.workers.dev`.
3. Open `<that address>/health` in a browser. It should show `{"ok":true,...}`.

### 7. Switch the chatbot on in the website
Go to **Settings → Secrets and variables → Actions → Variables** tab and add two variables:

| Name | Value |
|---|---|
| `CHAT_API_URL` | the address from step 6, with no `/` at the end |
| `TURNSTILE_SITE_KEY` | the Turnstile **Site key** |

Then run **Actions → Deploy Navin 3D website → Run workflow**. The chat button appears at the bottom-right of every page, and the WhatsApp button moves just above it.

**To switch the chatbot off,** delete the `CHAT_API_URL` variable and run the website workflow again.

---

## Settings

**Plain settings** live in `wrangler.toml` under `[vars]`:

| Name | What |
|---|---|
| `ALLOWED_ORIGINS` | websites allowed to use the API, comma separated |
| `GEMINI_MODEL` | Gemini model, default `gemini-3.5-flash-lite` (fast and usually available on the free tier). Other Flash models are tried automatically if it fails. |
| `EMAIL_FROM` | sender name and address, default `Navin 3D Website <onboarding@resend.dev>`. After verifying a domain in Resend, use e.g. `Navin 3D <enquiries@yourdomain.in>`. |
| `BUSINESS_NAME`, `BUSINESS_PHONE`, `WEBSITE_URL` | used in the email |

**Secrets** (GitHub Secrets, copied to Cloudflare by the workflow): `GEMINI_API_KEY`, `RESEND_API_KEY`, `OWNER_EMAIL`, `TURNSTILE_SECRET_KEY`, `SIGNING_SECRET`, and optionally `OWNER_WHATSAPP` and `CALLMEBOT_API_KEY` (WhatsApp alerts).

**Changing the enquiry email:** update the `OWNER_EMAIL` secret in GitHub and re-run **Deploy chatbot API**. With `onboarding@resend.dev`, the new address must be the one you signed up to Resend with. Otherwise, verify a domain in Resend first.

## Updating product knowledge

**There is nothing extra to do.** When you add or change a product in `src/data/products.ts` and push, the **Deploy chatbot API** workflow runs automatically, and the assistant knows about the change.

- **Prices:** fill the product's `price` (for example `"₹299"`) and the assistant will quote it. While it's empty, the assistant says "price on request" and offers to collect an enquiry.
- **Material, size and availability:** you can add `material: "PLA"`, `dimensions: "8 × 5 cm"` or `availability: "Made to order"` to any product in `products.ts`. The assistant uses them automatically. Without them, it says the team will confirm.

## Working on it locally

```bash
cd chatbot-api
npm install
cp .dev.vars.example .dev.vars   # fill in real keys; leave TURNSTILE_SECRET_KEY empty for local use
npm test                         # 47 automated tests (no keys needed)
npm run dev                      # server on http://localhost:8787
npm run check:live               # real Gemini conversation checks (needs GEMINI_API_KEY; sends no email)
```

To run the website against your local server: `VITE_CHAT_API_URL=http://localhost:8787 npm run dev` in the project root.

## Limits of the free tiers

- **Gemini's free tier has per-minute and per-day request limits.** If Gemini is busy, out of quota or the key doesn't work, a **backup assistant** (no AI, `src/services/fallback.ts`) answers instead: it finds products by keyword and still collects and emails enquiries. Customers never see an error.
- **Self-check:** open `<server address>/health?check=ai` in a browser. It shows which settings are present (never their values), the key type (`AIza…` AI Studio or `AQ.…` Vertex express) and whether each Gemini model answers.
- **Resend free:** 3,000 emails a month and 100 a day.
- **Cloudflare Workers free:** 100,000 requests a day.
