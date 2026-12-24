import dotenv from "dotenv";

dotenv.config();

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || "development",
  clientUrl: (process.env.CLIENT_URL || "http://localhost:3000").replace(/\/+$/, ""),
  mongodbUri: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/pixelmart",
  mongodbDbName: process.env.MONGODB_DB_NAME || "pixelmart",
  betterAuthSecret:
    process.env.BETTER_AUTH_SECRET ||
    "pixelmart-dev-secret-change-in-production-min-32-chars",
  betterAuthUrl: (process.env.BETTER_AUTH_URL || "http://localhost:5000").replace(/\/+$/, ""),
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  openaiApiKey: process.env.OPENAI_API_KEY || "",
};
