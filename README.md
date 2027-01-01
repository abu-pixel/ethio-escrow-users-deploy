# Ethio-Escrow — Users App (Phone & Laptop Only · No Web Version)

This folder is the **Users App**. It is built for **Escrow** (international deals, milestones & fee splitting), **My Deals**, **Wallet**, **Exchange** (optional digital asset desk with 10 USDT offer minimum), and **Help**. It runs on mobile (Android/iOS), PC desktop app (PWA/Electron), and as an installable PC browser extension (`extension/`).

There is **no website version**. If someone opens your link in a normal browser (Chrome or Safari), they only see a **Download the App** screen and cannot sign up or use the service. The server also blocks normal web browsers (`HTTP 403`).

The Admin app is kept completely separate in the `ethio-escrow-admin` repo (`/admin` and `/api/admin/*` return `404` here).

> **Lost your phone?** Users never lose their money or account. Sign in on a new phone, open **My Account & Banks**, tap **Lost your old phone? Move your account to this device**, enter your password, and the old phone is signed out right away. Admin can also click **Reset Phone Lock (Lost Phone)** in 1 tap.

---

## 1. Fastest Way to Test on Your Phone (No Errors)

**Android Phone with USB cable (Best & Easiest):**
1. Start the app on your laptop:
   ```bash
   npm install
   npm run dev
   ```
2. Plug in your Android phone (with USB Debugging turned on) and run:
   ```bash
   adb reverse tcp:3000 tcp:3000
   ```
3. Open **Chrome** on your phone and go to `http://localhost:3000`.
4. Tap **Install App** and open **EthioEscrow** from your home screen.

**iPhone / iPad:**
1. Open your HTTPS app link in **Safari**.
2. Tap **Share** -> **Add to Home Screen**.
3. Open **EthioEscrow** from your home screen.

**Laptop Desktop Window (No Browser):**
```bash
npm run dev
# In a second terminal:
npm run desktop:run
```

---

## 2. How to Push This Repo to GitHub (Separate From Admin)

Run these commands **inside this folder only**:
```bash
git init
git add .
git commit -m "Ethio-Escrow Users App"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/ethio-escrow-users.git
git push -u origin main
```

---

## 3. How to Connect This App With Your Admin App

Put the **exact same two values** in both `ethio-escrow-users` and `ethio-escrow-admin` (`.env` file or hosting settings):
1. `ETHIO_ESCROW_JWT_SECRET` (same long random secret, at least 32 characters)
2. **Either** `DATABASE_URL` (same Postgres database URL) **or** `ETHIO_ESCROW_DATA_DIR` (same shared folder path).

---

## 4. Built-In One-Person Lock &amp; Scam Protection

- **One Person = One Account Only:** Blocks fake/temp emails, email dot/plus tricks (`a.b+1@gmail.com`), phone format tricks (`0911...` vs `+251911...`), duplicate phones/laptops (Device Key + Hardware Device DNA), duplicate Telebirr/bank numbers, duplicate crypto wallets, and duplicate ID documents.
- **Anti-Scam Shield:** Crypto locks first, sellers must tick a bank-app confirmation box before releasing (checked on the server too), receipt numbers are stripped and checked for reuse, chat warns against Telegram/WhatsApp/"release first" scams, same-person trades are blocked, and crypto addresses are scan/paste only.
- **Flexible, transparent fees:** Both the in-app trade/transfer fee and the external withdrawal fee (+ network gas) are **configurable anytime inside Admin** (0%–25%) and shown clearly before confirming. Incoming deposits are **0%**.
- **Built-in Self-Service Help:** Open **Help -> Quick Fix & Help** for a live health check, lost-phone recovery steps, searchable plain-English answers, and a 10-second safe trade checklist.

---

## 5. How to Add a New Feature in 5 Minutes

- **New Screen / Tab:** Create `src/components/MyFeatureView.tsx`, add **1 entry** to `src/features/registry.ts`, and render it in `src/App.tsx`.
- **New Backend API:** Create `src/server/features/myFeature.ts` and add **1 line** to `src/server/features/index.ts`.

---

## 6. Build for App Stores (Play Store, iPhone, Amazon, Samsung, Huawei)

```bash
npm run mobile:sync
npx @capacitor/cli add android
npx @capacitor/cli sync android
npx @capacitor/cli open android
```
Before building for stores, set `VITE_API_BASE_URL=https://your-api-domain.com` so the phone app knows where your server lives.
