import { createHmac, timingSafeEqual } from 'crypto';

/** Server-side access code. There is no default; unset or shorter than the minimum length means the AI routes stay closed. */
export const ACCESS_CODE_ENV = 'COPILOT_ACCESS_CODE';

/** Codes shorter than this are treated as unset. Short codes are easy to guess; the rate limit is per serverless instance, so it is a weak backstop. */
export const MIN_ACCESS_CODE_LENGTH = 3;

export const ACCESS_COOKIE = 'switchrx_access';

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

/** Names the real cause, since an unset variable and one that is too short look the same to the caller. */
export function notConfiguredMessage(): string {
  return `Access is not configured on the server. Set COPILOT_ACCESS_CODE to at least ${MIN_ACCESS_CODE_LENGTH} characters.`;
}

export function accessCodeFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const value = env[ACCESS_CODE_ENV];
  return typeof value === 'string' ? value.trim() : '';
}

/** Empty when unset or shorter than MIN_ACCESS_CODE_LENGTH. Callers treat that as "not configured". */
export function configuredAccessCode(env: NodeJS.ProcessEnv = process.env): string {
  const code = accessCodeFromEnv(env);
  return code.length >= MIN_ACCESS_CODE_LENGTH ? code : '';
}

/**
 * Constant-time comparison after trimming the typed value. Case matters.
 * A missing expected code never matches.
 */
export function accessCodesMatch(input: unknown, expected: string): boolean {
  if (typeof input !== 'string' || !expected) return false;
  const given = Buffer.from(input.trim());
  const want = Buffer.from(expected);
  if (given.length !== want.length) {
    timingSafeEqual(want, want);
    return false;
  }
  return timingSafeEqual(given, want);
}

export function issueSessionToken(code: string, now = Date.now()): string {
  const exp = now + SESSION_TTL_MS;
  const sig = createHmac('sha256', code).update(String(exp)).digest('base64url');
  return `${exp}.${sig}`;
}

export function sessionTokenValid(token: string | null | undefined, code: string, now = Date.now()): boolean {
  if (!code || !token) return false;
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const expStr = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!/^\d+$/.test(expStr)) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= now) return false;
  const expected = createHmac('sha256', code).update(expStr).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/**
 * Vercel sets `x-vercel-forwarded-for` to the client address and clients cannot overwrite it.
 * `x-forwarded-for` is ignored: a caller can put a new first hop on every request and skip a per-IP limit.
 * Off Vercel every request shares one bucket, which is strict for local use and does not trust a spoofed header.
 */
export function clientAddress(req: Request): string {
  const vercel = req.headers.get('x-vercel-forwarded-for');
  if (vercel) {
    const first = vercel.split(',')[0]?.trim();
    if (first) return first;
  }
  return 'untrusted-client';
}

export function createRateLimiter(limit: number, windowMs: number) {
  const buckets = new Map<string, number[]>();
  return {
    allow(key: string, now = Date.now()): boolean {
      const start = now - windowMs;
      const recent = (buckets.get(key) ?? []).filter(t => t > start);
      if (recent.length >= limit) {
        buckets.set(key, recent);
        return false;
      }
      recent.push(now);
      buckets.set(key, recent);
      return true;
    },
    reset() {
      buckets.clear();
    },
  };
}

/**
 * These counters live in this process. On Vercel each instance has its own map, so a limit
 * is not shared across serverless isolates. A shared store (for example Vercel KV) would be
 * required for a single limit; none is wired here because it is not free without an account.
 */
/** Shared limiters for the Node server process. A restart clears them. */
export const aiRateLimiter = createRateLimiter(30, 60_000);
export const gateRateLimiter = createRateLimiter(10, 60_000);

export function cookieHeader(token: string, req: Request, maxAgeSec: number): string {
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  let secure = proto === 'https';
  try {
    if (!secure) secure = new URL(req.url).protocol === 'https:';
  } catch {
    secure = false;
  }
  const parts = [
    `${ACCESS_COOKIE}=${token}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearCookieHeader(): string {
  return `${ACCESS_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}

export type GuardResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/**
 * AI routes require a session cookie issued by the gate, and a per-address rate limit.
 * The access code is read from the environment on each call. If it is unset, the route is closed.
 */
export function guardAiRequest(req: Request, now = Date.now()): GuardResult {
  const code = configuredAccessCode();
  if (!code) {
    return { ok: false, status: 503, error: notConfiguredMessage() };
  }
  const token = readCookie(req.headers.get('cookie'), ACCESS_COOKIE);
  if (!sessionTokenValid(token, code, now)) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }
  // Count only requests that already presented a valid session.
  if (!aiRateLimiter.allow(`ai:${clientAddress(req)}`, now)) {
    return { ok: false, status: 429, error: 'Too many requests. Wait a minute and try again.' };
  }
  return { ok: true };
}
