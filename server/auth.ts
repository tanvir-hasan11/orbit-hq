import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  NextFunction,
  Request as ExpressRequest,
  Response as ExpressResponse,
} from 'express';
import type { ExecutiveMember, ExecutiveRole } from '../src/shared/types.ts';

export interface VerifiedActor {
  uid: string;
  email: string;
  emailVerified: boolean;
  role: ExecutiveRole;
  isDevBypass: boolean;
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

function getFirebaseProjectId(): string {
  if (process.env.FIREBASE_PROJECT_ID?.trim()) {
    return process.env.FIREBASE_PROJECT_ID.trim();
  }
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    return parsed.projectId?.trim() || '';
  } catch {
    return '';
  }
}

export function isAuthRequired(): boolean {
  if (process.env.ORBIT_REQUIRE_AUTH === 'true') return true;
  if (process.env.ORBIT_DEV_AUTH_BYPASS === 'true') return false;
  return process.env.NODE_ENV === 'production';
}

function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const res = await fetch(GOOGLE_CERTS_URL, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) {
    throw new Error(`Unable to fetch Firebase verification certificates (${res.status}).`);
  }
  const cacheHeader = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheHeader.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await res.json()) as Record<string, string>;
  certsExpiresAt = now + Math.max(60, maxAgeSec) * 1000;
  return cachedCerts;
}

export async function verifyFirebaseIdToken(token: string): Promise<{
  uid: string;
  email: string;
  emailVerified: boolean;
}> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Firebase token algorithm.');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Firebase ID token has expired.');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Firebase token missing subject.');
  }
  const projectId = getFirebaseProjectId();
  if (projectId) {
    if (payload.aud !== projectId) {
      throw new Error('Firebase token audience mismatch.');
    }
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
      throw new Error('Firebase token issuer mismatch.');
    }
  }

  const certs = await getGooglePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Unknown Firebase signing key ID.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const validSig = verifier.verify(certPem, decodeBase64Url(sigB64));
  if (!validSig) {
    throw new Error('Invalid Firebase ID token signature.');
  }

  return {
    uid: payload.sub,
    email: (payload.email ?? '').toLowerCase(),
    emailVerified: Boolean(payload.email_verified),
  };
}

export function resolveExecutiveRole(
  email: string,
  members: ExecutiveMember[]
): ExecutiveRole | null {
  if (!email) return null;
  const matched = members.find((m) => m.email.toLowerCase() === email.toLowerCase());
  return matched?.role ?? null;
}

export async function authenticateTokenOrDev(
  rawToken: string | undefined,
  members: ExecutiveMember[]
): Promise<VerifiedActor> {
  const token = rawToken?.trim();
  if (!token) {
    if (!isAuthRequired()) {
      const owner = members.find((m) => m.role === 'owner') ?? members[0];
      return {
        uid: 'dev_local_owner',
        email: owner?.email ?? 'local@orbit-hq.dev',
        emailVerified: true,
        role: 'owner',
        isDevBypass: true,
      };
    }
    throw new Error('Authentication required. Sign in with Google and include Bearer token.');
  }

  const verified = await verifyFirebaseIdToken(token);
  if (!verified.emailVerified) {
    throw new Error('Verified email address required.');
  }

  // If the user is on the Executive Access List, honor their role;
  // otherwise grant 'approver' if no explicit external restriction or 'observer' if list has entries.
  const listedRole = resolveExecutiveRole(verified.email, members);
  const role: ExecutiveRole =
    listedRole ?? (members.length <= 1 ? 'owner' : 'observer');

  return {
    uid: verified.uid,
    email: verified.email,
    emailVerified: verified.emailVerified,
    role,
    isDevBypass: false,
  };
}

export function extractBearerTokenFromHeader(header: string | null | undefined): string | undefined {
  if (!header) return undefined;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim();
}

export function extractBearerToken(req: ExpressRequest): string | undefined {
  return extractBearerTokenFromHeader(req.headers.authorization);
}

export async function authorizeWebRequest(
  request: Request,
  allowedRoles: ExecutiveRole[],
  getMembers: () => ExecutiveMember[]
): Promise<{ actor: VerifiedActor } | { errorResponse: Response }> {
  try {
    const token = extractBearerTokenFromHeader(request.headers.get('authorization'));
    const actor = await authenticateTokenOrDev(token, getMembers());
    if (!allowedRoles.includes(actor.role)) {
      return {
        errorResponse: Response.json(
          { error: `Insufficient permissions: role "${actor.role}" cannot perform this action.` },
          { status: 403 }
        ),
      };
    }
    return { actor };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unauthorized';
    return {
      errorResponse: Response.json({ error: msg }, { status: 401 }),
    };
  }
}

export function createRbacMiddleware(getMembers: () => ExecutiveMember[]) {
  return (allowedRoles: ExecutiveRole[]) => {
    return async (req: ExpressRequest, res: ExpressResponse, next: NextFunction) => {
      try {
        const actor = await authenticateTokenOrDev(extractBearerToken(req), getMembers());
        if (!allowedRoles.includes(actor.role)) {
          return res.status(403).json({
            error: `Insufficient permissions: role "${actor.role}" cannot perform this action.`,
          });
        }
        (req as ExpressRequest & { actor?: VerifiedActor }).actor = actor;
        return next();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        return res.status(401).json({ error: msg });
      }
    };
  };
}

/**
 * Shared sliding-window rate limiter returning true when a request is allowed.
 */
export function createSlidingRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      return false;
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 500) {
      for (const [k, arr] of hits.entries()) {
        if (arr.every((ts) => now - ts >= windowMs)) hits.delete(k);
      }
    }
    return true;
  };
}

/**
 * Express middleware wrapper around createSlidingRateLimiter for expensive LLM / voice endpoints.
 */
export function createRateLimiter(maxRequests: number, windowMs: number) {
  const allowRequest = createSlidingRateLimiter(maxRequests, windowMs);
  return (req: ExpressRequest, res: ExpressResponse, next: NextFunction) => {
    const key = req.ip || req.socket.remoteAddress || 'global';
    if (!allowRequest(key)) {
      return res.status(429).json({
        error: 'Rate limit exceeded for AI orchestration requests. Please wait a few seconds.',
      });
    }
    return next();
  };
}
