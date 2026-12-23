/**
 * LexigotchiLiveModal Component
 *
 * A one-time popup that tells players Lexigotchi, starl3xx’s other word game,
 * is live on Base, and that it shares this game’s word list. The one CTA opens
 * the game: as a mini app inside a Farcaster host, as a web page anywhere else.
 *
 * It replaces the launch popup of 2026-12-09 (“Play the beta”), with a flag of
 * its own so that players who saw that one see this one too.
 *
 * Shown once per PLAYER: OnboardingManager marks `has_seen_lexigotchi_live`
 * the moment this renders, and offers it only to returning players with no
 * other onboarding step pending (see OnboardingManager). /api/onboarding/status
 * stops offering it on 2027-02-01 (src/lib/lexigotchi.ts).
 *
 * Born with an expiry: after that date, delete this file, its step in
 * OnboardingManager, and `hasSeenLexigotchiLive` from /api/onboarding/status.
 * Keep the column, as with has_seen_lexigotchi_launch.
 */
import { useEffect } from 'react';
import ExternalLink from './ExternalLink';
import { triggerHaptic } from '../src/lib/haptics';
import { LEXIGOTCHI_PLAY_URL } from '../src/lib/lexigotchi';

/** The header art’s own paper color, so the picture reads full-bleed. */
const HEADER_BG = '#FBF4E3';

interface LexigotchiLiveModalProps {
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

export default function LexigotchiLiveModal({ onDismiss, fid }: LexigotchiLiveModalProps) {
  useEffect(() => {
    logEvent('lexigotchi_live_viewed', fid);
  }, [fid]);

  const handleDismiss = () => {
    triggerHaptic('light');
    onDismiss();
  };

  // Close on the next tick, so the link opens before the anchor unmounts.
  const handlePlay = () => {
    logEvent('lexigotchi_live_play_clicked', fid);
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
        aria-labelledby="lexigotchi-live-title"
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
          <h2 id="lexigotchi-live-title" className="text-xl font-bold text-gray-900 text-balance">
            Lexigotchi is live
          </h2>
          <p className="text-gray-700 text-balance">
            The other word game from starl3xx is open on Base. Collect living letters, raise them,
            and spell words nobody else can own.
          </p>
          <p className="text-gray-700 text-balance">
            The words you guess here, you can own there. Your Farcaster account gets a free pack
            of 5&nbsp;letters, plus 10&nbsp;free daily letters.
          </p>

          <div className="space-y-2 pt-1">
            <ExternalLink
              href={LEXIGOTCHI_PLAY_URL}
              miniApp
              onClick={handlePlay}
              className="btn-primary-lg w-full block"
            >
              Play Lexigotchi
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
