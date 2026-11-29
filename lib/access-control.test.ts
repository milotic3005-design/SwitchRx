import { describe, expect, it } from 'vitest';
import {
  accessCodesMatch,
  clientAddress,
  configuredAccessCode,
  createRateLimiter,
  guardAiRequest,
  issueSessionToken,
  MIN_ACCESS_CODE_LENGTH,
  sessionTokenValid,
} from './access-control';

const CODE = 'fixture-code';

describe('access code comparison', () => {
  it('matches only the expected value, ignoring surrounding whitespace', () => {
    expect(accessCodesMatch(` ${CODE} `, CODE)).toBe(true);
    expect(accessCodesMatch(`\t${CODE}\n`, CODE)).toBe(true);
  });

  it('is case-sensitive and rejects blanks, fragments, and a missing code', () => {
    expect(accessCodesMatch(CODE.toUpperCase(), CODE)).toBe(false);
    expect(accessCodesMatch('', CODE)).toBe(false);
    expect(accessCodesMatch('   ', CODE)).toBe(false);
    expect(accessCodesMatch('fixture', CODE)).toBe(false);
    expect(accessCodesMatch(`${CODE}1`, CODE)).toBe(false);
    expect(accessCodesMatch(CODE, '')).toBe(false);
  });
});

describe('session token', () => {
  it('accepts a token it just issued and rejects a tampered or expired one', () => {
    const now = 1_700_000_000_000;
    const token = issueSessionToken(CODE, now);
    expect(sessionTokenValid(token, CODE, now + 1000)).toBe(true);
    expect(sessionTokenValid(token, 'other-code', now + 1000)).toBe(false);
    expect(sessionTokenValid(`${token}x`, CODE, now + 1000)).toBe(false);
    expect(sessionTokenValid(token, CODE, now + 13 * 60 * 60 * 1000)).toBe(false);
  });
});

describe('trusted client address', () => {
  it('uses the Vercel client IP and ignores a rotating x-forwarded-for value', () => {
    const trusted = new Request('http://x', {
      headers: {
        'x-forwarded-for': '1.1.1.1',
        'x-vercel-forwarded-for': '203.0.113.5',
      },
    });
    expect(clientAddress(trusted)).toBe('203.0.113.5');
    const first = new Request('http://x', { headers: { 'x-forwarded-for': '1.1.1.1' } });
    const rotated = new Request('http://x', { headers: { 'x-forwarded-for': '8.8.8.8, 1.1.1.1' } });
    expect(clientAddress(first)).toBe('untrusted-client');
    expect(clientAddress(rotated)).toBe(clientAddress(first));
  });
});

describe('access code length', () => {
  it('treats a code shorter than 16 characters as not configured', () => {
    expect(MIN_ACCESS_CODE_LENGTH).toBe(16);
    const previous = process.env.COPILOT_ACCESS_CODE;
    process.env.COPILOT_ACCESS_CODE = 'short-code';
    expect(configuredAccessCode()).toBe('');
    const blocked = guardAiRequest(new Request('http://x'));
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.status).toBe(503);
    if (previous === undefined) delete process.env.COPILOT_ACCESS_CODE;
    else process.env.COPILOT_ACCESS_CODE = previous;
  });
});

describe('rate limiter', () => {
  it('allows a burst up to the limit and then refuses until the window moves', () => {
    const limiter = createRateLimiter(2, 1000);
    expect(limiter.allow('a', 0)).toBe(true);
    expect(limiter.allow('a', 10)).toBe(true);
    expect(limiter.allow('a', 20)).toBe(false);
    expect(limiter.allow('b', 20)).toBe(true);
    expect(limiter.allow('a', 1001)).toBe(true);
  });
});
