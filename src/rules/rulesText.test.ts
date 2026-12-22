import { describe, expect, it } from 'vitest';
import { CRUSADE_TEXT, NEXUS_TEXT } from './rulesText';
import { BANNED_WORDS } from './words';

// Reads the finished text, after the numbers from the data files have gone in.
const paragraphs = [...Object.entries(CRUSADE_TEXT), ...Object.entries(NEXUS_TEXT)]
  .flatMap(([key, v]) => (v as readonly unknown[]).filter((p): p is string => typeof p === 'string').map((p) => [key, p] as const));

const suffix = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');

describe('the finished rules text', () => {
  it('writes every ordinal properly', () => {
    const wrong = paragraphs.flatMap(([key, p]) => [...p.matchAll(/\b(\d+)(st|nd|rd|th)\b/g)]
      .filter((m) => suffix(Number(m[1])) !== m[2]).map((m) => `${key}: ${m[0]}`));
    expect(paragraphs.length).toBeGreaterThan(50);
    expect(wrong).toEqual([]);
  });

  it('has no gaps left by a missing number', () => {
    const wrong = paragraphs.filter(([, p]) => /\b(undefined|NaN|Infinity)\b|\[object/.test(p)).map(([key, p]) => `${key}: ${p.slice(0, 60)}`);
    expect(wrong).toEqual([]);
  });
});

describe('one word for each thing', () => {
  it('uses none of the old names', () => {
    const old = new RegExp(`\\b(${BANNED_WORDS.join('|')})s?\\b`, 'i');
    expect(paragraphs.filter(([, p]) => old.test(p)).map(([key, p]) => `${key}: ${p.match(old)![0]}`)).toEqual([]);
  });
});
