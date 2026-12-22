# CaterPro — Backend API Server

Express.js + TypeScript + MongoDB + BetterAuth + SSLCommerz + Gemini AI backend for the **CaterPro Catering Service Management Platform**.

- **Live URL:** _Add deployed server URL here_

## Key Features
- **BetterAuth + MongoDB Adapter + JWT Plugin:** Email/password & Google OAuth, `customer` default role (`input: false` on role fields), Ed25519 JWKS cryptographic JWT verification on Express, role-based middleware (`requireAuth`, `requireRole`), and strict resource ownership checks.
- **Fixed Pricing & Backend Calculation:** Computes `totalAmount = package.pricePerPerson * guestCount` strictly from MongoDB.
- **Pay After Service Completion (SSLCommerz):** Full single-transaction payment allowed only after booking status reaches `completed`. Server-side validation API & IPN verification update payment status; unique partial index guarantees no duplicate paid transactions.
- **Embedded Menu Items & Safe Package Deletion:** Menu items are stored directly inside each package. Packages with historical bookings are soft-archived rather than hard-deleted.
- **Challenge 1 (Catalog Querying):** `GET /api/packages` supports backend `search`, `category`, `minPrice`, `maxPrice`, `sort`, `page`, and `limit`.
- **Challenge 3 (MongoDB Aggregations):** Analytics endpoints for Customer, Manager, and Admin dashboards run entirely via MongoDB aggregation pipelines.
- **CaterPro AI Assistant:** `POST /api/ai/chat` queries active packages and categories from MongoDB before prompting Gemini (`GEMINI_API_KEY` stays strictly server-side).

## Setup Instructions
1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in MongoDB, BetterAuth, Google OAuth, SSLCommerz, and Gemini credentials.
3. Run development server:
   ```bash
   npm run dev
   ```
4. Seed demo categories, users, packages, bookings, transactions, and testimonials:
   ```bash
   npm run seed
   ```
5. Build for production:
   ```bash
   npm run build && npm start
   ```

## Core npm Packages
- `express`, `cors`, `helmet`, `dotenv`, `zod`
- `mongodb`
- `better-auth`, `jose`
- `@google/generative-ai`
- `typescript`, `tsx`
