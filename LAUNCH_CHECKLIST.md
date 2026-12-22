# Trading Discipline & Pre-Market Log (Futures 3-Session Edition)

Zero-subscription starter stack: **GitHub** (repo + static hosting) → **Render Free** (Express API) → **Neon Free** (Postgres) → **Google Play Billing** (Android primary) + optional **Stripe** (web companion).

Supports **Prop Eval**, **Prop Funded**, and **Personal Futures** accounts across **US (New York 9:30 AM ET)**, **London (3:00 AM ET)**, and **Asia (7:00 PM ET)** sessions.

## 1. Connect GitHub → Neon → Render (Phone-Friendly Chrome Desktop Site)

On your Samsung Galaxy S25 Ultra, open **Chrome**, tap **⋮ → Desktop site** for each dashboard below:

1. **Create GitHub repo**: Sign in at `github.com`, tap **+ → New repository** (`trading-discipline-futures`). Upload `index.html`, `manifest.json`, `schema.sql`, `server.js`, `package.json`, and `.env.example`.
2. **Create Neon Postgres (Free)**: Go to `console.neon.tech`, create a project, open **SQL Editor**, paste the entire `schema.sql`, and tap **Run**. Copy the **Connection String** (`DATABASE_URL`).
3. **Deploy Render API (Free)**: Go to `dashboard.render.com`, tap **New + → Web Service**, connect your GitHub repo.
   - Runtime: **Node**
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance Type: **Free**
   - Under **Environment Variables**, add `DATABASE_URL` (from Neon) and optionally `AI_API_KEY`.
   - Deploy and confirm `https://<your-service>.onrender.com/health` returns `{"ok": true, "sessions": ["US", "London", "Asia"]}`.
4. **Host the frontend (`index.html`) for free**: In your GitHub repo, go to **Settings → Pages**, set Source to `main` branch (`/root`), and save. Paste your Render API URL inside **History → Cloud Sync Hook** once ready.

## 2. Package for Google Play Store (Android App Bundle `.aab`)

- **Option A — Trusted Web Activity (TWA via Bubblewrap CLI)** (lightest, ideal once hosted on GitHub Pages HTTPS):
  1. Ensure `manifest.json` + HTTPS icons (`192x192` and `512x512` PNG) are live on your GitHub Pages URL.
  2. Run `npm i -g @bubblewrap/cli && bubblewrap init --manifest=https://<your-site>/manifest.json`
  3. Build signed `.aab`: `bubblewrap build`
  4. Host `/.well-known/assetlinks.json` with your Play App Signing SHA-256 fingerprint.
- **Option B — Capacitor (offline embedded WebView)**:
  1. `npm init -y && npm i @capacitor/core @capacitor/cli @capacitor/android`
  2. Place `index.html` inside `www/` and run `npx cap init` → `npx cap add android` → `npx cap sync`
  3. Build release `.aab` in Android Studio (**Build → Generate Signed Bundle / APK**).

## 3. Google Play Billing Setup (Digital Subscriptions)

1. In **Google Play Console** (Chrome Desktop site), create your app and upload your first `.aab` to **Internal testing**.
2. Go to **Monetize → Products → Subscriptions** and create `pro_monthly` and `pro_annual`.
3. Link a Google Cloud service account under **Setup → API access** and save its JSON into Render's `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`.
4. Send `{ purchaseToken, productId, packageName }` to `POST /api/entitlements/verify-google-play`.
5. Keep digital subscriptions on Android exclusively on **Google Play Billing**; use **Stripe** only on the companion web browser checkout.

## 4. Optional Companion Web Subscription (Stripe)

1. Create `pro_monthly` and `pro_annual` recurring products in Stripe Dashboard.
2. Add a webhook pointing to `https://<your-service>.onrender.com/api/entitlements/stripe-webhook` for `checkout.session.completed`, `customer.subscription.updated`, and `customer.subscription.deleted`.
3. Save the signing secret into Render's `STRIPE_WEBHOOK_SECRET`. Both Google Play and Stripe upsert into the shared `entitlements` table in Neon Postgres.
