# PixelMart — Server (Express + MongoDB + Better Auth)

Backend API for **PixelMart**, a multi-vendor digital product marketplace where independent creators sell website templates, UI kits, source code, graphics, e-books, and presentation templates.

## Live URL
- Production API URL: `https://pixelmart-server-nu.vercel.app`

## Key Features
- **Better Auth with MongoDB Adapter**: Email/password registration & login, optional Google OAuth, HTTP-only session cookies, and server-side RBAC (`Admin`, `Seller`, `Buyer`).
- **JWT / Session Verification & RBAC Middleware (`src/middleware/auth.middleware.ts`)**:
  - `verifyToken`: Extracts session from Better Auth (`auth.api.getSession({ headers: fromNodeHeaders(req.headers) })`), queries MongoDB `user` collection for authoritative `role` and `isBlocked` status, and rejects missing/invalid/expired tokens with `401` or blocked users with `403`.
  - `verifyAdmin`, `verifySeller`, `verifyBuyer`: Enforce role-based access control on protected endpoints and resource ownership checks.
- **Server-Side Search, Filtering, Sorting & Pagination**: Powered by MongoDB text/compound indexes.
- **MongoDB Aggregation Pipelines**: Dynamic analytics for Buyer, Seller, and Admin dashboards.
- **Stripe Payment Integration**: Server-initiated Checkout Sessions and server-verified payment confirmation.
- **AI Product Recommendation Endpoint (`POST /api/ai/recommend`)**: Uses Gemini API via backend environment variables (`GEMINI_API_KEY`) to match user queries against approved marketplace products.
- **Private Digital File Storage**: Files uploaded via Multer to `uploads/private/` with `storageKey` stored in MongoDB and gated behind verified purchase checks.

## NPM Packages Used
- `express`, `cors`, `helmet`, `morgan`, `dotenv`
- `mongodb`, `better-auth`
- `stripe`, `multer`, `zod`
- `typescript`, `tsx`, `@types/express`, `@types/cors`, `@types/multer`, `@types/node`

## Setup & Scripts
1. Copy `.env.example` to `.env` and fill in your `MONGODB_URI`, `BETTER_AUTH_SECRET`, `STRIPE_SECRET_KEY`, and `GEMINI_API_KEY`.
2. Run `npm run seed` to populate Admin (`admin@pixelmart.com` / `Admin@1234`), Sellers, Buyers, Categories, 13 Products, Orders, Payments, Reviews, and Coupons.
3. Run `npm run dev` for development or `npm run build && npm start` for production.
