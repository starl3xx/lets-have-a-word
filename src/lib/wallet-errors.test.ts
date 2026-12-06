import { describe, it, expect } from 'vitest';
import { describeWalletError, isUserRejection } from './wallet-errors';

describe('isUserRejection', () => {
  it('finds code 4001 or viem’s error name anywhere in the cause chain', () => {
    expect(isUserRejection({ code: 4001 })).toBe(true);
    expect(isUserRejection({ name: 'UserRejectedRequestError' })).toBe(true);
    expect(isUserRejection({ name: 'TransactionExecutionError', cause: { cause: { code: 4001 } } })).toBe(true);
  });

  it('falls back to the words wallets use', () => {
    expect(isUserRejection(new Error('User denied transaction signature'))).toBe(true);
    expect(isUserRejection(new Error('The user rejected the request.'))).toBe(true);
  });

  it('is false for a failure worth reporting', () => {
    expect(isUserRejection(new Error('Execution reverted for an unknown reason.'))).toBe(false);
    expect(isUserRejection(null)).toBe(false);
    expect(isUserRejection(undefined)).toBe(false);
  });
});

describe('describeWalletError', () => {
  it('keeps the reason from every link of a viem cause chain', () => {
    // The shape viem gives a wallet that refuses to send: an outer
    // TransactionExecutionError around the wallet's RPC error.
    const err = {
      name: 'TransactionExecutionError',
      shortMessage: 'Execution reverted for an unknown reason.',
      message: 'Execution reverted for an unknown reason.\n\nRequest Arguments:\n  from: 0x…',
      metaMessages: ['Request Arguments:', '  data: 0x372500ab…'],
      cause: {
        name: 'ExecutionRevertedError',
        shortMessage: 'Execution reverted for an unknown reason.',
        details: 'execution reverted: Transfer failed',
        cause: { code: -32000, message: 'execution reverted: Transfer failed' },
      },
    };
    expect(describeWalletError(err)).toEqual([
      {
        name: 'TransactionExecutionError',
        shortMessage: 'Execution reverted for an unknown reason.',
        metaMessages: ['Request Arguments:', '  data: 0x372500ab…'],
      },
      {
        name: 'ExecutionRevertedError',
        shortMessage: 'Execution reverted for an unknown reason.',
        details: 'execution reverted: Transfer failed',
      },
      { code: -32000, message: 'execution reverted: Transfer failed' },
    ]);
  });

  it('clips long strings and survives a plain Error or nothing at all', () => {
    const long = 'x'.repeat(2000);
    const [entry] = describeWalletError(new Error(long));
    expect(entry.name).toBe('Error');
    expect((entry.message as string).length).toBe(500);
    expect(describeWalletError(null)).toEqual([]);
  });

  it('stops on a cause loop', () => {
    const loop: { name: string; cause?: unknown } = { name: 'Loop' };
    loop.cause = loop;
    expect(describeWalletError(loop)).toHaveLength(6);
  });
});
