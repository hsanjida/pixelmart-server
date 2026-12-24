import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { Db } from "mongodb";
import { env } from "./env.js";

function createAuth(db: Db) {
  const socialProviders: Record<string, { clientId: string; clientSecret: string }> = {};
  if (env.googleClientId && env.googleClientSecret) {
    socialProviders.google = {
      clientId: env.googleClientId,
      clientSecret: env.googleClientSecret,
    };
  }

  return betterAuth({
    database: mongodbAdapter(db),
    secret: env.betterAuthSecret,
    baseURL: env.betterAuthUrl,
    trustedOrigins: Array.from(
      new Set([
        env.clientUrl,
        "https://pixelmart-client-weld.vercel.app",
        "http://localhost:3000",
      ])
    ),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      minPasswordLength: 6,
    },
    ...(Object.keys(socialProviders).length > 0 ? { socialProviders } : {}),
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "Buyer",
          input: false,
        },
        isBlocked: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false,
        },
        phone: {
          type: "string",
          required: false,
          defaultValue: "",
        },
        bio: {
          type: "string",
          required: false,
          defaultValue: "",
        },
        storeName: {
          type: "string",
          required: false,
          defaultValue: "",
          input: false,
        },
        storeDescription: {
          type: "string",
          required: false,
          defaultValue: "",
          input: false,
        },
        sellerVerified: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: {
        enabled: true,
        maxAge: 60 * 5,
      },
    },
    advanced: {
      defaultCookieAttributes: {
        sameSite:
          env.nodeEnv === "production" || Boolean(process.env.VERCEL) ? "none" : "lax",
        secure: env.nodeEnv === "production" || Boolean(process.env.VERCEL),
      },
    },
  });
}

type AuthInstance = ReturnType<typeof createAuth>;
let authInstance: AuthInstance | null = null;

export function initAuth(db: Db): AuthInstance {
  if (authInstance) return authInstance;
  authInstance = createAuth(db);
  return authInstance;
}

export function getAuth(): AuthInstance {
  if (!authInstance) {
    throw new Error("Auth not initialized. Call initAuth(db) first.");
  }
  return authInstance;
}
