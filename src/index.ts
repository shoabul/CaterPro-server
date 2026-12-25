import express, { type RequestHandler } from "express";
import cors from "cors";
import helmet, { type HelmetOptions } from "helmet";
import { toNodeHandler } from "better-auth/node";
import { connectDB, closeDB } from "./config/db.js";
import { allowedOrigins, env } from "./config/env.js";
import { getAuth } from "./lib/auth.js";
import { profileRouter } from "./routes/auth.js";
import { categoriesRouter } from "./routes/categories.js";
import { packagesRouter } from "./routes/packages.js";
import { bookingsRouter } from "./routes/bookings.js";
import { paymentsRouter } from "./routes/payments.js";
import { analyticsRouter } from "./routes/analytics.js";
import { adminRouter } from "./routes/admin.js";
import { aiRouter } from "./routes/ai.js";
import { contactRouter } from "./routes/contact.js";
import { errorHandler, notFoundHandler } from "./middleware/error.js";

const createHelmet = helmet as unknown as (options?: HelmetOptions) => RequestHandler;

async function bootstrap() {
  await connectDB();
  const auth = getAuth();

  const app = express();
  app.set("trust proxy", 1);

  app.use(
    createHelmet({
      crossOriginResourcePolicy: { policy: "cross-origin" }
    })
  );

  const corsMiddleware = cors({
    origin(origin, callback) {
      // Allow server-to-server requests (curl, health checks, webhooks without Origin)
      if (!origin) return callback(null, true);
      const normalized = origin.replace(/\/$/, "");
      if (allowedOrigins.includes(normalized)) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} not allowed by CORS`));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
    exposedHeaders: ["set-auth-jwt"]
  });

  app.use((req, res, next) => {
    // SSLCommerz redirects the browser via cross-origin HTML form POST
    // (e.g. Origin: https://sandbox.sslcommerz.com, securepay.sslcommerz.com, or null from bKash/Nagad).
    // Skip credentialed API CORS strictly for SSLCommerz callback endpoints;
    // every payment is still verified server-to-server via SSLCommerz validation API.
    if (req.path.startsWith("/api/payments/sslcommerz/")) {
      return next();
    }
    return corsMiddleware(req, res, next);
  });

  // Mount BetterAuth BEFORE express.json() so it handles its own request body parsing
  app.all("/api/auth/*splat", toNodeHandler(auth));

  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true }));

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "caterpro-server",
      timestamp: new Date().toISOString()
    });
  });

  app.get("/", (_req, res) => {
    res.json({
      name: "CaterPro API",
      version: "1.0.0",
      docs: "/health"
    });
  });

  app.use("/api", profileRouter);
  app.use("/api/categories", categoriesRouter);
  app.use("/api/packages", packagesRouter);
  app.use("/api/bookings", bookingsRouter);
  app.use("/api/payments", paymentsRouter);
  app.use("/api/analytics", analyticsRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/ai", aiRouter);
  app.use("/api/contact", contactRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  const server = app.listen(env.PORT, () => {
    console.log(
      `[CaterPro Server] Running on http://localhost:${env.PORT} (${env.NODE_ENV})`
    );
  });

  const shutdown = async () => {
    console.log("[CaterPro Server] Shutting down gracefully...");
    server.close(async () => {
      await closeDB();
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

bootstrap().catch((err) => {
  console.error("[CaterPro Server] Failed to start:", err);
  process.exit(1);
});
