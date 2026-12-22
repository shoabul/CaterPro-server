import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(5000),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  CLIENT_URL: z.string().url().default("http://localhost:3000"),
  SERVER_URL: z.string().url().default("http://localhost:5000"),
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/caterpro"),
  MONGODB_DB_NAME: z.string().min(1).default("caterpro"),
  BETTER_AUTH_SECRET: z
    .string()
    .min(16)
    .default("caterpro-dev-secret-change-this-in-production-2026"),
  BETTER_AUTH_URL: z.string().url().default("http://localhost:5000"),
  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  SSLCOMMERZ_STORE_ID: z.string().optional().default(""),
  SSLCOMMERZ_STORE_PASSWD: z.string().optional().default(""),
  SSLCOMMERZ_IS_LIVE: z
    .string()
    .optional()
    .default("false")
    .transform((v) => v === "true"),
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_MODEL: z.string().optional().default("gemini-2.0-flash"),
  SEED_ADMIN_EMAIL: z.string().email().optional().default("admin@caterpro.com"),
  SEED_ADMIN_PASSWORD: z.string().min(8).optional().default("Admin@CaterPro2026!"),
  SEED_ADMIN_NAME: z.string().min(2).optional().default("Tahmidul Islam")
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

export const allowedOrigins = Array.from(
  new Set(
    env.CLIENT_URL.split(",")
      .map((s) => s.trim().replace(/\/$/, ""))
      .filter(Boolean)
  )
);
