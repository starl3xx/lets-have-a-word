/**
 * Lexigotchi, starl3xx’s other word game: the facts the launch popup and
 * /api/onboarding/status share, so the copy and the cutoff have one clock.
 *
 * Every date here is Lexigotchi’s, copied from its `src/lib/betaCampaign.ts`
 * (PR #597): Base mainnet opens Tuesday, December 22, 2026, and a beta tester
 * who finishes the 7-step checklist before the snapshot at December 21, 2026,
 * 23:59:59 UTC gets the gift-only Holidays 2026 card face on mainnet.
 */

/** The game itself. Also the `homeUrl` in lexigotchi.fun’s Farcaster manifest. */
export const LEXIGOTCHI_PLAY_URL = 'https://lexigotchi.fun/play';

/** Lexigotchi’s beta snapshot (`BETA_SNAPSHOT_ISO` there). */
export const LEXIGOTCHI_BETA_SNAPSHOT_ISO = '2026-12-21T23:59:59Z';
export const LEXIGOTCHI_BETA_SNAPSHOT_MS = Date.parse(LEXIGOTCHI_BETA_SNAPSHOT_ISO);

/**
 * Whether the launch popup’s offer still holds. After the snapshot it would
 * tell a player to finish steps by a day that has passed, so the popup is
 * no longer offered at all.
 */
export function isLexigotchiLaunchOfferOpen(now: number = Date.now()): boolean {
  return now < LEXIGOTCHI_BETA_SNAPSHOT_MS;
}
