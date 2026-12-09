/**
 * ExternalLink Component
 *
 * The one way to open an external URL from the app. Renders a real anchor
 * so plain-web visitors get a working link (click, cmd-click, right-click
 * copy), and intercepts the click to route through the mini-app SDK's
 * openUrl() only when actually running inside a Farcaster host — where a
 * bare target="_blank" anchor is unreliable and sdk.actions.openUrl() is
 * the supported path.
 *
 * Do not call sdk.actions.openUrl() directly from onClick handlers: outside
 * a mini-app host that call has no listener and silently does nothing,
 * which is exactly the bug this component exists to prevent.
 */
import sdk from '@farcaster/miniapp-sdk';
import { useIsInMiniApp } from '../src/hooks/useIsInMiniApp';
import { withHostTimeout } from '../src/lib/hostActions';

/**
 * Open another mini app from inside a host, or the URL when the host can't.
 *
 * `openMiniApp` launches the target as a mini app (its wallet and sign-in
 * work there) where `openUrl` may give a plain browser page. Only a host that
 * lists `actions.openMiniApp` gets it. A rejection falls back to `openUrl`; a
 * promise that never settles does not, because the host may already have
 * opened the app and closed this one, and a second open would be a duplicate.
 */
async function openInHost(href: string): Promise<void> {
  try {
    const capabilities = await withHostTimeout(sdk.getCapabilities(), 'getCapabilities', 2_000);
    if ((capabilities ?? []).includes('actions.openMiniApp')) {
      await sdk.actions.openMiniApp({ url: href });
      return;
    }
  } catch (error) {
    console.warn('[ExternalLink] openMiniApp failed, opening the URL instead:', error);
  }
  sdk.actions.openUrl(href);
}

interface ExternalLinkProps {
  href: string;
  className?: string;
  children: React.ReactNode;
  /**
   * Runs on every click, before the link opens, on host and off. For side
   * effects only (analytics, closing a modal); it cannot cancel the link.
   */
  onClick?: () => void;
  /**
   * The href is a Farcaster mini app (it has a manifest or an fc:miniapp
   * embed). Inside a host it then opens as a mini app, not as a web page.
   * Off host it is an ordinary link.
   */
  miniApp?: boolean;
}

export default function ExternalLink({ href, className, children, onClick, miniApp = false }: ExternalLinkProps) {
  const { inMiniApp } = useIsInMiniApp();

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      onClick={(event) => {
        onClick?.();
        // Intercept only on a CONFIRMED host. Anywhere else — plain web and
        // non-host webviews such as in-app browsers — the real anchor is the
        // path that works, and openUrl would never settle; nothing here may
        // block it. Environment hints (iframe, ReactNativeWebView) are not
        // confirmation and must not preventDefault.
        if (inMiniApp) {
          event.preventDefault();
          if (miniApp) {
            void openInHost(href);
          } else {
            sdk.actions.openUrl(href);
          }
        }
      }}
    >
      {children}
    </a>
  );
}
