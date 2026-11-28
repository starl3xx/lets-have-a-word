import { useState, useEffect, useRef, useMemo, useCallback, useLayoutEffect, ChangeEvent, KeyboardEvent, useTransition, type ReactNode } from 'react';
import { formatPrizeCompact, formatWordAmountCompact } from '../src/lib/prize-display';
import Head from 'next/head';
import { useRouter } from 'next/router';
import nextDynamic from 'next/dynamic';
import type { SubmitGuessResult, WheelWord, WheelResponse } from '../src/types';
import type { UserStateResponse } from './api/user-state';
import TopTicker from '../components/TopTicker';
import Wheel from '../components/Wheel';
import UserState from '../components/UserState';
import { hasSeenInstallPrompt } from '../src/lib/install-prompt';
import LetterBoxes from '../components/LetterBoxes';
import ResultBanner, { type ResultBannerVariant } from '../components/ResultBanner';
import FirstTimeOverlay from '../components/FirstTimeOverlay';
import OnboardingManager from '../components/OnboardingManager';
import GameKeyboard from '../components/GameKeyboard';
import RoundArchiveModal from '../components/RoundArchiveModal';
// Bonus Words Feature (hidden until NEXT_PUBLIC_BONUS_WORDS_UI_ENABLED=true)
const BONUS_WORDS_UI_ENABLED = process.env.NEXT_PUBLIC_BONUS_WORDS_UI_ENABLED === 'true';

// EVERY flag-gated modal and sheet loads via next/dynamic, ssr:false.
// They render only behind a click or a post-guess state flag, yet their
// static imports put ~50 KB gz of source in the main chunk that gates
// sdk.actions.ready() — pure splash-screen time for code nobody may open.
// The chunk downloads on first open instead (a beat of delay on slow
// networks, against every player's first load). Deliberately NOT dynamic:
// RoundArchiveModal and SuperguessPurchaseModal (mounted unguarded with an
// isOpen prop, so a bare conversion would fetch them right after hydration
// AND risk their open/close transitions), GamePausedBanner (can be part of
// the first paint on a paused day), and the always-mounted game chrome.
const SharePromptModal = nextDynamic(() => import('../components/SharePromptModal'), { ssr: false });
const InstallPromptModal = nextDynamic(() => import('../components/InstallPromptModal'), { ssr: false });
const WinnerShareCard = nextDynamic(() => import('../components/WinnerShareCard'), { ssr: false });
const StatsSheet = nextDynamic(() => import('../components/StatsSheet'), { ssr: false });
const ReferralSheet = nextDynamic(() => import('../components/ReferralSheet'), { ssr: false });
const FAQSheet = nextDynamic(() => import('../components/FAQSheet'), { ssr: false });
// Milestone 6.3: New components
const GuessPurchaseModal = nextDynamic(() => import('../components/GuessPurchaseModal'), { ssr: false });
const WordBonusModal = nextDynamic(() => import('../components/WordBonusModal'), { ssr: false });
const BonusWordWinModal = nextDynamic(() => import('../components/BonusWordWinModal'), { ssr: false });
// Milestone 14: Burn word celebration + $WORD sheet
const BurnWordModal = nextDynamic(() => import('../components/BurnWordModal'), { ssr: false });
const WordSheet = nextDynamic(() => import('../components/WordSheet'), { ssr: false });
// Milestone 9.5: Game paused banner
import GamePausedBanner, { parseOperationalError } from '../components/GamePausedBanner';
// Milestone 15: Superguess components
import SuperguessPurchaseModal from '../components/SuperguessPurchaseModal';
import SuperguessBar from '../components/SuperguessBar';
// AnotherGuessModal removed - when out of options, user just can't play anymore
// Dev mode fallback FID (used when Farcaster SDK doesn't provide a FID)
// Uses 6500 which is the dev mode FID defined in daily-limits.ts
const DEV_FALLBACK_FID = 6500;

/**
 * Check if dev mode is enabled on the client
 * Used to determine if we should use DEV_FALLBACK_FID
 */
function isClientDevMode(): boolean {
  if (typeof window === 'undefined') return false;
  return process.env.NEXT_PUBLIC_LHAW_DEV_MODE === 'true';
}
/**
 * Fetch with timeout and automatic retry
 *
 * Wraps fetch() with an AbortController-based timeout. If the request
 * times out or fails with a network error, retries once automatically.
 * This prevents the "SUBMITTING..." hang when Vercel/network is slow.
 *
 * @param url - Request URL
 * @param options - Standard fetch options (method, headers, body, etc.)
 * @param timeoutMs - Timeout per attempt in milliseconds (default: 12000)
 * @returns Response from fetch
 */
async function fetchWithRetry(
  url: string,
  options: RequestInit,
  timeoutMs = 20000,
): Promise<Response> {
  const attempt = async (isRetry: boolean): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      return response;
    } catch (error: any) {
      // Retry once on timeout or network failure (not on abort from unmount)
      if (!isRetry && (error.name === 'AbortError' || error.message === 'Failed to fetch')) {
        console.warn(`[fetchWithRetry] ${error.name === 'AbortError' ? 'Timeout' : 'Network error'} on first attempt, retrying...`);
        return attempt(true);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  return attempt(false);
}

import { triggerHaptic, haptics } from '../src/lib/haptics';
// word-validation, NOT word-lists: word-lists imports 'crypto' for answer
// selection, and importing it from client code inlines Next's ~100 KB gz
// crypto polyfill into the route bundle.
import { isValidGuessForTyping, getWordsForRound } from '../src/lib/word-validation';
// The full public word list, already in this bundle via word-validation.
// Used to paint the wheel instantly instead of waiting a round trip for
// /api/wheel to send back the same words.
import { WORDS } from '../src/data/guess_words_clean';
import { getInputState, getErrorMessage, isGuessButtonEnabled, type InputState } from '../src/lib/input-state';
import { useInputStateHaptics } from '../src/lib/input-state-haptics';
import { useModalDecision } from '../src/hooks/useModalDecision';
import { useGuessInput } from '../src/hooks/useGuessInput';
import { useIsInMiniApp } from '../src/hooks/useIsInMiniApp';
import {
  requestQuickAuthToken,
  requestFarcasterFallbackSession,
  forgetFarcasterFallbackSession,
} from '../src/lib/hostActions';
import { PLAYER_SESSION_HEADER } from '../src/lib/playerSession';
import { markKeydown, markInputPainted } from '../src/lib/perf-debug';
import sdk, { quickAuth } from '@farcaster/miniapp-sdk';
import confetti from 'canvas-confetti';
import { WagmiProvider, useAccount } from 'wagmi';
import { useWalletSignIn } from '../src/hooks/useWalletSignIn';
import { playerSessionHeaders } from '../src/lib/playerSessionClient';
import { noteServerBuildSha, reloadIfStale, useReloadHold } from '../src/lib/buildFreshness';
import { LinkAccountPrompt, hasSeenLinkPrompt } from '../components/AccountLinkCard';
import { isWalletFid } from '../src/lib/wallet-fid';
// Dynamic, ssr:false, NOT a static import: @base-org/account-ui embeds the
// BaseSans font as a 47 KB gz base64 chunk, and a static import puts it on
// every player's first load — including miniapp players who can never see
// this button. It renders only on the signed-out plain-web branch below.
// The placeholder matches the sealed button's 56px height so nothing shifts.
const SignInWithBaseButton = nextDynamic(
  () => import('@base-org/account-ui/react').then((m) => m.SignInWithBaseButton),
  {
    ssr: false,
    loading: () => (
      <div className="h-14 w-full rounded-[8px] bg-gray-200 animate-pulse" aria-hidden="true" />
    ),
  }
);
// Per-icon subpaths, not the '@phosphor-icons/react' barrel. Phosphor is not
// in Next's default optimizePackageImports list (lucide-react is, and that is
// now gone), so a barrel import pulls the whole 9,000-icon set into the dev
// bundle and leans on production tree-shaking to undo it. These two paths
// resolve through the package's './dist/ssr/*' export to one module each.
// InfoIcon/WarningCircleIcon rather than Info/WarningCircle: the bare names
// are still exported but marked @deprecated in v2.
import { InfoIcon } from '@phosphor-icons/react/dist/ssr/Info';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/ssr/WarningCircle';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { config } from '../src/config/wagmi';
import { WORD_POOL_URL } from '../config/economy';

// Create a client for React Query
const queryClient = new QueryClient();

/**
 * Track notification opens for Neynar developer portal analytics
 *
 * This is a manual implementation that replaces MiniAppProvider, which caused
 * SDK conflicts when used alongside direct @farcaster/miniapp-sdk usage.
 *
 * When a user opens the app via a notification, Neynar adds UTM params:
 * - utm_source=neynar
 * - utm_campaign=<campaign_id>
 *
 * We detect these and POST to our backend proxy (which adds the API key).
 */
/**
 * " +5.70M $WORD" for a find whose amount is known, or "" when it is not.
 *
 * A bonus word paid a flat 5M through round 33 and has paid $1.50 priced by
 * oracle since round 34, so there is no constant to fall back on. Returning ""
 * states nothing rather than stating the old number. Guarded because the
 * amount arrives as a string from the API.
 */
function bonusRewardSuffix(rewardWei: string | null | undefined): string {
  if (!rewardWei) return '';
  try {
    return ` +${formatWordAmountCompact(BigInt(rewardWei))} $WORD`;
  } catch {
    return '';
  }
}

function trackNotificationOpen(userFid: number, appFid?: number): void {
  if (typeof window === 'undefined') return;

  try {
    const params = new URLSearchParams(window.location.search);
    const utmSource = params.get('utm_source');
    const campaignId = params.get('utm_campaign');

    // Only track if this is a Neynar notification open
    if (utmSource !== 'neynar' || !campaignId) {
      return;
    }

    console.log(`[Analytics] Tracking notification open: campaign=${campaignId}, fid=${userFid}`);

    // Fire-and-forget POST to our proxy endpoint (adds API key server-side)
    fetch('/api/track-notification-open', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        campaign_id: campaignId,
        fid: userFid,
        app_fid: appFid,
      }),
    }).then(response => {
      if (response.ok) {
        console.log('[Analytics] Notification open tracked successfully');
      } else {
        console.warn('[Analytics] Failed to track notification open:', response.status);
      }
    }).catch(error => {
      console.warn('[Analytics] Error tracking notification open:', error);
    });
  } catch (error) {
    // Silently fail - analytics shouldn't break the app
    console.warn('[Analytics] Error in trackNotificationOpen:', error);
  }
}

/**
 * GameContent - Main game component
 *
 * IMPORTANT: This component uses wagmi and @farcaster/miniapp-sdk, which are
 * client-side only libraries. They are NOT compatible with server-side rendering.
 * The parent Home component wraps this with WagmiProvider to scope these dependencies
 * to the game page only, preventing them from affecting other pages like /admin/analytics.
 */
function GameContent() {
  // Router for dev query params
  const router = useRouter();

  /**
   * The keyboard's real height, measured rather than assumed.
   *
   * The content column has to reserve room for the fixed keyboard, and it used
   * to do that with a constant: `13rem + env(safe-area-inset-bottom)`. The
   * keyboard sizes itself differently — `max(1.5rem, env(safe-area-inset-bottom))`
   * — so it ABSORBS the inset where the content ADDS it. On a host that reports
   * a bottom inset (Base App's browser: 34px) the content gave away space the
   * keyboard never claimed, which squeezed the wheel until its outer words
   * clipped AND left a visible gap above the keys. The Farcaster webview
   * reports 0, so the two guesses happened to agree there and the bug only
   * showed in Base App.
   *
   * Measuring ends the whole class of bug: whatever the keyboard is, in any
   * host, is exactly what gets reserved.
   */
  const [keyboardHeight, setKeyboardHeight] = useState<number | null>(null);
  const keyboardResizeRef = useRef<ResizeObserver | null>(null);

  // A callback ref, not an effect: the keyboard is below an early return, so
  // it mounts LATER than this component does. A `[]` effect would run while
  // the node is still null and never see it.
  const measureKeyboard = useCallback((node: HTMLDivElement | null) => {
    keyboardResizeRef.current?.disconnect();
    keyboardResizeRef.current = null;
    if (!node) return;

    const apply = () => {
      const height = node.getBoundingClientRect().height;
      if (height <= 0) return;
      // Ignore sub-pixel noise so a resize cannot ping-pong renders.
      setKeyboardHeight((prev) => (prev !== null && Math.abs(prev - height) < 0.5 ? prev : height));
    };

    apply();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(apply);
      observer.observe(node);
      keyboardResizeRef.current = observer;
    }
  }, []);

  useEffect(() => () => keyboardResizeRef.current?.disconnect(), []);

  // Word input state - now managed as array of 5 letters (Milestone 4.3)
  const [letters, setLetters] = useState<string[]>(['', '', '', '', '']);

  // A stale-runtime reload can otherwise land while the player is mid-word —
  // the poll that discovers the skew fires up to 15s after arrival, well
  // after typing can start, and letters live only in this state. Held until
  // the boxes are empty again; the reload then happens at the next
  // opportunity. (reloadIfStale in the 401 handler bypasses this on purpose:
  // there, the guess already failed on stale code.)
  useReloadHold(letters.some((letter) => letter !== ''));

  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<SubmitGuessResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Milestone 6.4.2: Deferred wheel update for instant input responsiveness
  // Wheel updates are marked as transitions (low priority) to prevent blocking input rendering
  const [wheelCurrentGuess, setWheelCurrentGuess] = useState<string>('');
  const [isPendingWheelUpdate, startWheelTransition] = useTransition();

  // Farcaster context
  const [fid, setFid] = useState<number | null>(null);
  /**
   * Whether we are inside a mini app host is the SDK's own question to answer,
   * not something to infer from "did a context arrive within 2 seconds".
   *
   * The old inference latched: one slow handshake set isInMiniApp false
   * permanently, the effect never re-ran, and a real player was stranded on the
   * browser landing page for the whole session. useIsInMiniApp re-asks after a
   * false and caches only a confirmed true, which is the behaviour the SDK
   * itself documents.
   *
   * The probe is not the only evidence, though. useIsInMiniApp runs its OWN
   * `sdk.isInMiniApp()` race, separate from the `sdk.context` read below, so on
   * a slow host the two can disagree: the context can come back with a real
   * user FID while the probe has already settled false. A context bearing a
   * user FID only ever comes from a host, so treat it as proof and OR it in —
   * otherwise a player could be authenticated, tracked and referred, and still
   * be shown the landing page. That is the same stranding, reached by a
   * different route.
   */
  const { inMiniApp: probedInMiniApp, resolved: hasCheckedContext } = useIsInMiniApp();
  const [contextProvedHost, setContextProvedHost] = useState(false);
  const isInMiniApp = probedInMiniApp || contextProvedHost;

  // Get connected wallet from Wagmi for $WORD bonus check
  const { address: connectedWalletAddress } = useAccount();

  // Wallet sign-in (SIWE) — the Base App door. Enabled only once we know we are
  // NOT in a Farcaster host, so a Farcaster player never makes the /api/auth/me
  // call and their path is untouched.
  const walletSignIn = useWalletSignIn(hasCheckedContext && !isInMiniApp);

  // Effective FID: real Farcaster FID, then a wallet-native player, then the
  // dev fallback.
  //
  // Farcaster stays first. A player holding both credentials is the same person
  // either way, but their Farcaster FID is the one carrying their history, and
  // resolveRequestFid resolves the server side in exactly this order too — the
  // two must not disagree about who is playing.
  const effectiveFid = useMemo(() => {
    if (fid) return fid;
    if (walletSignIn.fid) return walletSignIn.fid;
    if (isClientDevMode()) return DEV_FALLBACK_FID;
    return null;
  }, [fid, walletSignIn.fid]);

  // Wheel state (Milestone 2.3, updated Milestone 4.10)
  // Initialized from the bundled word list, every word unguessed — the
  // exact shape /api/wheel serves between rounds, so nothing about the
  // answer leaks that was not already public. The wheel paints immediately
  // instead of showing "Loading..." for a full API round trip; the fetch
  // below replaces this with the authoritative statuses when it lands.
  // Lazy initializer, so the word objects allocate once, not every render.
  const [wheelWords, setWheelWords] = useState<WheelWord[]>(() =>
    WORDS.map((word) => ({ word, status: 'unguessed' as const }))
  );
  const [wheelStartIndex, setWheelStartIndex] = useState<number | null>(null);
  // The live round's id, from /api/wheel. Only the typing hint reads it (see
  // isValidGuessForTyping). Not `currentRoundId` below, which is the archive
  // modal's round. /api/wheel sends 0 between rounds and in dev mode, which
  // is not stored: the hint treats "unknown" as "either list counts".
  const [liveRoundId, setLiveRoundId] = useState<number | null>(null);
  // The round the wheel's words and statuses belong to: set when an
  // /api/wheel response applies, and when the wrong-guess poll rebuilds the
  // wheel for a round it does not show yet. Null: the instant paint above.
  const wheelRoundIdRef = useRef<number | null>(null);
  // Round ids only go up, so both of these move forward only. A response
  // for an OLDER round than the wheel shows (a CDN-cached poll, or a slow
  // /api/wheel that lands after a newer one) is stale and must not roll the
  // wheel, or the typing hint's round, back.
  const isOlderThanWheelRound = (roundId: number) =>
    roundId > 0 && wheelRoundIdRef.current !== null && roundId < wheelRoundIdRef.current;
  const noteLiveRound = (roundId: number) => {
    if (roundId <= 0) return;
    if (wheelRoundIdRef.current === null || roundId > wheelRoundIdRef.current) wheelRoundIdRef.current = roundId;
    setLiveRoundId((prev) => (prev === null || roundId > prev ? roundId : prev));
  };

  // Milestone 6.7.1: Track wrong guess count to skip unnecessary updates
  const lastWrongGuessCountRef = useRef<number>(0);
  const WRONG_GUESS_POLL_INTERVAL_MS = 60000; // 60 seconds

  // The full /api/user-state response, owned HERE and passed to UserState as
  // a prop. There used to be a second, independent fetch inside UserState.tsx
  // (see refreshUserState below for why that was a referral bug, not just
  // waste); the remount-key trigger it needed is gone with it.
  const [userStateData, setUserStateData] = useState<UserStateResponse | null>(null);

  // User guess count state (Milestone 4.6)
  const [hasGuessesLeft, setHasGuessesLeft] = useState(true);

  // Round status - disabled input when no active round
  const [hasActiveRound, setHasActiveRound] = useState(true);

  // Share modal state (Milestone 4.2)
  const [showShareModal, setShowShareModal] = useState(false);
  const [pendingShareResult, setPendingShareResult] = useState<SubmitGuessResult | null>(null);

  // Install prompt modal state (post-guess prompt for non-installed users)
  const [showInstallPromptModal, setShowInstallPromptModal] = useState(false);
  const [showLinkPrompt, setShowLinkPrompt] = useState(false);
  const [hasMiniAppInstalled, setHasMiniAppInstalled] = useState<boolean | null>(null);

  // Winner share card state (Milestone 4.14)
  const [showWinnerShareCard, setShowWinnerShareCard] = useState(false);
  const [winnerData, setWinnerData] = useState<{ word: string; roundId: number; prizeDisplay: string } | null>(null);

  // UX state (Milestone 4.3)
  const [isShaking, setIsShaking] = useState(false);
  const [showFirstTimeOverlay, setShowFirstTimeOverlay] = useState(false);
  const [showStatsSheet, setShowStatsSheet] = useState(false);
  const [showReferralSheet, setShowReferralSheet] = useState(false);
  const [showFAQSheet, setShowFAQSheet] = useState(false);
  const [showTutorial, setShowTutorial] = useState(false);
  const [boxResultState, setBoxResultState] = useState<'typing' | 'wrong' | 'correct'>('typing');
  const [hideStateError, setHideStateError] = useState(false);

  /**
   * Milestone 6.7.1: Incorrect banner state machine
   * - 'none': No incorrect banner visible
   * - 'active': Bright red error, input locked visually
   * - 'faded': Softer gray banner showing context, input ready again
   * - 'fading_out': Gray banner fading out to transparent
   */
  type IncorrectState = 'none' | 'active' | 'faded' | 'fading_out';
  const [incorrectState, setIncorrectState] = useState<IncorrectState>('none');
  const [lastSubmittedGuess, setLastSubmittedGuess] = useState<string | null>(null);
  const incorrectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadedDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadeoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Milestone 6.7.1: Duration for incorrect state transitions
  const INCORRECT_ACTIVE_DURATION_MS = 1500; // Red state: 1.5s
  const INCORRECT_FADED_DURATION_MS = 1500; // Gray state: 1.5s
  const INCORRECT_FADEOUT_DURATION_MS = 1000; // Fade out: 1s

  // Browser fallback: Live round stats for landing page
  const [browserFallbackStats, setBrowserFallbackStats] = useState<{
    roundId: number;
    prizePoolEth: string;
    // From /api/round-state. Optional because a payload cached from before the
    // field shipped arrives without it, and those rounds are ETH.
    prizeCurrency?: 'eth' | 'word';
    prizePoolWord?: string;
    globalGuessCount: number;
    playerCount: number;
  } | null>(null);

  // $WORD token data for splash page
  const [wordTokenData, setWordTokenData] = useState<{ marketCap: string; priceChange24h?: string } | null>(null);

  // Round Archive modal state (Milestone 5.4)
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [currentRoundId, setCurrentRoundId] = useState<number | undefined>(undefined);

  // Quick Auth token for secure authentication (JWT from Farcaster auth server)
  const [authToken, setAuthToken] = useState<string | null>(null);

  // Milestone 6.3: Guess purchase modal state
  const [showGuessPurchaseModal, setShowGuessPurchaseModal] = useState(false);
  const [showWordModal, setShowWordModal] = useState(false);
  // Bonus Words Feature: Modal for bonus word win celebration
  const [showBonusWordWinModal, setShowBonusWordWinModal] = useState(false);
  const [bonusWordWinData, setBonusWordWinData] = useState<{ word: string; rewardWei: string | null; txHash: string | null; spectator?: boolean } | null>(null);
  // Milestone 14: Burn word modal state
  const [showBurnWordModal, setShowBurnWordModal] = useState(false);
  const [burnWordData, setBurnWordData] = useState<{ word: string; burnAmount: string; txHash: string | null } | null>(null);
  // Milestone 14: $WORD sheet state
  const [showWordSheet, setShowWordSheet] = useState(false);
  // Milestone 15: Superguess state
  const [showSuperguessModal, setShowSuperguessModal] = useState(false);
  const [superguessActive, setSuperguessActive] = useState(false);
  const [superguessEligible, setSuperguessEligible] = useState(false);
  const [isSuperguessing, setIsSuperguessing] = useState(false);
  const [superguessState, setSuperguessState] = useState<{
    guessesUsed: number;
    guessesAllowed: number;
    expiresAt: string;
    username?: string;
    guessLog?: Array<{ word: string; result: string; timestamp: string }>;
  } | null>(null);
  const [spectatorLastGuess, setSpectatorLastGuess] = useState<{ word: string; result: string } | null>(null);
  const lastSeenGuessCountRef = useRef(0);
  const lastGuessLogRef = useRef<Array<{ word: string; result: string }>>([]);
  const isSuperguessActiveRef = useRef(false);
  const isSuperguessingSelfRef = useRef(false);
  // Keep refs in sync with state for use in polling closures
  useEffect(() => { isSuperguessActiveRef.current = superguessActive; }, [superguessActive]);
  useEffect(() => { isSuperguessingSelfRef.current = isSuperguessing; }, [isSuperguessing]);
  // Transition message shown for 5 seconds after Superguess ends
  const [superguessEndedMessage, setSuperguessEndedMessage] = useState<string | null>(null);
  const [canClaimShareBonus, setCanClaimShareBonus] = useState(true); // Whether user has already claimed share bonus today
  const [isWordTokenHolder, setIsWordTokenHolder] = useState(false); // For winner share card
  const [currentJackpotEth, setCurrentJackpotEth] = useState('0.00'); // For winner share card
  const [paidPacksPurchased, setPaidPacksPurchased] = useState(0); // Packs purchased today
  const [maxPaidPacksPerDay, setMaxPaidPacksPerDay] = useState(3); // Max packs allowed per day

  // Milestone 6.3: Modal decision hook for daily guess flow
  const {
    decideModal,
    markShareModalSeen,
    markPackModalSeen,
  } = useModalDecision();

  // Milestone 9.5: Game paused/operational error state
  const [operationalError, setOperationalError] = useState<{
    code: string;
    reason?: string;
  } | null>(null);


  /**
   * Milestone 6.7.1: Cleanup incorrect timers on unmount or round change
   */
  useEffect(() => {
    return () => {
      if (incorrectTimerRef.current) {
        clearTimeout(incorrectTimerRef.current);
      }
      if (fadedDismissTimerRef.current) {
        clearTimeout(fadedDismissTimerRef.current);
      }
      if (fadeoutTimerRef.current) {
        clearTimeout(fadeoutTimerRef.current);
      }
    };
  }, []);

  /**
   * Get Farcaster context on mount and signal ready
   * NOTE: @farcaster/miniapp-sdk is ONLY imported here (main game page)
   * It should NEVER be imported in _app.tsx, admin pages, or server-side code
   * because it's not compatible with Node.js server environment
   *
   * OPTIMIZATION: Start auth token request in parallel with context processing
   * to reduce total initialization time by ~500ms
   */
  useEffect(() => {
    // Signal ready immediately - don't wait for context
    // This dismisses the host splash screen right away
    sdk.actions.ready();

    let cancelled = false;

    // Read the remote context property ONCE. It is a comlink getter, so every
    // access posts a fresh message to the host; holding the promise lets the
    // late path await the same request the race already started.
    const contextPromise = sdk.context;
    type FarcasterContext = Awaited<typeof contextPromise>;

    /**
     * Everything that must happen when a real context arrives. Defined once so
     * the fast path and the late path cannot drift apart — an earlier fix that
     * only re-set the FID would have silently dropped notification tracking,
     * cast-embed referral capture and Quick Auth.
     */
    const applyContext = (context: FarcasterContext | null) => {
      if (cancelled || !context?.user?.fid) return;

      // Set FID immediately so dependent effects can start
      setFid(context.user.fid);
      // A context carrying a user FID only comes from a host, so this is
      // independent proof of one — see the note on isInMiniApp above.
      setContextProvedHost(true);
      console.log('Farcaster FID:', context.user.fid);

      // Track notification opens for Neynar analytics (manual implementation)
      // This replaces MiniAppProvider which caused SDK conflicts
      trackNotificationOpen(context.user.fid, context.client?.clientFid);

      // Extract referral from SDK context.location.embed (non-blocking)
      // When opened from a cast embed, the host stores the original URL here (not in window.location)
      const location = context.location as { type?: string; embed?: string } | undefined;
      if (location?.type === 'cast_embed' && location.embed) {
        try {
          const embedUrl = new URL(location.embed);
          const refParam = embedUrl.searchParams.get('ref');
          if (refParam) {
            const refFid = parseInt(refParam, 10);
            if (!isNaN(refFid) && refFid > 0 && !sessionStorage.getItem('referrerFid')) {
              sessionStorage.setItem('referrerFid', refFid.toString());
              console.log(`[Referral] Captured from SDK context.location.embed: ${refFid}`);
            }
          }
        } catch (e) {
          console.error('[Referral] Failed to parse embed URL:', e);
        }
      }

      // Get Quick Auth token in background (non-blocking)
      // This happens transparently without user interaction
      quickAuth.getToken().then(({ token }) => {
        if (token) {
          setAuthToken(token);
          console.log('[QuickAuth] Token obtained successfully');
        } else {
          console.warn('[QuickAuth] No token returned');
        }
      }).catch((authError) => {
        console.error('[QuickAuth] Failed to get token:', authError);
        // Continue without auth token - will fall back to other auth methods
      });
    };

    const getFarcasterContext = async () => {
      // Timeout helper - sdk.context can hang indefinitely outside a host
      const timeoutPromise = new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), 2000);
      });

      try {
        // Race between SDK context and timeout
        const context = await Promise.race([contextPromise, timeoutPromise]);
        if (context?.user?.fid) {
          applyContext(context);
          return;
        }

        if (isClientDevMode()) {
          console.log('Dev mode enabled, using fallback FID');
          setFid(12345); // Dev fallback
        }

        // The 2s race is a RENDERING BUDGET, not a verdict. Losing it used to
        // mean "not in a mini app, forever" — the losing promise was discarded
        // and nothing re-checked, so a host that handshook slowly stranded a
        // real player on the browser landing page. Keep waiting on the same
        // request instead; whether we are in a host is useIsInMiniApp's call.
        contextPromise
          .then((late) => applyContext(late))
          .catch(() => {
            console.log('Not in Farcaster context');
          });
      } catch (error) {
        console.log('Not in Farcaster context');
        if (isClientDevMode()) {
          console.log('Dev mode enabled, using fallback FID');
          setFid(12345); // Dev fallback
        }
      }
    };

    getFarcasterContext();

    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * Capture referral from window.location (fallback for non-Warpcast contexts)
   * Primary capture happens in getFarcasterContext from sdk.context.location.embed
   */
  useEffect(() => {
    // Only use window.location as fallback if not already captured from SDK context
    if (sessionStorage.getItem('referrerFid')) return;

    const urlParams = new URLSearchParams(window.location.search);
    const refParam = urlParams.get('ref');
    if (refParam) {
      const refFid = parseInt(refParam, 10);
      if (!isNaN(refFid) && refFid > 0) {
        sessionStorage.setItem('referrerFid', refFid.toString());
        console.log(`[Referral] Captured from window.location: ${refFid}`);
      }
    }
  }, []);

  /**
   * Fetch live round stats for browser fallback landing page
   * Only runs when user is in a browser (not mini app) and not in dev mode
   */
  useEffect(() => {
    if (!hasCheckedContext || isInMiniApp || isClientDevMode()) return;

    const fetchStats = async () => {
      try {
        const [roundRes, guessersRes] = await Promise.all([
          fetch('/api/round-state'),
          fetch('/api/round/top-guessers'),
        ]);

        // Header, not body: present on the 204 no-active-round response too.
        noteServerBuildSha(roundRes.headers.get('x-lhaw-server-build'));

        if (roundRes.ok) {
          const roundData = await roundRes.json();
          const guessersData = guessersRes.ok ? await guessersRes.json() : { uniqueGuessersCount: 0 };

          setBrowserFallbackStats({
            roundId: roundData.roundId,
            prizePoolEth: roundData.prizePoolEth,
            prizeCurrency: roundData.prizeCurrency,
            prizePoolWord: roundData.prizePoolWord,
            globalGuessCount: roundData.globalGuessCount,
            playerCount: guessersData.uniqueGuessersCount || 0,
          });
        }
      } catch (error) {
        console.error('Error fetching browser fallback stats:', error);
      }
    };

    fetchStats();

    // Fetch $WORD token data
    fetch('/api/word-tokenomics')
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (parseFloat(data?.marketCap) > 0) setWordTokenData({ marketCap: data.marketCap, priceChange24h: data.priceChange24h }); })
      .catch(() => {});
  }, [hasCheckedContext, isInMiniApp]);

  /**
   * Check if user has seen intro overlay (Milestone 4.3)
   * NOTE: In production, OnboardingManager now handles this via /api/onboarding/status
   * This effect is only for dev mode testing
   */
  useEffect(() => {
    // In dev mode, always show the tutorial overlay for testing
    // Skip when Superguess preview params are active (they need a clean screen)
    const hasSuperguessParam = typeof window !== 'undefined' &&
      (new URLSearchParams(window.location.search).has('forceSuperguess') ||
       new URLSearchParams(window.location.search).has('forceSpectator') ||
       new URLSearchParams(window.location.search).has('forceSuperguessModal'));
    if (isClientDevMode() && effectiveFid && !hasSuperguessParam) {
      setShowFirstTimeOverlay(true);
    }
    // In production, OnboardingManager handles the full onboarding flow
    // including both "How It Works" and OG Hunter thanks modals
  }, [effectiveFid]);

  /**
   * Fetch mini app install status for post-guess install prompt
   * Used to determine if we should show InstallPromptModal after first guess
   */
  useEffect(() => {
    if (!effectiveFid) return;

    const fetchInstallStatus = async () => {
      try {
        const response = await fetch(`/api/onboarding/status?fid=${effectiveFid}`);
        if (response.ok) {
          const data = await response.json();
          setHasMiniAppInstalled(data.hasMiniAppInstalled ?? false);
        }
      } catch (error) {
        console.error('[InstallStatus] Error fetching install status:', error);
        // Default to true on error to avoid showing the modal
        setHasMiniAppInstalled(true);
      }
    };

    fetchInstallStatus();
  }, [effectiveFid]);

  /**
   * Dev mode: Show InstallPromptModal immediately when ?forceInstallPrompt=1
   * Bypasses the need to make a guess to see the modal
   */
  useEffect(() => {
    if (router.query.forceInstallPrompt === '1' && effectiveFid) {
      // Create a mock result to show in the modal
      setPendingShareResult({
        status: 'incorrect',
        word: 'TESTS',
        message: 'Not the winning word, but you\'re getting closer!',
        userGuessCount: 1,
        globalGuessCount: 100,
      });
      setShowInstallPromptModal(true);
    }
  }, [router.query.forceInstallPrompt, effectiveFid]);

  /**
   * Dev mode: Show GuessPurchaseModal immediately when ?forcePurchaseModal=1
   * Bypasses the need to be out of guesses to see the modal
   */
  useEffect(() => {
    if (router.query.forcePurchaseModal === '1' && effectiveFid) {
      setShowGuessPurchaseModal(true);
    }
  }, [router.query.forcePurchaseModal, effectiveFid]);

  /**
   * Superguess UI preview query params (client-side only, NO server calls)
   * ?forceSuperguessModal=1 — opens the purchase modal
   * ?forceSuperguess=1 — shows the active Superguesser bar with mock timer
   * ?forceSpectator=1 — shows the spectator overlay with mock data
   */
  useEffect(() => {
    if (!router.isReady) return;

    if (router.query.forceSuperguessModal === '1') {
      setShowSuperguessModal(true);
    }

    if (router.query.forceSuperguess === '1') {
      // Pure client-side mock — no DB writes
      const mockExpiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      setIsSuperguessing(true);
      setSuperguessActive(false);
      setSuperguessState({
        guessesUsed: 3,
        guessesAllowed: 25,
        expiresAt: mockExpiresAt,
      });
    }

    if (router.query.forceSpectator === '1') {
      // Pure client-side mock — no DB writes
      const mockExpiresAt = new Date(Date.now() + 7 * 60 * 1000).toISOString();
      const now = Date.now();
      setSuperguessActive(true);
      setIsSuperguessing(false);
      setSuperguessState({
        guessesUsed: 3,
        guessesAllowed: 25,
        expiresAt: mockExpiresAt,
        username: 'demouser',
        guessLog: [
          { word: 'CRANE', result: 'incorrect', timestamp: new Date(now - 60000).toISOString() },
          { word: 'SLATE', result: 'incorrect', timestamp: new Date(now - 40000).toISOString() },
          { word: 'MOIST', result: 'incorrect', timestamp: new Date(now - 20000).toISOString() },
        ],
      });
      // Show the latest guess in letter boxes immediately
      lastSeenGuessCountRef.current = 2; // Show the 3rd guess as "new"
      setTimeout(() => {
        setLetters(['M', 'O', 'I', 'S', 'T']);
        setBoxResultState('wrong');
        setTimeout(() => {
          setLetters(['', '', '', '', '']);
          setBoxResultState('typing');
        }, 2500);
      }, 500);
    }
  }, [router.isReady, router.query.forceSuperguessModal, router.query.forceSuperguess, router.query.forceSpectator]);

  /**
   * Fetch wheel words on mount (Milestone 2.3, updated Milestone 4.10)
   * Wheel now returns all GUESS_WORDS with per-word status
   */
  useEffect(() => {
    const fetchWheelWords = async () => {
      try {
        const response = await fetch('/api/wheel');
        if (response.ok) {
          const data: WheelResponse = await response.json();
          if (isOlderThanWheelRound(data.roundId)) return;
          if (data.words && data.words.length > 0) {
            noteLiveRound(data.roundId);
            // MERGE, never blind-replace: the wheel is playable while this
            // response is in flight, so a guess (local status update or the
            // post-guess refetch) can land first — and a pre-guess snapshot
            // replacing it would flip freshly guessed words back to
            // unguessed until the next poll. Statuses only escalate within
            // a round, so a word the client already knows as wrong/winner
            // keeps that over an incoming 'unguessed'. Word order is
            // identical on both sides (proven; same sorted list), so the
            // index-aligned compare is safe — any shape mismatch falls back
            // to trusting the server wholesale. The post-guess refetch
            // keeps its blind replace: it is the fresh-round reset path.
            setWheelWords((prev) => {
              if (prev.length !== data.words.length) return data.words;
              return data.words.map((incoming, i) => {
                const known = prev[i];
                return known.word === incoming.word &&
                  incoming.status === 'unguessed' &&
                  known.status !== 'unguessed'
                  ? known
                  : incoming;
              });
            });
          } else {
            console.warn('Wheel API returned empty words array');
          }
        } else {
          console.error('Wheel API returned non-OK status:', response.status);
        }
      } catch (error) {
        console.error('Error fetching wheel words:', error);
        // Don't clear wheelWords on error - the instant all-unguessed wheel
        // stays up, and the wrong-guess poll fills statuses in over time
      }
    };

    fetchWheelWords();
  }, []); // Fetch once on mount - API handles all state derivation

  /**
   * Milestone 6.7.1: Poll for wrong guess updates every 60 seconds
   * This allows users to see other players' wrong guesses in near-real-time
   * without the bandwidth cost of fetching the full wheel
   */
  useEffect(() => {
    const pollWrongGuesses = async () => {
      try {
        const response = await fetch('/api/wheel/wrong-guesses');
        if (!response.ok) return;

        const data = await response.json();
        const roundId: number = typeof data.roundId === 'number' ? data.roundId : 0;

        // A round the wheel does not show yet: a new round started while the
        // app was open, or /api/wheel never landed and the instant paint is
        // still the current list rather than the live round's (round 40 plays
        // with its own list: see src/data/words_through_round_40.ts). Rebuild
        // from that round's list and mark its wrong guesses. 0 means no active
        // round (or dev mode), which changes nothing. An OLDER round is a stale
        // response and is ignored outright: its wrong guesses are not this
        // round's.
        if (isOlderThanWheelRound(roundId)) return;
        if (roundId > 0 && roundId !== wheelRoundIdRef.current) {
          noteLiveRound(roundId);
          lastWrongGuessCountRef.current = data.count;
          const wrong = new Set<string>(data.wrongGuesses);
          setWheelWords(getWordsForRound(roundId).map((word) => ({
            word,
            status: wrong.has(word) ? ('wrong' as const) : ('unguessed' as const),
          })));
          return;
        }

        // Skip processing if count hasn't changed
        if (data.count === lastWrongGuessCountRef.current) {
          return;
        }

        lastWrongGuessCountRef.current = data.count;

        // Build a Set for O(1) lookup
        const wrongGuessSet = new Set<string>(data.wrongGuesses);

        // Update wheel words with new wrong statuses
        setWheelWords(prevWords => {
          if (prevWords.length === 0) return prevWords;

          let hasChanges = false;
          const updatedWords = prevWords.map(word => {
            // Only update unguessed words to wrong (don't override winner)
            if (word.status === 'unguessed' && wrongGuessSet.has(word.word)) {
              hasChanges = true;
              return { ...word, status: 'wrong' as const };
            }
            return word;
          });

          return hasChanges ? updatedWords : prevWords;
        });
      } catch (error) {
        // Silently fail - polling is best-effort
        console.debug('Wrong guess poll failed:', error);
      }
    };

    // Start polling — faster during Superguess so spectators see wheel updates quickly
    const pollInterval = (superguessActive && !isSuperguessing) ? 3000 : WRONG_GUESS_POLL_INTERVAL_MS;
    const intervalId = setInterval(pollWrongGuesses, pollInterval);

    // Cleanup on unmount or when Superguess state changes (restarts with new interval)
    return () => clearInterval(intervalId);
  }, [superguessActive, isSuperguessing]);

  // Track whether this is the first user state fetch (for dev mode reset)
  const isFirstUserStateFetchRef = useRef(true);

  // Monotonic sequences for user-state fetches. Responses can land out of
  // order (a slow no-wallet fetch racing the with-wallet refetch), and a
  // stale response applying last used to flip isWordTokenHolder back to
  // false until the next guess. Two counters, not one: comparing against the
  // latest ISSUED seq would discard an older success whenever the newest
  // call failed — on cold load the mount fetch and the wallet-connect
  // refetch overlap as the norm, and dropping the only good response left
  // the bar on its empty fallback until the next user action. So a response
  // applies iff nothing FRESHER has already applied.
  const userStateReqSeqRef = useRef(0);
  const userStateAppliedSeqRef = useRef(0);

  /**
   * THE one user-state fetch (Milestone 4.6 / 6.3; consolidated 2026-08-30).
   *
   * This used to be two independent callers — this effect and a second fetch
   * inside UserState.tsx — firing up to 4 requests per cold load and 3 per
   * incorrect guess. Worse than the waste: /api/user-state CREATES the user
   * row on first sight, and only this caller sends the `ref` param, so when
   * the ref-less duplicate won the creation race the row was born without
   * referrerFid. The Farcaster guess path can backfill it later, so the 5%
   * attribution was permanently lost whenever no ref-carrying guess followed
   * (a referred visitor who never guessed counted for nobody). One caller,
   * one request, always the superset params (ref + initialLoad + wallet).
   *
   * Returns the parsed response so the post-guess path can await THIS promise
   * for its modal decision instead of fetching again; null on any failure.
   */
  const refreshUserState = useCallback(async (): Promise<UserStateResponse | null> => {
    if (!effectiveFid) return null;

    const seq = ++userStateReqSeqRef.current;
    try {
      // Only pass initialLoad=true on first fetch to trigger dev mode reset
      const isInitialLoad = isFirstUserStateFetchRef.current;
      isFirstUserStateFetchRef.current = false;

      // Build URL with FID and wallet address for $WORD bonus check
      const params = new URLSearchParams();
      params.append('devFid', effectiveFid.toString());
      if (isInitialLoad) params.append('initialLoad', 'true');
      if (connectedWalletAddress) params.append('walletAddress', connectedWalletAddress);

      // Include referral parameter so user record is created with referrer
      const storedRef = sessionStorage.getItem('referrerFid');
      if (storedRef) {
        const refFid = parseInt(storedRef, 10);
        if (!isNaN(refFid) && refFid > 0) {
          params.append('ref', refFid.toString());
          console.log(`[Referral] Passing ref=${refFid} to user-state API`);
        }
      }

      // fetchWithRetry, not bare fetch: the guess bar has no other data
      // source, so one transient mobile network error at load must not
      // strand it on the fallback until the next user action.
      const response = await fetchWithRetry(`/api/user-state?${params.toString()}`, {}, 10000);
      if (!response.ok) return null;

      const data: UserStateResponse = await response.json();

      // A fresher response has already applied: hand the data to the
      // awaiting caller, but do not overwrite the newer state.
      if (seq <= userStateAppliedSeqRef.current) return data;
      userStateAppliedSeqRef.current = seq;

      setUserStateData(data);
      setHasGuessesLeft(data.totalGuessesRemaining > 0);
      // Milestone 6.3: Check if user can still claim share bonus
      setCanClaimShareBonus(!data.hasSharedToday);
      // Milestone 6.3: Check if user is $WORD holder
      setIsWordTokenHolder(data.isWordTokenHolder || false);
      // Milestone 6.3: Track pack purchases for modal decision logic
      setPaidPacksPurchased(data.paidPacksPurchased || 0);
      setMaxPaidPacksPerDay(data.maxPaidPacksPerDay || 3);
      // Milestone 15: Bootstrap Superguess state on page load/refresh
      if (data.isSuperguessing) {
        setIsSuperguessing(true);
        setSuperguessActive(false);
      }
      // Milestone 4.14 + dev mode: Set wheel start index ONLY on initial load
      // In dev mode, preserve the session's random position across refetches
      // (wheel should return to same position after guess, not get a new random)
      setWheelStartIndex(prev => {
        if (prev !== null) return prev; // Already set, keep session position
        return data.wheelStartIndex ?? prev;
      });
      return data;
    } catch (error) {
      console.error('Error fetching user guess count:', error);
      // Default to true to avoid blocking the user — but only when this is
      // the newest call AND no fresher response has applied real data.
      if (
        seq === userStateReqSeqRef.current &&
        seq > userStateAppliedSeqRef.current
      ) {
        setHasGuessesLeft(true);
        setCanClaimShareBonus(true);
      }
      return null;
    }
  }, [effectiveFid, connectedWalletAddress]);

  useEffect(() => {
    void refreshUserState();
  }, [refreshUserState]); // Re-fetch when FID or wallet changes (its deps)

  /**
   * CRITICAL: Create memoized Set of wrong guesses for O(1) lookup
   * Using wheelWords.some() would be O(n) through ~4,600 words on every keystroke!
   * This must be defined BEFORE the useEffects that use it.
   */
  const wrongGuessesSet = useMemo(() => {
    const set = new Set<string>();
    for (const w of wheelWords) {
      if (w.status === 'wrong') {
        set.add(w.word.toLowerCase());
      }
    }
    return set;
  }, [wheelWords]);

  /**
   * Milestone 6.4: Compute current input state and create centralized input control
   * These need to be defined early so handler functions can use them
   */
  const currentWord = useMemo(() => letters.join(''), [letters]);
  const isWordAlreadyGuessed = useMemo(() => {
    return currentWord.length === 5
      ? wrongGuessesSet.has(currentWord.toLowerCase())
      : false;
  }, [currentWord, wrongGuessesSet]);

  const currentInputState: InputState = useMemo(() => getInputState({
    letters,
    // Round-aware but fail-open: in round 40, or before the live round is
    // known, a word from either list types as valid, and /api/guess refuses
    // what the live round does not accept, with no guess consumed. Never
    // feed this `currentRoundId`: that is the archive modal's round.
    isInGuessList: currentWord.length === 5 ? isValidGuessForTyping(currentWord, liveRoundId) : true,
    isAlreadyGuessed: isWordAlreadyGuessed,
    isSubmitting: isLoading,
    hasGuessesLeft,
    resultState: boxResultState,
  }), [letters, currentWord, liveRoundId, isWordAlreadyGuessed, isLoading, hasGuessesLeft, boxResultState]);

  // Centralized input handling for consistent tap/input behavior
  const guessInputControl = useGuessInput({
    letters,
    inputState: currentInputState,
    disabled: isLoading,
  });

  /**
   * Milestone 6.4.2: Update wheel's current guess as a transition (low priority)
   * Milestone 6.4.6: Use requestIdleCallback for even better deferral
   * This prevents wheel updates from blocking input box rendering
   * Input boxes update immediately (high priority), wheel catches up afterwards
   */
  useEffect(() => {
    // Use requestIdleCallback if available, otherwise fall back to transition
    if (typeof requestIdleCallback !== 'undefined') {
      const id = requestIdleCallback(() => {
        startWheelTransition(() => {
          setWheelCurrentGuess(currentWord);
        });
      }, { timeout: 100 }); // Max 100ms delay
      return () => cancelIdleCallback(id);
    } else {
      startWheelTransition(() => {
        setWheelCurrentGuess(currentWord);
      });
    }
  }, [currentWord]);

  /**
   * Milestone 6.4.3: Mark input as painted for performance measurement
   * Uses useLayoutEffect to run synchronously after DOM updates
   * This allows measuring the time between keydown and first paint
   */
  useLayoutEffect(() => {
    // Mark that input boxes have been painted (for perf debugging)
    markInputPainted();
  }, [letters]);

  /**
   * Trigger shake when typing invalid words (Milestone 4.6, updated Milestone 4.10)
   * Provides immediate visual feedback for invalid state
   * Note: Haptics for invalid states are now handled by useInputStateHaptics hook (Milestone 4.7)
   * Milestone 6.4: Uses memoized currentInputState instead of recomputing
   */
  useEffect(() => {
    // Only trigger shake when in an invalid 5-letter state
    if (currentInputState === 'TYPING_FULL_INVALID_NONSENSE' ||
        currentInputState === 'TYPING_FULL_INVALID_ALREADY_GUESSED') {
      triggerShake();
    }
  }, [currentInputState]); // Trigger when input state changes to invalid

  /**
   * Hardware keyboard support for desktop (Milestone 4.4)
   * Milestone 6.4.3: Added performance marker for keydown events
   */
  useEffect(() => {
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      // Don't process if loading or if any modal/sheet is open.
      //
      // EVERY modal with a text field must be listed here, or this handler
      // preventDefaults A-Z and the field cannot be typed into. The link
      // prompt is the case that proved it: its whole purpose is entering a
      // code, and with it missing the only way in was the Paste button —
      // which is deliberately silent when a host refuses clipboard access, so
      // the prompt would simply have been unusable (Bugbot, PR #297).
      if (
        isLoading ||
        showStatsSheet ||
        showReferralSheet ||
        showFAQSheet ||
        showWordSheet ||
        showShareModal ||
        showFirstTimeOverlay ||
        showTutorial ||
        showLinkPrompt
      ) {
        return;
      }

      // Handle A-Z letters
      if (/^[a-zA-Z]$/.test(e.key)) {
        e.preventDefault();
        // Milestone 6.4.3: Mark keydown for performance measurement
        markKeydown();
        handleLetter(e.key);
        return;
      }

      // Handle backspace
      if (e.key === 'Backspace') {
        e.preventDefault();
        // Milestone 6.4.3: Mark keydown for performance measurement
        markKeydown();
        handleBackspace();
        return;
      }

      // Handle enter - submit guess (only if guess button would be enabled)
      if (e.key === 'Enter') {
        e.preventDefault();
        // Milestone 6.4: Respect same validation as GUESS button
        // Also block when no active round
        if (!isGuessButtonEnabled(currentInputState) || isLoading || !hasActiveRound) {
          return;
        }
        handleSubmit();
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [letters, isLoading, currentInputState, showStatsSheet, showReferralSheet, showFAQSheet, showWordSheet, showShareModal, showFirstTimeOverlay, showTutorial, showLinkPrompt, hasActiveRound]);

  /**
   * Auto-dismiss state error messages after 2 seconds
   * Milestone 6.4: Uses memoized currentInputState instead of recomputing
   */
  useEffect(() => {
    // Reset hide flag when letters change (show error again for new invalid input)
    setHideStateError(false);

    // Check if there's an error based on current input state
    const errorMsg = getErrorMessage(currentInputState);
    if (errorMsg) {
      // Show error for 2 seconds then hide it
      const timer = setTimeout(() => {
        setHideStateError(true);
      }, 2000);

      return () => clearTimeout(timer);
    }
  }, [currentInputState]); // Only depend on the memoized input state

  /**
   * Handle letter changes from LetterBoxes component (Milestone 4.3)
   * Milestone 6.7.1: Also clears incorrect state and timer when typing starts
   */
  const handleLettersChange = (newLetters: string[]) => {
    setLetters(newLetters);

    // Reset to typing state when user starts typing
    setBoxResultState('typing');

    // Milestone 6.7.1: Clear incorrect state when user starts typing
    if (incorrectState !== 'none') {
      // Cancel any pending timer
      if (incorrectTimerRef.current) {
        clearTimeout(incorrectTimerRef.current);
        incorrectTimerRef.current = null;
      }
      setIncorrectState('none');
      setLastSubmittedGuess(null);
    }

    // Clear previous result and errors when user starts typing
    if (result || errorMessage) {
      setResult(null);
      setErrorMessage(null);
    }
  };

  /**
   * Trigger shake animation (Milestone 4.3)
   */
  const triggerShake = () => {
    setIsShaking(true);
    setTimeout(() => setIsShaking(false), 400); // Match animation duration
  };

  /**
   * Handle letter input from GameKeyboard (Milestone 4.4)
   * Milestone 6.4: Uses centralized input control for consistent behavior
   * Milestone 6.4.6: Optimized for instant first-letter response
   */
  const handleLetter = (letter: string) => {
    // Fast path: inline the common case check to avoid hook overhead
    // Only call the hook for edge cases (error states, locked states)
    const filledCount = letters.filter(l => l !== '').length;

    // Quick rejection: row is full
    if (filledCount >= 5) return;

    // Show purchase modal if user is out of guesses and tries to type
    if (!hasGuessesLeft) {
      setShowGuessPurchaseModal(true);
      return;
    }

    // Quick rejection: locked or error states need full check
    if (isLoading || boxResultState === 'correct') {
      const newLetters = guessInputControl.handleLetter(letter);
      if (!newLetters) return;
      setLetters(newLetters);
    } else {
      // Fast path: directly compute new letters array
      const nextIndex = letters.findIndex(l => l === '');
      if (nextIndex === -1 || nextIndex >= 5) return;

      const newLetters = [...letters];
      newLetters[nextIndex] = letter.toUpperCase();
      setLetters(newLetters);
    }

    // Only update boxResultState if it's not already 'typing'
    if (boxResultState !== 'typing') {
      setBoxResultState('typing');
    }

    // Milestone 6.7.1: Clear incorrect state when user starts typing
    if (incorrectState !== 'none') {
      if (incorrectTimerRef.current) {
        clearTimeout(incorrectTimerRef.current);
        incorrectTimerRef.current = null;
      }
      setIncorrectState('none');
      setLastSubmittedGuess(null);
    }

    // Only clear result/error if they exist
    if (result) setResult(null);
    if (errorMessage) setErrorMessage(null);

    void haptics.keyTap();
  };

  /**
   * Handle backspace from GameKeyboard (Milestone 4.4)
   * Milestone 6.4: Uses centralized input control for consistent behavior
   * Milestone 6.4.6: Optimized to avoid redundant state updates
   * Milestone 6.7.1: Also clears incorrect state
   */
  const handleBackspace = () => {
    // Show purchase modal if user is out of guesses and tries to type
    if (!hasGuessesLeft) {
      setShowGuessPurchaseModal(true);
      return;
    }

    // Fast path: check if locked (don't allow backspace during submission or after winning)
    if (isLoading || boxResultState === 'correct') {
      const newLetters = guessInputControl.handleBackspace();
      if (!newLetters) return;
      setLetters(newLetters);
    } else {
      // Fast path: directly compute new letters array
      let lastFilledIndex = -1;
      for (let i = letters.length - 1; i >= 0; i--) {
        if (letters[i] !== '') {
          lastFilledIndex = i;
          break;
        }
      }

      // Nothing to delete
      if (lastFilledIndex < 0) return;

      const newLetters = [...letters];
      newLetters[lastFilledIndex] = '';
      setLetters(newLetters);
    }

    // Only update boxResultState if it's not already 'typing'
    if (boxResultState !== 'typing') {
      setBoxResultState('typing');
    }

    // Milestone 6.7.1: Clear incorrect state when user starts typing
    if (incorrectState !== 'none') {
      if (incorrectTimerRef.current) {
        clearTimeout(incorrectTimerRef.current);
        incorrectTimerRef.current = null;
      }
      setIncorrectState('none');
      setLastSubmittedGuess(null);
    }

    // Only clear result/error if they exist
    if (result) setResult(null);
    if (errorMessage) setErrorMessage(null);

    void haptics.keyBackspace();
  };

  /**
   * Submit guess to backend
   * Called when GUESS button is tapped or Enter is pressed
   */
  const handleSubmit = async () => {
    // Get word from letters array
    const word = letters.join('');

    // Validate word length
    if (word.length !== 5) {
      setErrorMessage('Word must be exactly 5 letters');
      triggerShake(); // Shake animation (Milestone 4.3)
      triggerHaptic('error'); // Haptic feedback (Milestone 4.3)
      return;
    }

    // Defense-in-depth: Check input state before submitting
    // This catches race conditions where the button/enter key handler might
    // allow submission before React has fully processed state updates
    if (!isGuessButtonEnabled(currentInputState)) {
      console.warn(`[handleSubmit] Blocked submission in state: ${currentInputState}`);
      // If it's a duplicate guess, show the error state
      if (currentInputState === 'TYPING_FULL_INVALID_ALREADY_GUESSED') {
        triggerShake();
        triggerHaptic('error');
      }
      return;
    }

    // Clear previous state
    setIsLoading(true);
    setResult(null);
    setErrorMessage(null);

    // Haptic feedback on submission (Milestone 4.7)
    void haptics.guessSubmitting();

    try {
      // Build request body with appropriate authentication
      const requestBody: any = { word };

      // Set only when Quick Auth failed and our own server signed the player
      // in. See requestFarcasterFallbackSession.
      let fallbackSessionToken: string | null = null;

      if (isInMiniApp && fid) {
        // Ask for the token now instead of trusting the one fetched at load,
        // which may have failed or expired. See requestQuickAuthToken.
        const token = await requestQuickAuthToken(() => quickAuth.getToken(), setAuthToken);
        if (token) {
          requestBody.authToken = token;
        } else {
          // Farcaster's Quick Auth server failed. Get the same signature from
          // the host and have our server check it instead.
          const storedRefFid = parseInt(sessionStorage.getItem('referrerFid') ?? '', 10);
          fallbackSessionToken = await requestFarcasterFallbackSession(
            (options) => sdk.actions.signIn(options),
            fid,
            { referrerFid: storedRefFid > 0 ? storedRefFid : null }
          );
          if (!fallbackSessionToken) {
            // Without a credential /api/guess refuses the guess by design, so
            // do not send one it will refuse. Nothing has been spent yet.
            setErrorMessage('Farcaster sign-in didn’t go through, so this guess wasn’t used. Wait a moment, then try again.');
            triggerHaptic('error');
            triggerShake();
            return;
          }
        }
      } else if (isClientDevMode() && effectiveFid) {
        // Local development: use devFid
        requestBody.devFid = effectiveFid;
      }
      // A wallet-native player (Base App) deliberately adds nothing to the
      // BODY. Their credential is the player session, carried by the cookie
      // where the webview cooperates and by the x-player-session header from
      // playerSessionHeaders() below where it does not (Base App accepts the
      // sign-in cookie and never sends it back). resolveRequestFid tries both.

      // Get referral parameter from sessionStorage (captured on initial page load)
      // This ensures the ref is not lost if URL changed before first guess
      const storedRef = sessionStorage.getItem('referrerFid');
      console.log(`[Referral] Checking sessionStorage: storedRef=${storedRef}`);
      if (storedRef) {
        const refFid = parseInt(storedRef, 10);
        if (!isNaN(refFid) && refFid > 0) {
          requestBody.ref = refFid;
          console.log(`[Referral] Added ref=${refFid} to guess request body`);
        } else {
          console.log(`[Referral] Invalid refFid parsed: ${refFid} (original: ${storedRef})`);
        }
      } else {
        console.log(`[Referral] No referrerFid in sessionStorage`);
      }

      // Call API (with 12s timeout + 1 automatic retry on timeout/network failure)
      const response = await fetchWithRetry('/api/guess', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // A wallet player's session, presented explicitly. Empty for a
          // Farcaster player, who authenticates with the Quick Auth token in
          // the body above. Needed because Base App's webview accepts the
          // sign-in cookie and then never sends it back, so the request would
          // otherwise arrive with no credential at all.
          ...playerSessionHeaders(),
          // A Farcaster player's fallback session, when Quick Auth failed.
          ...(fallbackSessionToken ? { [PLAYER_SESSION_HEADER]: fallbackSessionToken } : {}),
        },
        body: JSON.stringify(requestBody),
      });

      if (!response.ok) {
        // Try to get detailed error from response
        try {
          const errorData = await response.json();

          // Milestone 9.6: Handle rate limiting gracefully (calm, non-punitive)
          if (response.status === 429 || errorData.error === 'RATE_LIMITED') {
            console.log('[Guess] Rate limited - showing brief message');
            // Return a soft result - don't throw, don't disrupt UI
            const rateLimitResult: SubmitGuessResult = {
              status: 'rate_limited',
              message: errorData.message || 'Too fast — try again in a moment',
              retryAfterSeconds: errorData.retryAfterSeconds,
            };
            setResult(rateLimitResult);
            setIsLoading(false);
            return; // Don't throw, just set result and return
          }

          // Handle user quality blocked (403 with INSUFFICIENT_USER_SCORE)
          if (response.status === 403 && errorData.error === 'INSUFFICIENT_USER_SCORE') {
            console.log('[Guess] User quality blocked - score below threshold');
            setErrorMessage(`Your Neynar score (${errorData.score?.toFixed(2) || 'unknown'}) is below the minimum (${errorData.minRequired || 0.55}) required to play.`);
            setIsLoading(false);
            return; // Don't throw, show specific error
          }

          // Milestone 9.5: Check for operational errors (kill switch, dead day)
          const opError = parseOperationalError(errorData);
          if (opError.isOperational) {
            setOperationalError({
              code: opError.code!,
              reason: opError.reason,
            });
            setIsLoading(false);
            return; // Don't throw, just show the banner
          }

          if (errorData.devDetails) {
            console.error('API Error Details:', errorData.devDetails);
            console.error('API Error Stack:', errorData.devStack);
            throw new Error(`API Error: ${errorData.devDetails}`);
          }
          // The reward gate refused. It says exactly why and what the player
          // needs — showing "Something went wrong" instead is how a $3 shortfall
          // looked identical to a server fault.
          if (response.status === 403 && errorData.error === 'REWARD_GATE_LOCKED') {
            setErrorMessage(errorData.message || 'Playing needs about $3 of $WORD, held or staked.');
            setIsLoading(false);
            return;
          }

          // No credential, or one that did not verify. For a wallet player this
          // means the session is gone, which is recoverable by signing in again
          // rather than by retrying the same request forever.
          if (response.status === 401) {
            // The next try signs in again instead of sending the same token.
            if (fallbackSessionToken) forgetFarcasterFallbackSession();
            const expiredMessage =
              errorData.message || 'Your session has expired. Sign in again to keep playing.';
            if (!isInMiniApp) {
              // A stale runtime is the one case where signing in again cannot
              // help — the old code will lose the fresh session the same way.
              // Swap the bundle first if the poll has flagged one.
              if (reloadIfStale()) return;
              // Otherwise: back to the sign-in card with the message, instead
              // of a game where every guess fails identically. The old
              // dead-end left a player signed-in-looking with a dead session
              // and no way to recover (seen on device 2026-08-27).
              walletSignIn.expireSession(expiredMessage);
            }
            setErrorMessage(expiredMessage);
            setIsLoading(false);
            return;
          }

          // Anything else that bothered to explain itself: say what it said,
          // rather than replacing it with a generic message.
          if (errorData.message || errorData.error) {
            setErrorMessage(String(errorData.message || errorData.error));
            setIsLoading(false);
            return;
          }
        } catch (parseError) {
          // Response wasn't JSON or parsing failed
        }
        throw new Error('Failed to submit guess');
      }

      const data: SubmitGuessResult = await response.json();
      setResult(data);

      // Set box result state based on guess outcome (Milestone 4.3)
      // Note: Haptics are now handled by useInputStateHaptics hook via state transitions
      if (data.status === 'correct') {
        setBoxResultState('correct');

        // Milestone 4.14: Trigger full-screen confetti on win
        const duration = 3000;
        const end = Date.now() + duration;

        const colors = ['#22c55e', '#10b981', '#4ade80', '#86efac']; // Green colors

        (function frame() {
          confetti({
            particleCount: 3,
            angle: 60,
            spread: 55,
            origin: { x: 0, y: 0.6 },
            colors,
          });
          confetti({
            particleCount: 3,
            angle: 120,
            spread: 55,
            origin: { x: 1, y: 0.6 },
            colors,
          });

          if (Date.now() < end) {
            requestAnimationFrame(frame);
          }
        }());

        // Milestone 4.14: Show winner share card after short delay
        setWinnerData({ word: data.word, roundId: data.roundId, prizeDisplay: data.prizeDisplay || 'the jackpot' });
        setTimeout(() => {
          setShowWinnerShareCard(true);
        }, 2000); // 2 second delay to let confetti play first
      } else if (data.status === 'bonus_word' && BONUS_WORDS_UI_ENABLED) {
        // Bonus Words Feature: User found a bonus word
        setBoxResultState('correct'); // Show green success state
        // Store bonus word data and show celebration modal
        setBonusWordWinData({
          word: data.word,
          rewardWei: data.rewardWei ?? null,
          txHash: data.txHash || null,
        });
        setShowBonusWordWinModal(true);
      } else if (data.status === 'superguess_blocked') {
        // Milestone 15: Another player has Superguess active
        setSuperguessActive(true);
        setIsLoading(false);
        return; // Enter spectator mode
      } else if (data.status === 'burn_word') {
        // Milestone 14: User found a burn word
        setBoxResultState('correct'); // Show green success state
        setBurnWordData({
          word: data.word,
          burnAmount: data.burnAmount || '5000000',
          txHash: data.txHash || null,
        });
        setShowBurnWordModal(true);
      } else if (data.status === 'incorrect' || data.status === 'already_guessed_word' || (data.status === 'bonus_word' && !BONUS_WORDS_UI_ENABLED)) {
        // Note: When bonus words UI is disabled, bonus_word is treated as incorrect for UI purposes
        setBoxResultState('wrong');
        if (data.status === 'already_guessed_word') {
          triggerShake();

          // Milestone 6.7.1: Immediately update wheel to show this word as wrong
          // This fixes the sync issue where another user guessed it before our poll updated
          setWheelWords(prevWords => {
            const wordUpper = word.toUpperCase();
            return prevWords.map(w =>
              w.word === wordUpper && w.status === 'unguessed'
                ? { ...w, status: 'wrong' as const }
                : w
            );
          });
        }

        // Milestone 6.7.1: Start incorrect state machine for incorrect guesses
        if (data.status === 'incorrect') {
          // Clear any previous timer
          if (incorrectTimerRef.current) {
            clearTimeout(incorrectTimerRef.current);
          }

          // Store the guessed word and enter active state
          setLastSubmittedGuess(word);
          setIncorrectState('active');

          // Timer will be started after we know if user has guesses remaining
          // (see modal decision logic below)
        }
      } else if (data.status === 'invalid_word') {
        setBoxResultState('wrong');
        triggerHaptic('error');
        triggerShake();
      }

      // Refetch wheel data after guess (Milestone 2.3, updated Milestone 4.10)
      // Wheel will automatically update with new wrong guesses via backend status derivation
      if (data.status === 'incorrect' || data.status === 'correct') {
        // Re-fetch wheel to get updated statuses
        try {
          const wheelResponse = await fetch('/api/wheel');
          if (wheelResponse.ok) {
            const wheelData: WheelResponse = await wheelResponse.json();
            if (!isOlderThanWheelRound(wheelData.roundId) && wheelData.words && wheelData.words.length > 0) {
              noteLiveRound(wheelData.roundId);
              setWheelWords(wheelData.words);
            } else if (!isOlderThanWheelRound(wheelData.roundId)) {
              console.warn('Wheel refetch returned empty words array');
            }
          }
        } catch (error) {
          console.error('Error refetching wheel:', error);
          // Don't clear wheelWords on error - keep existing state
        }
      }

      // Refetch user state after any guess (Milestone 4.1). ONE request: the
      // guess bar updates the moment it lands, and the incorrect-guess path
      // below awaits this same promise for its modal decision instead of
      // fetching /api/user-state a second time.
      const postGuessUserState = refreshUserState();

      // Milestone 6.3: Use modal decision logic for incorrect guesses
      // Winners get the WinnerShareCard instead
      if (data.status === 'incorrect') {
        setPendingShareResult(data);

        // Delay showing the modal so user can see the guess result message
        setTimeout(async () => {
          try {
            const stateData = await postGuessUserState;
            if (stateData) {
              const guessesRemaining = stateData.totalGuessesRemaining;

              // Milestone 6.7.1: Start timer for faded transition if user has guesses remaining
              if (guessesRemaining > 0) {
                // Start timer to transition from active (red) to faded (gray)
                incorrectTimerRef.current = setTimeout(() => {
                  setIncorrectState('faded');
                  setBoxResultState('typing'); // Reset box state to normal

                  // Start timer to begin fade out after gray state
                  fadedDismissTimerRef.current = setTimeout(() => {
                    setIncorrectState('fading_out');

                    // Start timer to complete fade out and dismiss
                    fadeoutTimerRef.current = setTimeout(() => {
                      setIncorrectState('none');
                      setLastSubmittedGuess(null);
                      setResult(null); // Clear result to prevent banner reverting to red
                    }, INCORRECT_FADEOUT_DURATION_MS);
                  }, INCORRECT_FADED_DURATION_MS);
                }, INCORRECT_ACTIVE_DURATION_MS);
              } else {
                // No guesses remaining - stay in 'none' state (out-of-guesses banner will show)
                // Clear the active state since we'll show out-of-guesses instead
                setIncorrectState('none');
              }

              // Use modal decision logic
              const decision = decideModal({
                guessesRemaining: guessesRemaining,
                hasUsedShareBonusToday: stateData.hasSharedToday,
                packsPurchasedToday: stateData.paidPacksPurchased,
                maxPacksPerDay: stateData.maxPaidPacksPerDay,
              });

              // Show appropriate modal based on decision
              switch (decision) {
                case 'share':
                  // Check if we should show InstallPromptModal instead
                  // Show to users who haven't installed mini app AND haven't seen this prompt before
                  // Dev override: ?forceInstallPrompt=1 bypasses the checks
                  // `isInMiniApp` is required, not merely `hasMiniAppInstalled
                  // === false`: that flag is a server record of whether they
                  // ever added the app, which is false for EVERY Base App
                  // player — and the modal's whole action, addMiniApp(), never
                  // settles outside a host, so it would stick on "Adding..."
                  // with no error and no way out (seen on device 2026-08-27).
                  const forceInstallPrompt = router.query.forceInstallPrompt === '1';
                  if (
                    forceInstallPrompt ||
                    (isInMiniApp && hasMiniAppInstalled === false && !hasSeenInstallPrompt())
                  ) {
                    setShowInstallPromptModal(true);
                  } else {
                    // Both player kinds now have a real path: a Farcaster
                    // player casts and the cast is verified, a wallet player
                    // shares to X and the bonus is awarded on the intent. The
                    // callback authenticates either way, which is what made
                    // awarding-without-a-cast safe to do at all.
                    setShowShareModal(true);
                  }
                  break;
                case 'pack':
                  setShowGuessPurchaseModal(true);
                  break;
                case 'out_of_guesses':
                  // No modal - user is out of options
                  break;
                case 'none':
                default:
                  // No modal needed, user still has guesses
                  break;
              }
            }
          } catch (error) {
            console.error('Error in modal decision:', error);
            // Fallback: show share modal if eligible. Same host condition as
            // the decision path above — an error here must not become the way
            // a wallet player reaches a Farcaster-only bonus.
            if (canClaimShareBonus) {
              setShowShareModal(true);
            }
          }
        }, 2000); // 2 second delay
      }

      // Clear input after submission (Milestone 4.3)
      // Milestone 4.14: Keep winning word in input boxes, only clear for non-winning guesses
      // This also resets the wheel to its daily start position
      if (data.status !== 'correct') {
        setLetters(['', '', '', '', '']);
      }
      // For 'correct', keep the winning word in the boxes with green pulse-glow

    } catch (error: any) {
      console.error('Error submitting guess:', error);
      // Show specific message for timeout vs generic errors
      if (error.name === 'AbortError') {
        setErrorMessage('Request timed out — please try again.');
      } else if (isClientDevMode() && error.message && error.message !== 'Failed to submit guess') {
        setErrorMessage(error.message);
      } else {
        setErrorMessage('Something went wrong. Please try again.');
      }
      triggerHaptic('error');
      triggerShake();
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Get feedback message based on result
   * Returns variant and message for unified ResultBanner component
   * Milestone 6.7.1: Added faded property for incorrect state transitions
   */
  const getFeedbackMessage = (): { variant: ResultBannerVariant; message: ReactNode; icon?: ReactNode; faded?: boolean; visible?: boolean } | null => {
    // Milestone 6.7.1: Handle fading_out state (visible=false triggers opacity fade)
    if (incorrectState === 'fading_out' && lastSubmittedGuess) {
      return {
        variant: 'error',
        faded: true,
        visible: false, // Triggers opacity fade out
        icon: null,
        message: (
          <>
            <span>Incorrect! </span>
            <span className="font-bold">{lastSubmittedGuess.toUpperCase()}</span>
            <span> is not the secret word.</span>
          </>
        ),
      };
    }

    // Milestone 6.7.1: Handle faded incorrect state
    // Show faded banner with last submitted guess even if result is cleared
    if (incorrectState === 'faded' && lastSubmittedGuess) {
      return {
        variant: 'error',
        faded: true,
        icon: null,
        message: (
          <>
            <span>Incorrect! </span>
            <span className="font-bold">{lastSubmittedGuess.toUpperCase()}</span>
            <span> is not the secret word.</span>
          </>
        ),
      };
    }

    if (!result) return null;

    switch (result.status) {
      case 'correct':
        return {
          variant: 'success',
          icon: null,
          message: (
            <>
              <span>Correct! You found the word </span>
              <span className="font-bold">{result.word.toUpperCase()}</span>
              <span> and won this round!</span>
            </>
          ),
        };

      case 'bonus_word':
        // Bonus Words Feature: Show success banner for bonus word (only if UI enabled)
        if (!BONUS_WORDS_UI_ENABLED) {
          // When UI is disabled, show as incorrect
          return {
            variant: 'error',
            icon: null,
            message: (
              <>
                <span>Incorrect! </span>
                <span className="font-bold">{result.word.toUpperCase()}</span>
                <span> is not the secret word.</span>
              </>
            ),
          };
        }
        // The banner states what this find paid. It was hardcoded to the
        // rounds 1-33 constant while the response already carried the real
        // figure.
        return {
          variant: 'success',
          icon: null,
          message: (
            <>
              <span>🎣 Bonus word </span>
              <span className="font-bold">{result.word.toUpperCase()}</span>
              <span> found!{bonusRewardSuffix(result.rewardWei)}</span>
            </>
          ),
        };

      case 'incorrect':
        return {
          variant: 'error',
          icon: null,
          // Milestone 6.7.1: Use lastSubmittedGuess if available for consistency
          message: (
            <>
              <span>Incorrect! </span>
              <span className="font-bold">{(lastSubmittedGuess || result.word).toUpperCase()}</span>
              <span> is not the secret word.</span>
            </>
          ),
        };

      case 'already_guessed_word':
        // Duplicate guesses show as warning (yellow) to match client-side validation
        // Red is reserved for incorrect guesses (words that were wrong)
        return {
          variant: 'warning',
          message: 'Already guessed this round',
        };

      case 'invalid_word':
        if (result.reason === 'not_5_letters') {
          return {
            variant: 'error',
            message: 'Word must be exactly 5 letters',
          };
        } else if (result.reason === 'non_alpha') {
          return {
            variant: 'error',
            message: 'Word can only contain letters A–Z',
          };
        } else if (result.reason === 'not_in_dictionary') {
          return {
            variant: 'warning',
            message: 'Not a valid word',
          };
        }
        break;

      case 'round_closed':
        return {
          variant: 'warning',
          message: 'This round is already over. A new round will start soon.',
        };

      // Milestone 9.6: Rate limiting - calm, non-punitive message
      case 'rate_limited':
        return {
          variant: 'warning',
          message: result.message || 'Too fast — try again in a moment',
        };

      // Milestone 9.6: Duplicate submission - silently absorbed, no banner
      case 'duplicate_ignored':
        // Return null to show no banner - the guess was already processed
        // This prevents confusing the user with double feedback
        return null;
    }

    return null;
  };

  const feedback = getFeedbackMessage();

  // Trigger haptics on input state transitions (Milestone 4.7)
  // Note: currentInputState is now computed earlier (Milestone 6.4) for use by input control
  useInputStateHaptics(currentInputState);

  // Get state-based error message (Milestone 4.6)
  const stateErrorMessage = getErrorMessage(currentInputState);

  // Check if GUESS button should be enabled (Milestone 4.6)
  // Also disable when no active round
  const isSpectatingSuperguesser = superguessActive && !isSuperguessing;
  const isButtonDisabled = !isGuessButtonEnabled(currentInputState) || isLoading || !hasActiveRound || isSpectatingSuperguesser;

  /**
   * Handle share modal close
   * Milestone 6.3: Use modal decision logic to determine next modal
   */
  const handleShareModalClose = () => {
    setShowShareModal(false);
    setPendingShareResult(null);

    // Mark share modal as seen this session
    markShareModalSeen();

    // Milestone 6.3: If user didn't share and has no guesses left, offer packs if available
    if (!hasGuessesLeft && paidPacksPurchased < maxPaidPacksPerDay) {
      setTimeout(() => {
        setShowGuessPurchaseModal(true);
      }, 300);
    }
    // If out of packs too, no modal - user just can't play anymore
  };

  /**
   * Handle successful share
   * Refetch user state to show updated share bonus
   */
  const handleShareSuccess = () => {
    void refreshUserState();
    setCanClaimShareBonus(false);
  };

  /**
   * Handle install prompt modal close
   */
  const handleInstallPromptClose = () => {
    setShowInstallPromptModal(false);
    setPendingShareResult(null);
  };

  /**
   * Handle successful install from InstallPromptModal
   * Updates hasMiniAppInstalled state and refetches user state
   */
  const handleInstallSuccess = () => {
    setHasMiniAppInstalled(true);
    void refreshUserState();
  };

  /**
   * Milestone 6.3: Handle pack purchase success
   */
  const handlePackPurchaseSuccess = (packCount: number) => {
    console.log(`[GameContent] Pack purchase success: ${packCount} packs`);
    // Refetch user state to update guess counts
    void refreshUserState();
    void haptics.packPurchased();

    // Close share modal if open (user chose to buy packs instead of sharing)
    if (showShareModal) {
      setShowShareModal(false);
      setPendingShareResult(null);
    }

    // Clear any existing incorrect banner timers to prevent conflicts
    // Note: We unconditionally clear timers and state to avoid stale closure issues
    // (the modal may hold an old callback where incorrectState is stale)
    if (incorrectTimerRef.current) {
      clearTimeout(incorrectTimerRef.current);
      incorrectTimerRef.current = null;
    }
    if (fadedDismissTimerRef.current) {
      clearTimeout(fadedDismissTimerRef.current);
      fadedDismissTimerRef.current = null;
    }
    if (fadeoutTimerRef.current) {
      clearTimeout(fadeoutTimerRef.current);
      fadeoutTimerRef.current = null;
    }

    // Immediately dismiss the incorrect banner (no fade needed - user took action)
    setIncorrectState('none');
    setLastSubmittedGuess(null);

    // Clear the result state and reset input boxes for fresh guessing
    setResult(null);
    setLetters(['', '', '', '', '']);
  };

  // Superguess preview mode detection (client-side only, no DB writes)
  const hasSuperguessPreview = router.isReady && (
    router.query.forceSuperguessModal === '1' ||
    router.query.forceSuperguess === '1' ||
    router.query.forceSpectator === '1'
  );

  // Milestone 15: Poll Superguess state when active
  // IMPORTANT: This hook must be before any early returns (React Rules of Hooks)
  useEffect(() => {
    if (!superguessActive && !isSuperguessing) return;
    // Don't poll when using client-side preview mocks — server has no real session
    if (hasSuperguessPreview) return;

    let active = true;
    const poll = async () => {
      try {
        const res = await fetch('/api/superguess/state');
        if (res.ok && active) {
          const data = await res.json();
          if (data.active && data.session) {
            const guessLog = data.guessLog || [];
            setSuperguessState({
              guessesUsed: data.session.guessesUsed,
              guessesAllowed: data.session.guessesAllowed,
              expiresAt: data.session.expiresAt,
              username: data.session.username,
              guessLog,
            });

            // Determine if we're the Superguesser or a spectator
            const isThisUserSuperguesser = effectiveFid && data.session.fid === effectiveFid;

            // Track new guesses + update ref
            const hasNewGuesses = guessLog.length > lastSeenGuessCountRef.current;
            lastGuessLogRef.current = guessLog;

            if (isThisUserSuperguesser) {
              setIsSuperguessing(true);
              setSuperguessActive(false);
              // Update count but don't replay (Superguesser sees their own UI)
              if (hasNewGuesses) lastSeenGuessCountRef.current = guessLog.length;
            } else {
              setSuperguessActive(true);
              setIsSuperguessing(false);

              // Spectator only: replay latest guess in letter boxes + trigger modals
              if (hasNewGuesses) {
                const latestGuess = guessLog[guessLog.length - 1];
                lastSeenGuessCountRef.current = guessLog.length;
                setSpectatorLastGuess({ word: latestGuess.word, result: latestGuess.result });
                setLetters(latestGuess.word.split(''));

                if (latestGuess.result === 'correct') {
                  setBoxResultState('correct');
                  setWinnerData({ word: latestGuess.word, roundId: currentRoundId || 0, prizeDisplay: 'the jackpot' });
                  setShowWinnerShareCard(true);
                } else if (latestGuess.result === 'bonus_word') {
                  setBoxResultState('correct');
                  // Somebody else's find. The guess log carries neither the
                  // amount nor the tx hash, so the modal shows no figure and
                  // makes no promise about a wallet that is not the watcher's.
                  setBonusWordWinData({ word: latestGuess.word, rewardWei: null, txHash: null, spectator: true });
                  setShowBonusWordWinModal(true);
                } else if (latestGuess.result === 'burn_word') {
                  setBoxResultState('correct');
                  setBurnWordData({ word: latestGuess.word, burnAmount: '5000000', txHash: null });
                  setShowBurnWordModal(true);
                } else {
                  setBoxResultState('wrong');
                  setTimeout(() => {
                    if (active) {
                      setLetters(['', '', '', '', '']);
                      setBoxResultState('typing');
                      setSpectatorLastGuess(null);
                    }
                  }, 2500);
                }
              }
            }
          } else {
            // Session ended — show transition message before reverting
            // Use refs to get current values (avoids stale closure)
            const wasSuperguessing = isSuperguessingSelfRef.current;
            const wasSpectating = isSuperguessActiveRef.current && !isSuperguessingSelfRef.current;

            // Check if the session ended with a win (use ref to avoid stale closure)
            const lastGuess = lastGuessLogRef.current[lastGuessLogRef.current.length - 1];
            const endedWithWin = lastGuess?.result === 'correct';

            if (wasSuperguessing || wasSpectating) {
              const msg = endedWithWin
                ? 'Superguess won! Round complete.'
                : wasSuperguessing
                ? 'Superguess complete — normal play resumed'
                : 'Superguess ended — normal play resumed';
              setSuperguessEndedMessage(msg);

              // Longer delay after a win so spectators can see the celebration
              const delay = endedWithWin ? 8000 : 5000;
              setTimeout(() => {
                setSuperguessEndedMessage(null);
              }, delay);
            }

            setSuperguessActive(false);
            setIsSuperguessing(false);
            setSuperguessState(null);
            lastSeenGuessCountRef.current = 0;
            lastGuessLogRef.current = [];
          }
        }
      } catch (err) {
        console.error('[Superguess] Poll error:', err);
      }
    };

    poll();
    const interval = setInterval(poll, 3000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [superguessActive, isSuperguessing, effectiveFid, hasSuperguessPreview]);

  // While the mini-app probe is still running we do not know whether this is
  // a Farcaster host, Base App, or a plain browser — so render a neutral boot
  // screen rather than the game. Rendering the game here was the "shows the
  // game for a second or two, then the splash" flash reported from Base App,
  // where the probe takes its longest path. In a real Farcaster host this
  // lasts well under a second (the host answers the first handshake), and the
  // probe hook hard-stops at 5s so this can never be terminal.
  const walletPlayerReady = walletSignIn.status === 'signed-in' && walletSignIn.fid != null;

  /**
   * The one-time link offer, at the only moment it is free.
   *
   * MUST STAY ABOVE EVERY EARLY RETURN. It sat below the boot screen's return,
   * so the first render skipped the hook and the next one ran it — React sees a
   * changing hook count and crashes. Production traffic always passes through
   * that boot screen while client dev mode skips it, so this would have been an
   * outage that local testing could not reproduce (Bugbot, PR #297).
   *
   * Gated on isWalletFid rather than on being off-host: a player who has
   * ALREADY linked resolves to their real Farcaster fid, and offering them the
   * prompt again would ask them to solve a problem they just solved.
   */
  useEffect(() => {
    if (!walletPlayerReady || !walletSignIn.fid) return;
    if (!isWalletFid(walletSignIn.fid)) return;
    if (hasSeenLinkPrompt()) return;
    setShowLinkPrompt(true);
  }, [walletPlayerReady, walletSignIn.fid]);

  if (!hasCheckedContext && !isInMiniApp && !isClientDevMode() && !hasSuperguessPreview) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-accent-50 to-white flex items-center justify-center p-6">
        {/* LHAW-icon-192, not LHAW-icon: the 1024px original is 291 KB and
            this img is in the pre-hydration HTML, so it competes with the
            route JS on every cold load. The 1024px file stays for the
            manifest, which requires that size. */}
        <img
          src="/LHAW-icon-192.png"
          alt="Let’s Have A Word"
          className="w-20 h-20 rounded-2xl shadow-lg animate-pulse"
        />
      </div>
    );
  }

  // Outside a Farcaster host, the fallback is no longer a dead end.
  //
  // Base App stopped being a Farcaster mini app host on 2026-04-09, so every
  // Base App player lands here — and used to be told to go and get Farcaster.
  // A player holding a wallet session is a real, resolvable player, so they
  // fall through to the game instead; `effectiveFid` above is already their
  // synthetic FID and every endpoint resolves them through resolveRequestFid.
  //
  // `status === 'checking'` deliberately still renders the fallback: it lasts
  // one fetch, and flashing the game before we know who anyone is would be
  // worse than the fallback appearing briefly.


  if (
    hasCheckedContext &&
    !isInMiniApp &&
    !isClientDevMode() &&
    !hasSuperguessPreview &&
    !walletPlayerReady
  ) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-accent-50 to-white flex flex-col items-center justify-center p-6">
        {/* THE DECISION COMES FIRST.
            This screen has one job: pick a door. Ordered logo, title, pitch,
            paragraph, round, buttons, the two doors landed around 450px and
            the wallet requirement below them fell off the bottom of an
            iPhone SE, so the one thing a player has to read before signing
            was the one thing they had to scroll for.

            Now the identity block is a single 56px row instead of an 80px
            stacked logo, which buys back about 120px, and everything needed
            to choose (what this is, that it is running, both doors, what
            signing costs) sits above the fold on the shortest phone we
            support. The paragraph moves below a hairline: it explains the
            game to someone still deciding, and someone arriving from a
            shared round has already decided. */}
        <div className="max-w-md w-full flex flex-col">
          {/* Identity: logo beside the title, not stacked above it. */}
          <div className="flex items-center gap-3.5">
            <img
              src="/LHAW-icon-192.png"
              alt="Let’s Have A Word"
              className="w-14 h-14 rounded-btn shadow-lg flex-shrink-0"
            />
            <h1 className="text-[22px] leading-tight font-bold text-gray-900">
              Let’s Have A Word!
            </h1>
          </div>

          {/* Value Proposition */}
          <p className="mt-5 text-lg text-gray-700 font-medium">
            A global word hunt with real onchain prizes.
          </p>

          {/* Live Round Stats */}
          {browserFallbackStats && (
            <div className="mt-6 bg-white rounded-xl shadow-card px-4 py-3 border border-green-200">
              <div className="flex items-center justify-center gap-2 text-sm mb-2">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
                </span>
                <span className="font-semibold text-gray-900">Round #{browserFallbackStats.roundId}</span>
                <span className="text-gray-400">·</span>
                <span className="font-semibold text-green-600">
                  {formatPrizeCompact({
                    currency: browserFallbackStats.prizeCurrency ?? 'eth',
                    eth: parseFloat(browserFallbackStats.prizePoolEth).toFixed(4),
                    word: browserFallbackStats.prizePoolWord,
                  })}
                </span>
                <span className="text-sm text-gray-500 font-normal">prize pool</span>
              </div>
              <div className="flex justify-center items-center gap-2 text-xs text-gray-500">
                <span><span className="font-medium text-gray-700">{browserFallbackStats.globalGuessCount.toLocaleString()}</span> guesses</span>
                <span className="text-gray-400">·</span>
                <span><span className="font-medium text-gray-700">{browserFallbackStats.playerCount.toLocaleString()}</span> players</span>
              </div>
            </div>
          )}

          {/* THE TWO DOORS, one above the other and the same size.
              They are alternatives, so presenting one as a large primary
              button and the other as a small link misrepresents the choice:
              a Farcaster player and a Base player are equally welcome.

              "The same size" now means the same shape too. Both use .btn-door,
              which carries Base's fixed geometry, so the only things that
              differ between them are the colour and the mark. */}
          <div className="mt-6 space-y-3">
            {/* The mini app's canonical launch URL, which opens the GAME.
                Previously this pointed at warpcast.com/letshaveaword: the wrong
                domain and the wrong destination.

                Two separate faults, both worth remembering. The old domain 301s
                to farcaster.xyz, and a redirect hop is what stops iOS handing a
                link to the installed app, because the universal link matches the
                FIRST url and by the time the 301 resolves the browser owns the
                navigation. Same reason share links use x.com/intent directly
                rather than twitter.com. And even once it arrived, it landed on
                the account PROFILE, so a player who tapped "Play on Farcaster"
                still had to go and find the game.

                Verified 200 with zero redirects. If the app is ever
                re-registered this id changes with it. */}
            <a
              href="https://farcaster.xyz/miniapps/yzTRNYuz4cok/lets-have-a-word"
              target="_blank"
              rel="noopener noreferrer"
              className="btn-door bg-accent hover:bg-accent-700"
            >
              <img src="/FC-arch-icon.png" alt="" className="w-4 h-4" />
              Play on Farcaster
            </a>

            {/* Wallet sign-in. The primary path now, not a footnote: a Base App
              player has a wallet and no Farcaster account, and this is the only
              door open to them. Hidden while the session check is in flight so
              the button never flickers away under a tap.

              The one control is Base's official button, driving the
              Sign in with Base flow (wallet_connect + signInWithEthereum).
              Deliberately no "other wallet" option: the supported doors are
              Farcaster and Base App, exactly as the copy below says, and a
              generic wallet link would invite a path we do not support. The
              classic EOA dialect survives inside the hook as an internal
              fallback for providers that cannot speak wallet_connect. */}
          {walletSignIn.status !== 'checking' && (
              <div className="space-y-2">
                {walletSignIn.status === 'pending' ? (
                  // .btn-door, not btn-primary-lg: this stands exactly where
                  // Base's button was a moment ago, and btn-primary-lg is 60px
                  // tall with a 12px radius, so the row used to resize and
                  // change colour under the finger that just tapped it.
                  <button disabled className="btn-door bg-gray-800">
                    Check your wallet...
                  </button>
                ) : (
                  <SignInWithBaseButton
                    align="center"
                    variant="solid"
                    colorScheme="light"
                    onClick={() => void walletSignIn.signIn('base')}
                  />
                )}
                {/* Below the button and styled as information, not as a
                    warning: it explains what signing in will ask of you, and
                    a player who has the $WORD should not read it as a refusal.
                    The requirement itself is enforced by the reward gate. */}
                <p className="flex items-start gap-2 text-left text-sm text-accent-700 bg-accent-50 border border-accent-200 rounded-[8px] px-3 py-2">
                  <InfoIcon size={18} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Playing requires a wallet holding about <strong>$3 of $WORD</strong>. Sign
                    in to prove the wallet is yours... it costs no gas.
                  </span>
                </p>
                {/* Left-aligned and icon-led, in the same 8px column as the
                    note above it, so it reads as this button's answer rather
                    than a centred sentence floating in the page. */}
                {walletSignIn.error && (
                  <p className="flex items-start gap-2 text-left text-sm text-red-600" role="alert">
                    <WarningCircleIcon size={18} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{walletSignIn.error}</span>
                  </p>
                )}
              </div>
          )}
          </div>

          {/* BELOW THE FOLD BY DESIGN, behind a hairline.
              Everything above answers "should I, and how". Everything below
              answers "what is this", which is the question of someone who has
              not decided yet. */}
          <hr className="mt-8 border-gray-200" />

          <p className="mt-5 text-gray-700 text-sm leading-relaxed">
            <strong>Let’s Have A Word</strong> is an onchain word game designed for
            Farcaster and Base ... social apps with built-in wallets. It’s free to play.
          </p>

          {/* $WORD Token Info. No card: it is a reference detail, and giving it
              the same elevation as the live round said they mattered equally. */}
          <div className="mt-6 space-y-1">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="font-semibold text-gray-900">$WORD</span>
              {wordTokenData && (
                <span className="flex items-center gap-1.5 tabular-nums">
                  <span className="text-gray-600">
                    {parseFloat(wordTokenData.marketCap) >= 1_000_000
                      ? `$${(parseFloat(wordTokenData.marketCap) / 1_000_000).toFixed(2)}M`
                      : parseFloat(wordTokenData.marketCap) >= 1_000
                        ? `$${(parseFloat(wordTokenData.marketCap) / 1_000).toFixed(1)}K`
                        : `$${parseFloat(wordTokenData.marketCap).toFixed(0)}`}
                  </span>
                  {wordTokenData.priceChange24h && (
                    <span className={parseFloat(wordTokenData.priceChange24h) >= 0 ? 'text-green-600' : 'text-red-500'}>
                      {parseFloat(wordTokenData.priceChange24h) >= 0 ? '+' : ''}{wordTokenData.priceChange24h}%
                    </span>
                  )}
                </span>
              )}
            </div>
            <a
              href={WORD_POOL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="block text-xs text-gray-500 hover:text-accent-600 font-mono break-all"
            >
              0x304e649e...07885fb4b
            </a>
          </div>

          {/* Footer */}
          <div className="mt-6 space-y-1">
            <p className="text-xs text-gray-500">
              New to Farcaster?{' '}
              <a
                href="https://farcaster.xyz/~/code/ZFYXLS"
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent-600 underline"
              >
                Get started
              </a>
            </p>
            <p className="text-xs text-gray-500">
              Prefer the Base app?{' '}
              <a
                href="https://base.app/invite/starl3xx/23BC6Y0C"
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent-600 underline"
              >
                Join here
              </a>
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      {/* Milestone 9.5: Game Paused Banner */}
      {operationalError && (
        <GamePausedBanner
          errorCode={operationalError.code}
          reason={operationalError.reason}
          onDismiss={() => setOperationalError(null)}
        />
      )}

      {/* Top Ticker (Milestone 2.3, 5.4: clickable round number) */}
      <TopTicker
        onRoundClick={(roundId) => {
          setCurrentRoundId(roundId);
          setShowArchiveModal(true);
        }}
        onRoundStatusChange={setHasActiveRound}
        superguessLive={superguessActive || isSuperguessing}
        onSuperguessStatusChange={(active, eligible) => {
          // Detect Superguess starting from round-state poll (before any guess attempt)
          if (active && !superguessActive && !isSuperguessing) {
            setSuperguessActive(true);
          }
          setSuperguessEligible(eligible);
        }}
      />

      {/* Game Area Wrapper - contains UserState, game container, and overlays */}
      <div className="flex-1 flex flex-col relative overflow-hidden">
        {/* User State / Superguess Bar (Milestone 4.1, 15) */}
        <div className="px-4 pt-1">
          <div className="max-w-md mx-auto">
            {(superguessActive || isSuperguessing) && superguessState ? (
              <SuperguessBar
                mode={isSuperguessing ? 'superguesser' : 'spectator'}
                guessesUsed={superguessState.guessesUsed}
                guessesAllowed={superguessState.guessesAllowed}
                expiresAt={superguessState.expiresAt}
                username={superguessState.username}
              />
            ) : superguessEndedMessage ? (
              <div className="flex items-center justify-center px-1">
                <span className="inline-flex items-center gap-1.5 text-sm text-gray-500">
                  <span className="text-green-500">✓</span>
                  {superguessEndedMessage}
                </span>
              </div>
            ) : (
              <UserState
                userState={userStateData}
                onGetMore={() => setShowGuessPurchaseModal(true)}
                onWordHintTap={() => setShowWordModal(true)}
              />
            )}
          </div>
        </div>

        {/* Main Game Container with Layered Wheel */}
        <div
          className="flex-1 flex flex-col px-4 pt-1 overflow-hidden"
          style={{
            // Exactly the keyboard, once measured. The constant below is only
            // the first-paint fallback, and it keeps the old shape so nothing
            // jumps: the measurement lands in the same frame on every host
            // that supports ResizeObserver.
            paddingBottom:
              keyboardHeight != null
                ? `${keyboardHeight}px`
                : 'max(13rem, calc(13rem + env(safe-area-inset-bottom)))',
          }}
        >
        <div className="max-w-md w-full mx-auto flex-1 relative flex flex-col">

          {/* Info Icon - resurface tutorial (absolutely positioned, left side) */}
          {!showFirstTimeOverlay && !showTutorial && (
            <button
              onClick={() => {
                setShowTutorial(true);
                void haptics.buttonTapMinor();
              }}
              className="absolute top-0 left-0 p-1.5 text-gray-400 hover:text-gray-600 transition-colors"
              style={{ zIndex: 20 }}
              aria-label="How to play"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                className="w-5 h-5"
              >
                <circle cx="12" cy="12" r="9" />
                <line x1="12" y1="11" x2="12" y2="16" />
                <circle cx="12" cy="8" r="0.5" fill="currentColor" />
              </svg>
            </button>
          )}

          {/* Buy Guesses Icon - open purchase modal (absolutely positioned, right side) */}
          {!showFirstTimeOverlay && !showTutorial && (
            <>
              <style jsx>{`
                @keyframes shine {
                  0% { transform: translateX(-100%) rotate(25deg); }
                  100% { transform: translateX(200%) rotate(25deg); }
                }
                .shine-button::after {
                  content: '';
                  position: absolute;
                  top: 0;
                  left: 0;
                  width: 50%;
                  height: 100%;
                  background: linear-gradient(
                    90deg,
                    transparent,
                    rgba(255, 255, 255, 0.4),
                    transparent
                  );
                  animation: shine 3s ease-in-out infinite;
                  animation-delay: 1s;
                }
              `}</style>
              <button
                onClick={() => {
                  setShowGuessPurchaseModal(true);
                  void haptics.buttonTapMinor();
                }}
                className="shine-button absolute top-0 right-0 p-1.5 text-emerald-500 hover:text-emerald-400 transition-all overflow-hidden"
                style={{ zIndex: 20 }}
                aria-label="Buy guesses"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  className="w-5 h-5"
                >
                  <circle cx="12" cy="12" r="9" />
                  <line x1="12" y1="8" x2="12" y2="16" />
                  <line x1="8" y1="12" x2="16" y2="12" />
                </svg>
              </button>
            </>
          )}

          {/* Wheel + Input Container - fills remaining space with stable height */}
          <div
            className="flex-1 relative"
            style={{
              minHeight: 0,
              overflow: 'hidden', // Ensure content doesn't affect height
              willChange: 'auto', // Prevent paint/layout thrashing
            }}
          >
            {/* Background Layer: Wheel with real gap (no words can occupy this vertical space) */}
            <div
              className="absolute inset-0"
              style={{
                zIndex: 1,
                contain: 'layout style', // Avoid paint containment to allow backdrop-filter
              }}
            >
              <Wheel
                words={wheelWords}
                currentGuess={wheelCurrentGuess}
                inputState={currentInputState}
                startIndex={wheelStartIndex}
              />
            </div>

            {/* Background blocker - prevents words from flashing behind input boxes */}
            <div
              className="absolute inset-x-0 flex justify-center"
              style={{
                top: '50%',
                transform: 'translateY(-50%)',
                height: '4rem', // Same height as input boxes (64px)
                zIndex: 5,
                pointerEvents: 'none'
              }}
            >
              <div
                style={{
                  width: '21rem', // Match 5 boxes + gaps (5*4rem + 4*0.5rem = 22rem)
                  maxWidth: 'calc(100% - 4rem)', // Respect px-8 padding
                  height: '100%',
                  backgroundColor: 'rgb(249, 250, 251)', // Match page background (bg-gray-50)
                  borderRadius: '1rem',
                }}
              />
            </div>

            {/* Fixed Layer: Input Boxes - always visible, always centered */}
            <div
              className="absolute inset-x-0 flex justify-center px-8"
              style={{
                top: '50%',
                transform: 'translateY(-50%)',
                zIndex: 10,
                pointerEvents: 'none', // Allow clicks through to wheel
                willChange: 'transform', // Ensure stable positioning
              }}
            >
              <div style={{ pointerEvents: 'auto' }}> {/* Re-enable clicks on input */}
                <LetterBoxes
                  letters={letters}
                  onChange={handleLettersChange}
                  disabled={isLoading || !hasActiveRound}
                  isShaking={isShaking}
                  resultState={boxResultState}
                  inputState={currentInputState}
                />
              </div>
            </div>

            {/* Error/feedback area - positioned to overlap wheel for backdrop blur effect */}
            {/* Milestone 6.7.1: Moved outside input container for proper backdrop-filter */}
            <div
              className="absolute left-0 right-0 px-8"
              style={{
                top: 'calc(50% + 3rem)', // Below input boxes (50% + half input height + gap)
                zIndex: 8, // Above wheel (1) but below input boxes (10)
                pointerEvents: 'auto',
                height: '3.5rem', // Fixed height - content toggles opacity only
              }}
            >
              {/* Show explicit error messages first - using unified ResultBanner */}
              {errorMessage && (
                <ResultBanner
                  variant="error"
                  message={errorMessage}
                />
              )}

              {/* Show state-based error messages (Milestone 4.6) - using unified ResultBanner */}
              {/* "Not a valid word" and "Already guessed this round" use warning variant per spec */}
              {/* "No guesses left today" uses error variant */}
              {!errorMessage && stateErrorMessage && (
                <ResultBanner
                  variant={stateErrorMessage === 'No guesses left today' ? 'error' : 'warning'}
                  message={stateErrorMessage}
                  visible={!hideStateError}
                />
              )}

              {/* Show feedback from last submission - using unified ResultBanner */}
              {/* Milestone 6.7.1: Pass faded and visible props for incorrect state transitions */}
              {feedback && !errorMessage && !stateErrorMessage && (
                <ResultBanner
                  variant={feedback.variant}
                  message={feedback.message}
                  icon={feedback.icon}
                  faded={feedback.faded}
                  visible={feedback.visible !== false}
                />
              )}
            </div>
          </div>

          {/* Fixed Layer: Buttons - at bottom */}
          <div className="mt-4 px-8" style={{ position: 'relative', zIndex: 5 }}>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={isButtonDisabled}
                onMouseDown={(e) => {
                  if (!isButtonDisabled) {
                    e.currentTarget.style.backgroundColor = '#1e4a8f'; // Darker on press
                  }
                }}
                onMouseUp={(e) => {
                  if (!isButtonDisabled) {
                    e.currentTarget.style.backgroundColor = '#2D68C7'; // Back to normal
                  }
                }}
                onMouseLeave={(e) => {
                  if (!isButtonDisabled) {
                    e.currentTarget.style.backgroundColor = '#2D68C7'; // Reset if mouse leaves while pressed
                  }
                }}
                className={`w-full py-4 px-6 rounded-xl font-bold text-white transition-all shadow-lg ${
                  isSpectatingSuperguesser
                    ? 'text-xs tracking-wide cursor-not-allowed opacity-80'
                    : isButtonDisabled
                    ? 'text-lg tracking-wider bg-gray-300 cursor-not-allowed opacity-60'
                    : 'text-lg tracking-wider active:scale-95'
                }`}
                style={
                  isSpectatingSuperguesser
                    ? { backgroundColor: 'rgba(74, 222, 128, 0.15)', color: '#6B7280' } // faint green bg, gray-500 text
                    : !isButtonDisabled ? { backgroundColor: '#2D68C7' } : {}
                }
              >
                {superguessActive && !isSuperguessing && superguessState?.username
                  ? `WATCHING @${(superguessState.username.length > 10 ? superguessState.username.slice(0, 10) + '\u2026' : superguessState.username).toUpperCase()} GUESS LIVE`
                  : isLoading ? 'SUBMITTING...' : 'GUESS'}
              </button>

          </div>

          {/* Navigation Buttons (Milestone 4.3, updated M14: 4-tab nav).
              Even spacing at a uniform 8px: gap-2 between buttons, and -mx-2
              pulls the row 8px into the game container's px-4 so the edge
              space is also 8px. Keep gap and negative margin in lockstep or
              the edges drift from the gaps again. */}
          <div className="mt-4 mb-4 -mx-2 grid grid-cols-4 gap-2" style={{ position: 'relative', zIndex: 5 }}>
                <button
                  onClick={() => {
                    setShowStatsSheet(true);
                    void haptics.buttonTapMinor();
                  }}
                  className="py-2 px-1 bg-white border-2 border-gray-200 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 active:scale-95 transition-all whitespace-nowrap"
                >
                  📊 Stats
                </button>
                <button
                  onClick={() => {
                    setShowReferralSheet(true);
                    void haptics.buttonTapMinor();
                  }}
                  className="py-2 px-1 bg-white border-2 border-gray-200 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 active:scale-95 transition-all whitespace-nowrap"
                >
                  🤝 Refer
                </button>
                <button
                  onClick={() => {
                    setShowWordSheet(true);
                    void haptics.buttonTapMinor();
                  }}
                  className="py-2 px-1 bg-white border-2 border-gray-200 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 active:scale-95 transition-all whitespace-nowrap"
                >
                  💰 $WORD
                </button>
                <button
                  onClick={() => {
                    setShowFAQSheet(true);
                    void haptics.buttonTapMinor();
                  }}
                  className="py-2 px-1 bg-white border-2 border-gray-200 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 active:scale-95 transition-all whitespace-nowrap"
                >
                  🤔 FAQ
                </button>
          </div>
        </div>
        </div>

      </div>

      {/* Custom Keyboard (Milestone 4.4). Measured by the content column above,
          which reserves exactly this element's height — see measureKeyboard. */}
      <div
        ref={measureKeyboard}
        className="fixed bottom-0 left-0 right-0 bg-gray-100 pt-2"
        style={{
          zIndex: 50,
          paddingBottom: isInMiniApp
            ? 'max(2.5rem, env(safe-area-inset-bottom))'
            : 'max(1.5rem, env(safe-area-inset-bottom))',
        }}
      >
        <GameKeyboard
          onLetter={handleLetter}
          onBackspace={handleBackspace}
          disabled={isLoading || !hasActiveRound || (superguessActive && !isSuperguessing)}
        />
      </div>

      {/* One-time offer to bring an existing Farcaster account across */}
      {showLinkPrompt && (
        <LinkAccountPrompt
          onLinked={() => {
            // The session now names the Farcaster account, so everything on
            // screen belongs to the wrong player until it reloads.
            window.location.reload();
          }}
          onDismiss={() => setShowLinkPrompt(false)}
        />
      )}

      {/* Share Prompt Modal (Milestone 4.2) */}
      {showShareModal && pendingShareResult && (
        <SharePromptModal
          fid={effectiveFid}
          authToken={authToken}
          guessResult={pendingShareResult}
          onClose={handleShareModalClose}
          onShareSuccess={handleShareSuccess}
        />
      )}

      {/* Install Prompt Modal (post-guess prompt for non-installed users) */}
      {showInstallPromptModal && pendingShareResult && (
        <InstallPromptModal
          fid={effectiveFid}
          guessResult={pendingShareResult}
          onClose={handleInstallPromptClose}
          onShareSuccess={handleShareSuccess}
          onInstallSuccess={handleInstallSuccess}
        />
      )}

      {/* Stats Sheet (Milestone 4.3) */}
      {showStatsSheet && (
        <StatsSheet
          fid={effectiveFid}
          onClose={() => setShowStatsSheet(false)}
          authToken={authToken}
        />
      )}

      {/* Referral Sheet (Milestone 4.3) */}
      {showReferralSheet && (
        <ReferralSheet
          fid={effectiveFid}
          onClose={() => setShowReferralSheet(false)}
        />
      )}

      {/* FAQ Sheet (Milestone 4.3) */}
      {showFAQSheet && (
        <FAQSheet
          onClose={() => setShowFAQSheet(false)}
        />
      )}

      {/* Winner Share Card (Milestone 4.14, 6.3, 6.8) */}
      {showWinnerShareCard && winnerData && (
        <WinnerShareCard
          winnerWord={winnerData.word}
          roundId={winnerData.roundId}
          prizeDisplay={winnerData.prizeDisplay}
          onClose={() => setShowWinnerShareCard(false)}
        />
      )}

      {/* Milestone 6.3: Guess Purchase Modal */}
      {showGuessPurchaseModal && (
        <GuessPurchaseModal
          fid={effectiveFid}
          authToken={authToken}
          devFid={isClientDevMode() ? effectiveFid ?? undefined : undefined}
          onClose={() => {
            setShowGuessPurchaseModal(false);
            markPackModalSeen();
            // If user closed without purchasing and out of guesses, no modal - just can't play
          }}
          onPurchaseSuccess={handlePackPurchaseSuccess}
          onSuperguess={() => setShowSuperguessModal(true)}
          superguessEligible={superguessEligible}
          superguessActive={superguessActive || isSuperguessing}
        />
      )}

      {/* $WORD Bonus Modal - explains bonus for non-holders */}
      {showWordModal && (
        <WordBonusModal
          onClose={() => setShowWordModal(false)}
        />
      )}

      {/* Bonus Words Feature: Bonus word win celebration modal (only if UI enabled) */}
      {BONUS_WORDS_UI_ENABLED && showBonusWordWinModal && bonusWordWinData && (
        <BonusWordWinModal
          word={bonusWordWinData.word}
          rewardWei={bonusWordWinData.rewardWei}
          spectator={bonusWordWinData.spectator}
          txHash={bonusWordWinData.txHash}
          onClose={() => {
            setShowBonusWordWinModal(false);
            setBonusWordWinData(null);
          }}
        />
      )}

      {/* Milestone 14: Burn word win celebration modal */}
      {showBurnWordModal && burnWordData && (
        <BurnWordModal
          word={burnWordData.word}
          burnAmount={burnWordData.burnAmount}
          txHash={burnWordData.txHash}
          onClose={() => {
            setShowBurnWordModal(false);
            setBurnWordData(null);
          }}
        />
      )}

      {/* Milestone 14: $WORD Sheet */}
      {showWordSheet && (
        <WordSheet
          walletAddress={connectedWalletAddress || null}
          fid={effectiveFid ?? null}
          onClose={() => setShowWordSheet(false)}
        />
      )}

      {/* Round Archive Modal (Milestone 5.4) */}
      <RoundArchiveModal
        isOpen={showArchiveModal}
        onClose={() => setShowArchiveModal(false)}
        onOpenPurchaseModal={() => setShowGuessPurchaseModal(true)}
      />

      {/* First Time Overlay - only shown in dev mode for testing */}
      {showFirstTimeOverlay && (
        <FirstTimeOverlay
          onDismiss={() => setShowFirstTimeOverlay(false)}
          fid={effectiveFid ?? undefined}
        />
      )}

      {/* Tutorial Overlay - resurface via info icon */}
      {showTutorial && (
        <FirstTimeOverlay
          onDismiss={() => setShowTutorial(false)}
          tutorialOnly
          fid={effectiveFid ?? undefined}
        />
      )}

      {/* Onboarding Manager - handles post-launch onboarding flow */}
      {/* Shows "How It Works" + OG Hunter thanks modals in sequence */}
      {/* Only active in production mode (not dev mode which uses showFirstTimeOverlay) */}
      {effectiveFid && !isClientDevMode() && (
        <OnboardingManager fid={effectiveFid} />
      )}

      {/* Milestone 15: Superguess Purchase Modal */}
      <SuperguessPurchaseModal
        isOpen={showSuperguessModal}
        onClose={() => setShowSuperguessModal(false)}
        onPurchaseComplete={() => {
          setIsSuperguessing(true);
          setSuperguessActive(false);
          void refreshUserState();
        }}
        fid={effectiveFid}
        devFid={isClientDevMode() ? effectiveFid ?? undefined : undefined}
        authToken={authToken}
        preview={hasSuperguessPreview}
      />
    </div>
  );
}

/**
 * Home - Main game page wrapper
 *
 * Provides WagmiProvider and QueryClientProvider for the game page ONLY.
 * This ensures that wagmi (which depends on @farcaster/miniapp-sdk via the
 * miniapp-wagmi-connector) is NOT bundled into other pages like /admin/analytics.
 *
 * Architecture:
 * - _app.tsx: Minimal, no providers
 * - pages/index.tsx (this file): Game page with WagmiProvider
 * - pages/admin/analytics.tsx: Admin page with NeynarContextProvider
 */
export default function Home() {
  return (
    <>
      <Head>
        <title>Let's Have A Word! | Onchain word game</title>
        <meta name="base:app_id" content="695205f8c63ad876c90817af" />
      </Head>
      <WagmiProvider config={config}>
        <QueryClientProvider client={queryClient}>
          <GameContent />
        </QueryClientProvider>
      </WagmiProvider>
    </>
  );
}
