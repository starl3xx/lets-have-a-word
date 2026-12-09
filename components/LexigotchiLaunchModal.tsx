/**
 * LexigotchiLaunchModal Component
 *
 * A one-time popup that tells players Lexigotchi, starl3xx’s new
 * letter-character game, opens on Base mainnet on December 22, and that
 * finishing its beta checklist by December 21 earns the gift-only Holidays 2026
 * card face. The one CTA opens the game: as a mini app inside a Farcaster host,
 * as a web page anywhere else.
 *
 * It replaces the beta-tester popup of 2026-11-25 (“DM starl3xx”), with a flag
 * of its own so that players who saw that one see this one too.
 *
 * Shown once per PLAYER: OnboardingManager marks `has_seen_lexigotchi_launch`
 * the moment this renders, and offers it only to returning players with no
 * other onboarding step pending (see OnboardingManager). /api/onboarding/status
 * stops offering it after Lexigotchi’s beta snapshot (src/lib/lexigotchi.ts).
 *
 * Born with an expiry: once the snapshot has passed, delete this file, its step
 * in OnboardingManager, and `hasSeenLexigotchiLaunch` from
 * /api/onboarding/status. Keep the column, as with has_seen_lexigotchi_beta.
 */
import { useEffect } from 'react';
import ExternalLink from './ExternalLink';
import { triggerHaptic } from '../src/lib/haptics';
import { LEXIGOTCHI_PLAY_URL } from '../src/lib/lexigotchi';

/** The header art’s own paper color, so the picture reads full-bleed. */
const HEADER_BG = '#FBF4E3';

interface LexigotchiLaunchModalProps {
  onDismiss: () => void;
  fid?: number;
}

function logEvent(eventType: string, fid?: number) {
  fetch('/api/analytics/log', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventType, userId: fid?.toString() }),
  }).catch(() => {});
}

export default function LexigotchiLaunchModal({ onDismiss, fid }: LexigotchiLaunchModalProps) {
  useEffect(() => {
    logEvent('lexigotchi_launch_viewed', fid);
  }, [fid]);

  const handleDismiss = () => {
    triggerHaptic('light');
    onDismiss();
  };

  // Close on the next tick, so the link opens before the anchor unmounts.
  const handlePlay = () => {
    logEvent('lexigotchi_launch_play_clicked', fid);
    triggerHaptic('success');
    setTimeout(onDismiss, 0);
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
      onClick={handleDismiss}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lexigotchi-launch-title"
        className="bg-white rounded-card shadow-modal max-w-md w-full max-h-[85vh] overflow-y-auto overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pt-3 pb-1 px-2" style={{ backgroundColor: HEADER_BG }}>
          <img
            src="/lexigotchi-heyoo.png"
            width={471}
            height={124}
            alt="Five Lexigotchi letter characters holding hands, spelling HEyOO"
            className="block w-full h-auto"
          />
        </div>

        <div className="p-6 space-y-4 text-center">
          <h2 id="lexigotchi-launch-title" className="text-xl font-bold text-gray-900 text-balance">
            Lexigotchi launches December&nbsp;22
          </h2>
          <p className="text-gray-700 text-balance">
            A new word game from starl3xx, opening on Base. Collect letter characters, roll them
            from lowercase to UPPERCASE, and claim words that are yours alone.
          </p>
          <p className="text-gray-700 text-balance">
            Play the beta now. Finish 7 quick steps by December&nbsp;21, and the limited
            Holidays&nbsp;2026 card face is yours free at launch. It’s gift-only, never sold in the
            Shop.
          </p>

          <div className="space-y-2 pt-1">
            <ExternalLink
              href={LEXIGOTCHI_PLAY_URL}
              miniApp
              onClick={handlePlay}
              className="btn-primary-lg w-full block"
            >
              Play the beta
            </ExternalLink>
            <button onClick={handleDismiss} className="btn-ghost w-full">
              Maybe later
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
