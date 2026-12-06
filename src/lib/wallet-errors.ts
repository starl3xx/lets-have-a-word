/**
 * Reading a wallet error well enough to report it.
 *
 * The staking screen maps each wallet error to one friendly line ("Transaction
 * failed. Please try again.") and kept nothing else, so a claim the wallet
 * refused left no trace: not in Sentry, not onchain. These helpers decide
 * what is worth a report and pull out the parts viem buries in the cause
 * chain.
 *
 * Client-safe: no I/O.
 */

type ErrorLike = {
  name?: unknown;
  message?: unknown;
  shortMessage?: unknown;
  details?: unknown;
  metaMessages?: unknown;
  code?: unknown;
  cause?: unknown;
};

const MAX_DEPTH = 6;

function chain(err: unknown): ErrorLike[] {
  const out: ErrorLike[] = [];
  let e: unknown = err;
  for (let depth = 0; e && typeof e === 'object' && depth < MAX_DEPTH; depth++) {
    out.push(e as ErrorLike);
    e = (e as ErrorLike).cause;
  }
  return out;
}

/**
 * True when the player turned the request down in their wallet: EIP-1193
 * code 4001 or viem's UserRejectedRequestError anywhere in the cause chain,
 * or the words wallets use when they send neither. Not worth a report.
 */
export function isUserRejection(err: unknown): boolean {
  if (chain(err).some((e) => e.code === 4001 || e.name === 'UserRejectedRequestError')) return true;
  const msg = String((err as ErrorLike | null)?.message ?? '').toLowerCase();
  return msg.includes('user rejected') || msg.includes('user denied') || msg.includes('rejected the request');
}

const clip = (value: unknown, max = 500): string | undefined =>
  typeof value === 'string' && value ? value.slice(0, max) : undefined;

/**
 * The parts of a wallet error that say why, one entry per link of the cause
 * chain: viem's name, short message, details (the wallet's own words), meta
 * messages, and any RPC code. Clipped, because a viem message repeats the
 * whole request.
 */
export function describeWalletError(err: unknown): Array<Record<string, unknown>> {
  return chain(err).map((e) => {
    const entry: Record<string, unknown> = {};
    if (typeof e.name === 'string') entry.name = e.name;
    const shortMessage = clip(e.shortMessage);
    if (shortMessage) entry.shortMessage = shortMessage;
    const details = clip(e.details);
    if (details) entry.details = details;
    if (Array.isArray(e.metaMessages)) entry.metaMessages = e.metaMessages.slice(0, 8).map((m) => clip(m, 200));
    if (typeof e.code === 'number' || typeof e.code === 'string') entry.code = e.code;
    if (!shortMessage && !details) entry.message = clip(e.message);
    return entry;
  });
}
