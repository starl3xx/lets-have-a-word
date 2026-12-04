import { useState, useMemo, useEffect } from 'react';
import { formatPrize, prizeFromRoundState } from '../src/lib/prize-display';
import sdk from '@farcaster/miniapp-sdk';
import { withHostTimeout, HOST_COMPOSE_TIMEOUT_MS } from '../src/lib/hostActions';
import type { SubmitGuessResult } from '../src/types';
import { haptics } from '../src/lib/haptics';
import { useTranslation } from '../src/hooks/useTranslation';
import { getRandomTemplate, renderShareTemplate, SHARE_PRIZE_WAIT_MS } from '../src/lib/shareTemplates';

interface InstallPromptModalProps {
  fid: number | null;
  guessResult?: SubmitGuessResult;
  onClose: () => void;
  onShareSuccess: () => void;
  onInstallSuccess: () => void;
}

// Seen-tracking moved to src/lib/install-prompt.ts: index.tsx needs
// hasSeenInstallPrompt() in its guess flow, and a static import from THIS
// file would pull the whole modal back into the main chunk, defeating the
// next/dynamic split.
import { markInstallPromptSeen } from '../src/lib/install-prompt';

/**
 * InstallPromptModal
 *
 * One-time post-guess prompt for users who haven't installed the mini app.
 * Shows after first successful guess with two CTAs:
 * - Primary: Share your guess (opens composer)
 * - Secondary: Install mini app (enables notifications)
 *
 * Once dismissed or installed, never shows again (tracked via localStorage).
 */
export default function InstallPromptModal({
  fid,
  guessResult,
  onClose,
  onShareSuccess,
  onInstallSuccess,
}: InstallPromptModalProps) {
  const { t, getRandomInterjection } = useTranslation();
  const [isSharing, setIsSharing] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [hasSharedSuccessfully, setHasSharedSuccessfully] = useState(false);
  // The prize with its unit ("0.0216 ETH" / "78,125,000 $WORD"), or null when
  // the round state has not loaded or did not say. Never a default: the modal
  // once started at "0.0000 ETH", and a share before the load cast that
  // during a $WORD round.
  const [jackpot, setJackpot] = useState<string | null>(null);
  const [roundStateLoading, setRoundStateLoading] = useState(true);

  // Get random interjection once when modal mounts
  const interjection = useMemo(() => getRandomInterjection(), [getRandomInterjection]);

  // Select random share template once when modal mounts
  const selectedTemplate = useMemo(() => getRandomTemplate(), []);

  // Fetch prize pool when modal mounts
  useEffect(() => {
    const releaseHold = setTimeout(() => setRoundStateLoading(false), SHARE_PRIZE_WAIT_MS);
    const fetchPrizePool = async () => {
      try {
        const response = await fetch('/api/round-state');
        // 200 only: a 204 (no active round) has no body to read.
        if (response.status === 200) {
          const prize = prizeFromRoundState(await response.json());
          if (prize) setJackpot(formatPrize(prize));
        }
      } catch (err) {
        console.error('[InstallPromptModal] Error fetching prize pool:', err);
      } finally {
        clearTimeout(releaseHold);
        setRoundStateLoading(false);
      }
    };
    fetchPrizePool();
    return () => clearTimeout(releaseHold);
  }, []);

  /**
   * Get the guessed word from the result
   */
  const getGuessedWord = (): string | null => {
    if (!guessResult) return null;
    if (guessResult.status === 'incorrect' || guessResult.status === 'correct') {
      return guessResult.word;
    }
    return null;
  };

  /**
   * Get the share text using selected template
   */
  const getShareText = (): string => {
    const word = getGuessedWord();

    // The prize carries its unit, because the templates do not. Without a
    // known prize, the line below, which names none.
    if (word && jackpot) {
      return renderShareTemplate(selectedTemplate, word, jackpot);
    }

    return `I'm playing Let's Have A Word!\n\nDaily jackpot-based word puzzle on Base.\n\n@letshaveaword`;
  };

  const shareText = useMemo(() => getShareText(), [selectedTemplate, guessResult, jackpot]);

  /**
   * Handle share action - opens composer, then transitions to success state
   */
  const handleShare = async () => {
    if (!fid) {
      console.error('[InstallPromptModal] No FID available');
      return;
    }

    void haptics.buttonTapMinor();
    setIsSharing(true);

    try {
      await withHostTimeout(
        sdk.actions.composeCast({
          text: shareText,
          embeds: ['https://letshaveaword.fun'],
        }),
        'composeCast',
        HOST_COMPOSE_TIMEOUT_MS
      );

      // Mark as seen
      markInstallPromptSeen();

      // Try to verify share and award bonus, then transition to success state
      setTimeout(async () => {
        try {
          const response = await fetch('/api/share-callback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fid }),
          });
          const data = await response.json();
          if (data.ok && data.verified !== false) {
            void haptics.shareCompleted();
            onShareSuccess();
          }
        } catch (err) {
          console.error('[InstallPromptModal] Error verifying share:', err);
        }
        // Transition to success state instead of closing
        setIsSharing(false);
        setHasSharedSuccessfully(true);
      }, 4000);
    } catch (err) {
      console.error('[InstallPromptModal] Error opening composer:', err);
      setIsSharing(false);
    }
  };

  /**
   * Handle install action - prompts to add mini app
   */
  const handleInstall = async () => {
    void haptics.buttonTapMinor();
    setIsInstalling(true);

    try {
      // Bounded, for the same reason as FirstTimeOverlay: addMiniApp() never
      // settles outside a Farcaster host — no resolve, no reject — so an
      // unbounded await leaves the button spinning forever with nothing for
      // the catch to catch. This modal is host-gated at its call site now, and
      // this makes the hang impossible rather than merely unreachable.
      const result = await Promise.race([
        sdk.actions.addMiniApp(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('addMiniApp timed out')), 10_000)
        ),
      ]);
      const notificationsEnabled = !!result.notificationDetails;

      // Record the add
      if (fid) {
        try {
          await fetch('/api/og-hunter/record-add', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fid }),
          });
        } catch (err) {
          console.error('[InstallPromptModal] Failed to record add:', err);
        }
      }

      // Log analytics
      fetch('/api/analytics/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'post_guess_install_accepted',
          userId: fid?.toString(),
          data: { notificationsEnabled },
        }),
      }).catch(() => {});

      void haptics.shareBonusUnlocked();
      markInstallPromptSeen();
      onInstallSuccess();
      onClose();
    } catch (error) {
      console.log('[InstallPromptModal] Install declined:', error);
      // Log skip
      fetch('/api/analytics/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'post_guess_install_declined',
          userId: fid?.toString(),
        }),
      }).catch(() => {});
      setIsInstalling(false);
    }
  };

  /**
   * Handle dismiss - mark as seen and close
   */
  const handleDismiss = () => {
    void haptics.buttonTapMinor();
    markInstallPromptSeen();

    // Log skip
    fetch('/api/analytics/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventType: 'post_guess_install_dismissed',
        userId: fid?.toString(),
      }),
    }).catch(() => {});

    onClose();
  };

  const word = getGuessedWord();

  return (
    <div
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
      onClick={handleDismiss}
    >
      <div
        className="bg-white rounded-card shadow-modal max-w-md w-full p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header with interjection */}
        <div className="text-center">
          <h2 className="text-2xl font-bold text-gray-900">
            {hasSharedSuccessfully ? '+1 guess unlocked 🎉' : `${interjection} ${t('shareForGuess.titleSuffix')}`}
          </h2>
          {!hasSharedSuccessfully && (
            <p className="text-gray-600 mt-3">
              {word ? (
                <>
                  Share your guess <span className="font-bold">{word.toUpperCase()}</span> to unlock{' '}
                  <span className="font-bold text-success-600">+1 free guess</span> today!
                </>
              ) : (
                <>
                  Share to unlock <span className="font-bold text-success-600">+1 free guess</span> today!
                </>
              )}
            </p>
          )}
        </div>

        {/* Share button - transforms to success state after sharing */}
        {/* Held while the round state loads (usually a fraction of a
            second, at most SHARE_PRIZE_WAIT_MS), so the cast does not go
            out before its prize is known. */}
        <button
          onClick={handleShare}
          disabled={isSharing || isInstalling || hasSharedSuccessfully || roundStateLoading}
          className={`w-full text-lg flex items-center justify-center gap-3 ${
            hasSharedSuccessfully
              ? 'bg-green-500 text-white rounded-btn py-3 px-4 font-semibold cursor-default'
              : `btn-accent ${(isSharing || isInstalling || roundStateLoading) ? 'opacity-50 cursor-not-allowed' : ''}`
          }`}
        >
          {!isSharing && !hasSharedSuccessfully && (
            <img src="/FC-arch-icon.png" alt="Farcaster" className="w-3 h-3" />
          )}
          <span>
            {hasSharedSuccessfully ? '+1 guess granted' : isSharing ? 'Opening…' : 'Share your guess'}
          </span>
        </button>

        {/* Install section */}
        <div className="bg-gray-50 rounded-lg p-4 space-y-2">
          <p className="text-sm text-gray-700 font-medium">
            Install the mini app to get notified when:
          </p>
          <ul className="text-sm text-gray-600 space-y-1">
            <li className="flex items-center gap-2">
              <span className="text-green-500">✓</span>
              Someone finds the word (round ends)
            </li>
            <li className="flex items-center gap-2">
              <span className="text-green-500">✓</span>
              Your free guesses reset daily
            </li>
          </ul>
        </div>

        {/* Install button - becomes primary after successful share */}
        <button
          onClick={handleInstall}
          disabled={isSharing || isInstalling}
          className={`w-full flex items-center justify-center gap-2 ${
            hasSharedSuccessfully
              ? `btn-accent text-lg ${isInstalling ? 'opacity-50 cursor-not-allowed' : ''}`
              : `btn-secondary ${(isSharing || isInstalling) ? 'opacity-50 cursor-not-allowed' : ''}`
          }`}
        >
          <span>
            {isInstalling ? 'Installing…' : 'Install mini app'}
          </span>
        </button>

        {/* Skip */}
        <button
          onClick={handleDismiss}
          disabled={isSharing || isInstalling}
          className="w-full text-sm text-gray-400 hover:text-gray-500 transition-colors"
        >
          Not now
        </button>
      </div>
    </div>
  );
}
