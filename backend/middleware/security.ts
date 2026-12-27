import type { Request, Response, NextFunction, RequestHandler } from "express";

export interface AuthenticatedUser {
  id: string;
  email: string | null;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
    }
  }
}

export type TokenVerifier = (token: string) => Promise<AuthenticatedUser | null>;

const TOKEN_CACHE_TTL_MS = 30_000;
const tokenCache = new Map<string, { user: AuthenticatedUser; expiresAt: number }>();

const DEFAULT_DEV_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:5173",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:5173",
];

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, "").toLowerCase();
}

export function buildAllowedOrigins(): Set<string> {
  const allowed = new Set<string>(DEFAULT_DEV_ORIGINS.map(normalizeOrigin));

  const envOrigins = process.env.ALLOWED_ORIGINS || "";
  for (const part of envOrigins.split(",")) {
    const trimmed = normalizeOrigin(part);
    if (trimmed) allowed.add(trimmed);
  }

  const appUrl = process.env.APP_URL;
  if (appUrl) {
    try {
      allowed.add(normalizeOrigin(new URL(appUrl).origin));
    } catch {
      // Ignore invalid APP_URL
    }
  }

  return allowed;
}

/**
 * Helmet-equivalent HTTP security headers middleware (zero external dependencies).
 */
export function securityHeadersMiddleware(): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader("Cross-Origin-Resource-Policy", "same-site");

    if (process.env.NODE_ENV === "production") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }

    next();
  };
}

/**
 * Explicit CORS allowlist middleware.
 * Never uses wildcard '*' with Access-Control-Allow-Credentials: true.
 */
export function createCorsMiddleware(allowedOrigins?: Set<string>): RequestHandler {
  const allowlist = allowedOrigins ?? buildAllowedOrigins();

  return (req: Request, res: Response, next: NextFunction) => {
    const originHeader = req.headers.origin;
    if (!originHeader) {
      // Non-browser / same-origin / server-to-server request
      if (req.method === "OPTIONS") {
        return res.status(204).end();
      }
      return next();
    }

    const normalized = normalizeOrigin(originHeader);
    if (!allowlist.has(normalized)) {
      if (req.method === "OPTIONS") {
        return res.status(403).json({ error: "Origin not allowed by CORS policy." });
      }
      // Do not emit Access-Control-Allow-Origin for disallowed browser origins
      return res.status(403).json({ error: "Origin not allowed by CORS policy." });
    }

    res.setHeader("Access-Control-Allow-Origin", originHeader);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Max-Age", "600");

    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }

    next();
  };
}

/**
 * Extracts client IP safely (respecting reverse proxies like Render).
 */
export function getClientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || req.ip || "unknown";
}

interface RateBucket {
  count: number;
  resetAt: number;
}

/**
 * Sliding/fixed window in-memory rate limiter keyed by user ID (when authenticated)
 * or client IP address. Returns 429 with Retry-After when exceeded.
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  preferUserKey?: boolean;
}): { middleware: RequestHandler; reset: () => void } {
  const buckets = new Map<string, RateBucket>();

  const cleanup = (now: number) => {
    if (buckets.size < 2000) return;
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  };

  const middleware: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    cleanup(now);

    const identifier =
      options.preferUserKey && req.authUser?.id
        ? `user:${req.authUser.id}`
        : `ip:${getClientIp(req)}`;
    const bucketKey = `${options.keyPrefix}:${identifier}`;

    let bucket = buckets.get(bucketKey);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(bucketKey, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.maxRequests - bucket.count);
    const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader("X-RateLimit-Limit", String(options.maxRequests));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > options.maxRequests) {
      res.setHeader("Retry-After", String(retryAfterSeconds));
      return res.status(429).json({
        error: "Too many requests. Please wait a moment and try again.",
        code: "RATE_LIMITED",
      });
    }

    next();
  };

  return {
    middleware,
    reset: () => buckets.clear(),
  };
}

/**
 * Verifies a Supabase JWT by calling Supabase Auth's /auth/v1/user endpoint
 * using the public anon key (NEVER uses a service-role key).
 */
export async function defaultVerifySupabaseJwt(token: string): Promise<AuthenticatedUser | null> {
  const now = Date.now();
  const cached = tokenCache.get(token);
  if (cached && cached.expiresAt > now) {
    return cached.user;
  }

  const rawUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "").trim();

  if (!rawUrl || !anonKey || anonKey.startsWith("sb_secret_")) {
    return null;
  }

  let origin: string;
  try {
    origin = new URL(rawUrl).origin;
  } catch {
    return null;
  }

  try {
    const response = await fetch(`${origin}/auth/v1/user`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: anonKey,
      },
    });

    if (!response.ok) {
      tokenCache.delete(token);
      return null;
    }

    const data = (await response.json()) as { id?: unknown; email?: unknown };
    if (typeof data?.id !== "string" || !data.id.trim()) {
      return null;
    }

    const user: AuthenticatedUser = {
      id: data.id,
      email: typeof data.email === "string" ? data.email : null,
    };
    tokenCache.set(token, { user, expiresAt: now + TOKEN_CACHE_TTL_MS });
    return user;
  } catch {
    return null;
  }
}

export function clearJwtCache(): void {
  tokenCache.clear();
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== "string") return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1].trim()) return null;
  return match[1].trim();
}

/**
 * Requires a valid Supabase JWT. Returns 401 on missing/invalid/expired tokens.
 */
export function createRequireAuth(verifier: TokenVerifier = defaultVerifySupabaseJwt): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({
        error: "Authentication required.",
        code: "AUTH_REQUIRED",
      });
    }

    const user = await verifier(token);
    if (!user) {
      return res.status(401).json({
        error: "Invalid or expired authentication token.",
        code: "AUTH_INVALID",
      });
    }

    req.authUser = user;
    next();
  };
}

/**
 * Attaches req.authUser when a valid Bearer token is provided.
 * Allows guest access when no Authorization header is sent.
 * Rejects explicitly malformed/invalid Authorization headers with 401.
 */
export function createOptionalAuth(verifier: TokenVerifier = defaultVerifySupabaseJwt): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header) {
      return next();
    }

    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({
        error: "Malformed authorization header.",
        code: "AUTH_INVALID",
      });
    }

    const user = await verifier(token);
    if (!user) {
      return res.status(401).json({
        error: "Invalid or expired authentication token.",
        code: "AUTH_INVALID",
      });
    }

    req.authUser = user;
    next();
  };
}
