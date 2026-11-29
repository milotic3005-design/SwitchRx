import {
  configuredAccessCode,
  accessCodesMatch,
  clearCookieHeader,
  clientAddress,
  cookieHeader,
  gateRateLimiter,
  issueSessionToken,
  readCookie,
  ACCESS_COOKIE,
  sessionTokenValid,
} from '@/lib/access-control';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function json(body: unknown, status: number, extraHeaders?: HeadersInit) {
  return Response.json(body, { status, headers: extraHeaders });
}

/** Confirms the browser still holds a valid server session. */
export async function GET(req: Request) {
  const code = configuredAccessCode();
  if (!code) return json({ error: 'Access is not configured on the server. Set COPILOT_ACCESS_CODE to at least 16 characters.' }, 503);
  const token = readCookie(req.headers.get('cookie'), ACCESS_COOKIE);
  if (!sessionTokenValid(token, code)) return json({ error: 'Unauthorized' }, 401);
  return json({ ok: true }, 200);
}

/** Checks the access code and sets an HttpOnly session cookie. The code is never stored in the client bundle. */
export async function POST(req: Request) {
  const code = configuredAccessCode();
  if (!code) return json({ error: 'Access is not configured on the server. Set COPILOT_ACCESS_CODE to at least 16 characters.' }, 503);
  // The gate has no session yet, so the limit is the brute-force control and runs before the password compare.
  // It is keyed by Vercel's client IP, not by a caller-supplied x-forwarded-for value.
  if (!gateRateLimiter.allow(`gate:${clientAddress(req)}`)) {
    return json({ error: 'Too many attempts. Wait a minute and try again.' }, 429);
  }

  let password: unknown = '';
  try {
    const body = await req.json();
    password = body?.password;
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }
  if (typeof password !== 'string') return json({ error: 'Unauthorized' }, 401);
  if (!accessCodesMatch(password, code)) return json({ error: 'Unauthorized' }, 401);

  const token = issueSessionToken(code);
  return json({ ok: true }, 200, { 'Set-Cookie': cookieHeader(token, req, 12 * 60 * 60) });
}

/** Ends the server session. The client lock screen calls this. */
export async function DELETE() {
  return json({ ok: true }, 200, { 'Set-Cookie': clearCookieHeader() });
}
