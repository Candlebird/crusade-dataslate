import { describe, expect, it } from 'vitest';
import rules from '../../firestore.rules?raw';
import { emailHash, GM_HASH, isGmEmail } from './config';

describe('the GM by hash', () => {
  it('is the same in the app and in the security rules', () => {
    expect([...rules.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1])).toEqual([GM_HASH]);
  });
  it('is made the way the rules make it: SHA-256 of the lower-case address, in hex', async () => {
    // Known answer, from sha256sum.
    expect(await emailHash('GM@Example.com')).toBe('1fdb4b3d92e6c4177a9c09be831e6c8d88187c62927258077733868f1f18e339');
    expect(await isGmEmail('gm@example.com')).toBe(false);
  });
  it('leaves no address in the rules', () => {
    expect(rules).not.toMatch(/@[\w-]+\.\w/);
  });
});
