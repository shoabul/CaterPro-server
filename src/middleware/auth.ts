import type { NextFunction, Request, Response } from "express";
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from "jose";
import { fromNodeHeaders } from "better-auth/node";
import { ObjectId } from "mongodb";
import { collections, getDB } from "../config/db.js";
import { getAuth } from "../lib/auth.js";
import { env } from "../config/env.js";
import type { AuthUser, UserRole } from "../types/domain.js";
import { AppError } from "./error.js";

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
}

async function fetchJwks(): Promise<JSONWebKeySet> {
  const jwksCollection = getDB().collection("jwks");
  const docs = await jwksCollection.find({}).sort({ createdAt: -1 }).toArray();
  const keys = docs
    .map((doc) => {
      try {
        const parsed =
          typeof doc.publicKey === "string"
            ? JSON.parse(doc.publicKey)
            : doc.publicKey;
        return {
          alg: doc.alg || parsed?.alg || "EdDSA",
          ...parsed,
          kid: doc.id ? String(doc.id) : doc._id ? String(doc._id) : parsed?.kid
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  return { keys } as JSONWebKeySet;
}

async function loadFreshUser(userId: string): Promise<AuthUser | null> {
  const users = collections.users();
  const orConditions: Array<Record<string, unknown>> = [{ id: userId }];
  if (ObjectId.isValid(userId)) {
    orConditions.push({ _id: new ObjectId(userId) });
  }
  const doc = await users.findOne({ $or: orConditions });
  if (!doc) return null;

  const resolvedId = String(doc._id ?? doc.id);
  const role = (doc.role as UserRole) || "customer";
  const validRole: UserRole =
    role === "admin" || role === "manager" || role === "customer"
      ? role
      : "customer";

  return {
    id: resolvedId,
    email: String(doc.email || ""),
    name: String(doc.name || ""),
    image: (doc.image as string | null) ?? null,
    role: validRole,
    isActive: doc.isActive !== false,
    phone: (doc.phone as string | null) ?? "",
    address: (doc.address as string | null) ?? "",
    businessName: (doc.businessName as string | null) ?? "",
    businessDescription: (doc.businessDescription as string | null) ?? "",
    businessPhone: (doc.businessPhone as string | null) ?? "",
    businessAddress: (doc.businessAddress as string | null) ?? "",
    businessImage: (doc.businessImage as string | null) ?? ""
  };
}

async function resolveUserFromRequest(req: Request): Promise<AuthUser | null> {
  const authHeader = req.headers.authorization;

  // 1. Primary path (Challenge 2): Verify BetterAuth JWT signature using JWKS
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError(401, "Missing bearer token.");
    }

    const jwks = await fetchJwks();
    if (!jwks.keys || jwks.keys.length === 0) {
      throw new AppError(401, "Signing keys are not initialized yet.");
    }

    const localJWKS = createLocalJWKSet(jwks);
    const { payload } = await jwtVerify(token, localJWKS, {
      issuer: env.BETTER_AUTH_URL,
      audience: env.BETTER_AUTH_URL
    }).catch(async () => {
      // Allow verifying tokens issued without strict aud/iss mismatch across proxy ports
      return jwtVerify(token, localJWKS);
    });

    const userId = String(payload.sub || payload.id || "");
    if (!userId) {
      throw new AppError(401, "Invalid JWT subject claim.");
    }

    const user = await loadFreshUser(userId);
    if (!user) {
      throw new AppError(401, "Authenticated user no longer exists.");
    }
    return user;
  }

  // 2. Fallback path: Cookie-based BetterAuth session verification (same-site / SSR)
  const auth = getAuth();
  const session = await auth.api.getSession({
    headers: fromNodeHeaders(req.headers)
  });

  if (!session?.user?.id) {
    return null;
  }

  return loadFreshUser(session.user.id);
}

export async function requireAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = await resolveUserFromRequest(req);
    if (!user) {
      throw new AppError(401, "Authentication required. Please log in.");
    }
    if (!user.isActive) {
      throw new AppError(
        403,
        "Your account has been deactivated. Contact platform admin."
      );
    }
    req.authUser = user;
    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    next(new AppError(401, "Invalid or expired authentication token."));
  }
}

export async function optionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = await resolveUserFromRequest(req);
    if (user && user.isActive) {
      req.authUser = user;
    }
  } catch {
    // Ignore optional auth failures on public routes
  }
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      next(new AppError(401, "Authentication required."));
      return;
    }
    if (!roles.includes(req.authUser.role)) {
      next(new AppError(403, "You do not have permission to perform this action."));
      return;
    }
    next();
  };
}
