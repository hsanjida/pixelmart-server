import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { toNodeHandler } from "better-auth/node";
import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";
import { initAuth, getAuth } from "./config/auth.js";
import usersRoutes from "./modules/users/users.routes.js";
import categoriesRoutes from "./modules/categories/categories.routes.js";
import productsRoutes from "./modules/products/products.routes.js";
import reviewsRoutes from "./modules/reviews/reviews.routes.js";
import ordersRoutes from "./modules/orders/orders.routes.js";
import paymentsRoutes from "./modules/payments/payments.routes.js";
import analyticsRoutes from "./modules/analytics/analytics.routes.js";
import adminRoutes from "./modules/admin/admin.routes.js";
import aiRoutes from "./modules/ai/ai.routes.js";

let initPromise: Promise<void> | null = null;

export function ensureInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      const db = await connectDB();
      initAuth(db);
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export function createApp() {
  const app = express();

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );
  app.use(
    cors({
      origin: Array.from(
        new Set([
          env.clientUrl,
          "https://pixelmart-client-weld.vercel.app",
          "http://localhost:3000",
        ])
      ),
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
    })
  );
  app.use(morgan("dev"));

  app.get("/", (_req: Request, res: Response) => {
    res.json({
      success: true,
      name: "PixelMart API",
      version: "1.0.0",
      status: "healthy",
    });
  });

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ success: true, status: "ok", timestamp: new Date().toISOString() });
  });

  // Ensure MongoDB & Better Auth are initialized for serverless & local invocations
  app.use(async (_req: Request, res: Response, next: NextFunction) => {
    try {
      await ensureInitialized();
      next();
    } catch (err) {
      console.error("Initialization error:", err);
      res.status(500).json({
        success: false,
        message: "Server initialization failed. Check MONGODB_URI and environment variables.",
      });
    }
  });

  // Mount Better Auth handler BEFORE express.json() without stripping /api/auth
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === "/api/auth" || req.path.startsWith("/api/auth/")) {
      const auth = getAuth();
      return toNodeHandler(auth)(req, res);
    }
    return next();
  });

  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true }));

  // Modular API routes
  app.use("/api/users", usersRoutes);
  app.use("/api/categories", categoriesRoutes);
  app.use("/api/products", productsRoutes);
  app.use("/api/reviews", reviewsRoutes);
  app.use("/api/orders", ordersRoutes);
  app.use("/api/payments", paymentsRoutes);
  app.use("/api/analytics", analyticsRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/ai", aiRoutes);

  // 404 handler
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ success: false, message: "API route not found." });
  });

  return app;
}

const app = createApp();
export default app;
