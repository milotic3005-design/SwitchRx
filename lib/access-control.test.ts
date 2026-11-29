import { describe, expect, it } from 'vitest';
import {
  accessCodesMatch,
  createRateLimiter,
  issueSessionToken,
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
