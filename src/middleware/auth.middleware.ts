import { Request, Response, NextFunction } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { ObjectId } from "mongodb";
import { getAuth } from "../config/auth.js";
import { getCollections } from "../config/db.js";

export type UserRole = "Admin" | "Seller" | "Buyer";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  image?: string;
  role: UserRole;
  isBlocked: boolean;
  storeName?: string;
  sellerVerified?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

async function resolveSessionUser(req: Request): Promise<AuthenticatedUser | null> {
  const auth = getAuth();
  const session = await auth.api.getSession({
    headers: fromNodeHeaders(req.headers),
  });

  if (!session || !session.user) {
    return null;
  }

  // Always fetch authoritative role & block status from MongoDB
  const { users } = getCollections();
  const userId = session.user.id;
  const query = ObjectId.isValid(userId)
    ? { $or: [{ _id: new ObjectId(userId) }, { id: userId }] }
    : { $or: [{ id: userId }, { email: session.user.email }] };

  const dbUser = await users.findOne(query);
  if (!dbUser) return null;

  return {
    id: dbUser._id.toString(),
    name: dbUser.name || session.user.name,
    email: dbUser.email || session.user.email,
    image: dbUser.image || session.user.image || "",
    role: (dbUser.role as UserRole) || "Buyer",
    isBlocked: Boolean(dbUser.isBlocked),
    storeName: dbUser.storeName || "",
    sellerVerified: Boolean(dbUser.sellerVerified),
  };
}

/**
 * Verifies the Better Auth session/JWT token from request headers/cookies.
 * Rejects unauthenticated or blocked users with 401/403.
 */
export async function verifyToken(req: Request, res: Response, next: NextFunction) {
  try {
    const user = await resolveSessionUser(req);
    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: Missing, invalid, or expired session token.",
      });
    }

    if (user.isBlocked) {
      return res.status(403).json({
        success: false,
        message: "Account blocked: Your account has been suspended by an administrator.",
      });
    }

    req.user = user;
    next();
  } catch (error) {
    console.error("verifyToken error:", error);
    return res.status(401).json({
      success: false,
      message: "Unauthorized: Failed to verify authentication token.",
    });
  }
}

/**
 * Attaches req.user if a valid session exists, without failing for guests.
 */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const user = await resolveSessionUser(req);
    if (user && !user.isBlocked) {
      req.user = user;
    }
  } catch {
    // Ignore errors for optional auth
  }
  next();
}

export function verifyRole(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: Authentication required.",
      });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Forbidden: Requires ${allowedRoles.join(" or ")} role.`,
      });
    }
    next();
  };
}

export const verifyAdmin = verifyRole("Admin");
export const verifySeller = verifyRole("Seller", "Admin");
export const verifyBuyer = verifyRole("Buyer", "Seller", "Admin");
