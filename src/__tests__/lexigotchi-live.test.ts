/**
 * The “Lexigotchi is live” popup: how long it is news, and that no beta ask
 * comes back with it.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  isLexigotchiLiveNewsOpen,
  LEXIGOTCHI_LIVE_NEWS_ENDS_MS,
  LEXIGOTCHI_PLAY_URL,
} from '../lib/lexigotchi';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('isLexigotchiLiveNewsOpen', () => {
  it('is open from launch day through January 31, 2027', () => {
    expect(isLexigotchiLiveNewsOpen(Date.parse('2026-12-23T03:02:44Z'))).toBe(true);
    expect(isLexigotchiLiveNewsOpen(LEXIGOTCHI_LIVE_NEWS_ENDS_MS - 1)).toBe(true);
  });

  it('ends on February 1, 2027', () => {
    expect(new Date(LEXIGOTCHI_LIVE_NEWS_ENDS_MS).toISOString()).toBe('2027-02-01T00:00:00.000Z');
    expect(isLexigotchiLiveNewsOpen(LEXIGOTCHI_LIVE_NEWS_ENDS_MS)).toBe(false);
  });
});

describe('the beta is over', () => {
  it('the popup never mentions it', () => {
    const modal = read('components/LexigotchiLiveModal.tsx');
    const rendered = modal.slice(modal.indexOf('return ('));
    expect(rendered).toContain('Lexigotchi is live');
    expect(rendered).not.toMatch(/beta|Holidays/i);
  });

  it('a cached older bundle is told that both retired popups are done', () => {
    const status = read('pages/api/onboarding/status.ts');
    expect(status.match(/hasSeenLexigotchiBeta: true,/g)).toHaveLength(2);
    expect(status.match(/hasSeenLexigotchiLaunch: true,/g)).toHaveLength(2);
  });
});

describe('LEXIGOTCHI_PLAY_URL', () => {
  it('is the homeUrl in lexigotchi.fun’s Farcaster manifest', () => {
    expect(LEXIGOTCHI_PLAY_URL).toBe('https://lexigotchi.fun/play');
  });
});
