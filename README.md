# PixelMart — Backend API

I built this Express + MongoDB backend to power **PixelMart**, a multi-vendor digital product marketplace where independent creators can publish and sell templates, UI kits, source code, graphics, e-books, and presentation decks, while buyers can discover, purchase, and securely download what they need.

- **Live API:** [https://pixelmart-server-nu.vercel.app](https://pixelmart-server-nu.vercel.app)
- **Live Frontend:** [https://pixelmart-client-weld.vercel.app](https://pixelmart-client-weld.vercel.app)

---

## Why I Built It This Way

I structured the backend around a clean **modular pattern** (`src/modules/<feature>`) so every domain—users, products, orders, payments, reviews, analytics, admin moderation, and AI recommendations—stays isolated and easy to maintain.

### How Authentication & RBAC Work
- **Better Auth + MongoDB Adapter** (`src/config/auth.ts`): Handles email/password registration, login, Google OAuth, and HTTP-only session cookies. Role and block fields (`role`, `isBlocked`, `sellerVerified`) have `input: false`, so no one can self-assign `Admin` or `Seller` privileges during signup.
- **Express Verification Middleware** (`src/middleware/auth.middleware.ts`):
  - `verifyToken` extracts the session from incoming headers/cookies via `auth.api.getSession({ headers: fromNodeHeaders(req.headers) })`, then looks up the user directly in MongoDB to verify their authoritative `role` and `isBlocked` status. Missing/expired sessions return `401`, and blocked accounts return `403`.
  - `verifyAdmin`, `verifySeller`, and `verifyBuyer` enforce role checks and resource ownership on protected endpoints.

---

## Key Features

- **Server-Side Search, Filtering, Sorting & Pagination:** Full-text and regex search across names, descriptions, and tags, combined with category, price range, rating, and file-type filters, sorting, and pagination backed by MongoDB compound & text indexes.
- **MongoDB Aggregation Pipelines:** Buyer, Seller, and Admin dashboard metrics (monthly revenue, category distribution, user growth, 10% platform commission / 90% seller net earnings) are calculated in MongoDB rather than on the client.
- **Stripe Checkout & Verification:** Checkout sessions are created and verified on the server (`/api/payments/create-checkout-session` and `/api/payments/verify-session`) before orders are marked paid or downloads are unlocked.
- **Private Digital Asset Storage:** Uploaded product files are stored outside public routes (`uploads/private` locally, `os.tmpdir()` on Vercel), with only a `storageKey` saved in MongoDB. Downloads require a verified paid order.
- **AI Product Recommendation (`POST /api/ai/recommend`):** Uses Google's Gemini API (`gemini-3.8-flash` with `x-goog-api-key`) on the server to match natural-language user queries against approved marketplace products.
- **Extra Features:** Embedded user wishlist, coupon validation & usage limits, seller verification requests, and product version update notifications.

---

## Tech Stack & NPM Packages

- **Core:** `express`, `typescript`, `tsx`, `dotenv`
- **Database & Auth:** `mongodb`, `better-auth`
- **Payments & Uploads:** `stripe`, `multer`
- **Security, Validation & Logging:** `cors`, `helmet`, `morgan`, `zod`
- **Type Definitions:** `@types/express`, `@types/cors`, `@types/morgan`, `@types/multer`, `@types/node`

---

## Running Locally

1. Clone the repo and install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and add your `MONGODB_URI`, `BETTER_AUTH_SECRET`, `STRIPE_SECRET_KEY`, `GEMINI_API_KEY`, and optional Google OAuth credentials.
3. Seed sample users, categories, products, orders, payments, reviews, and coupons:
   ```bash
   npm run seed
   ```
4. Start the development server:
   ```bash
   npm run dev
   ```
