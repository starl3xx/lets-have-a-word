/**
 * The Lexigotchi launch popup’s cutoff.
 *
 * The popup tells a player to finish Lexigotchi’s beta steps by December 21.
 * After Lexigotchi’s snapshot (2026-12-21 23:59:59 UTC) that is a day that has
 * passed, so /api/onboarding/status reports the popup as done for everyone.
 */

import { describe, it, expect } from 'vitest';
import {
  isLexigotchiLaunchOfferOpen,
  LEXIGOTCHI_BETA_SNAPSHOT_MS,
  LEXIGOTCHI_PLAY_URL,
} from '../lib/lexigotchi';

describe('isLexigotchiLaunchOfferOpen', () => {
  it('is the snapshot Lexigotchi uses, to the second', () => {
    expect(new Date(LEXIGOTCHI_BETA_SNAPSHOT_MS).toISOString()).toBe('2026-12-21T23:59:59.000Z');
  });

  it('holds on the last day, through the last second before the snapshot', () => {
    expect(isLexigotchiLaunchOfferOpen(Date.parse('2026-12-09T12:00:00Z'))).toBe(true);
    expect(isLexigotchiLaunchOfferOpen(Date.parse('2026-12-21T23:59:58Z'))).toBe(true);
  });

  it('ends at the snapshot, and stays ended on launch day and after', () => {
    expect(isLexigotchiLaunchOfferOpen(LEXIGOTCHI_BETA_SNAPSHOT_MS)).toBe(false);
    expect(isLexigotchiLaunchOfferOpen(Date.parse('2026-12-22T00:00:00Z'))).toBe(false);
    expect(isLexigotchiLaunchOfferOpen(Date.parse('2027-01-01T00:00:00Z'))).toBe(false);
  });
});

describe('LEXIGOTCHI_PLAY_URL', () => {
  it('is the homeUrl in lexigotchi.fun’s Farcaster manifest', () => {
    expect(LEXIGOTCHI_PLAY_URL).toBe('https://lexigotchi.fun/play');
  });
});
