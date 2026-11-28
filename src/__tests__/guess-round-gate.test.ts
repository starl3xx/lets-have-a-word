import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as wordValidation from '../lib/word-validation';
import { submitGuess, getGuessCountForUserInRound } from '../lib/guesses';
import { getActiveRound, resolveRound } from '../lib/rounds';
import { createTestRound, retireActiveRounds } from './helpers/rounds';

/**
 * The round gate on the REAL guess path, not just its helpers.
 *
 * The test database's round ids are whatever its sequence gives (CI starts
 * at 1), so these tests do not lean on the id. isValidGuessForRound is
 * wrapped to answer as round 40 or round 41 would, and everything else in
 * submitGuess runs for real. That shows the cheap check before the round is
 * known (step 3) lets a removed word through, and that the round's own list
 * (step 5a) decides.
 *
 * TEMPORARY: delete with WORD_LIST_CHANGE_ROUND once round 41 is underway.
 */
vi.mock('../lib/word-validation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/word-validation')>();
  return { ...actual, isValidGuessForRound: vi.fn(actual.isValidGuessForRound) };
});

const REMOVED_WORD = 'REALY'; // in ROUND_41_REMOVED
const ADDED_WORD = 'LATKE'; // in ROUND_41_ADDITIONS
const FID = 41001;

const actual = await vi.importActual<typeof import('../lib/word-validation')>('../lib/word-validation');
const gate = vi.mocked(wordValidation.isValidGuessForRound);

function playAs(roundId: number) {
  gate.mockImplementation((word: string) => actual.isValidGuessForRound(word, roundId));
}

describe('submitGuess applies the round-41 cleanup by round', () => {
  let roundId: number;

  beforeEach(async () => {
    const existing = await getActiveRound();
    if (existing) await resolveRound(existing.id, 99999);
    const round = await createTestRound({ forceAnswer: 'brain' });
    roundId = round.id;
    gate.mockClear();
  });

  afterEach(async () => {
    gate.mockImplementation(actual.isValidGuessForRound);
    await retireActiveRounds();
  });

  it('counts a removed word as a guess in round 40', async () => {
    playAs(40);
    const result = await submitGuess({ fid: FID, word: REMOVED_WORD.toLowerCase() });
    expect(result.status).toBe('incorrect');
    expect(gate).toHaveBeenCalledWith(REMOVED_WORD, roundId);
  });

  it('refuses a removed word from round 41, with no guess consumed', async () => {
    playAs(41);
    const before = await getGuessCountForUserInRound(FID, roundId);
    const result = await submitGuess({ fid: FID, word: REMOVED_WORD });
    expect(result).toEqual({ status: 'invalid_word', reason: 'not_in_dictionary' });
    expect(await getGuessCountForUserInRound(FID, roundId)).toBe(before);
  });

  it('refuses an addition in round 40, with no guess consumed', async () => {
    playAs(40);
    const before = await getGuessCountForUserInRound(FID, roundId);
    const result = await submitGuess({ fid: FID, word: ADDED_WORD });
    expect(result).toEqual({ status: 'invalid_word', reason: 'not_in_dictionary' });
    expect(await getGuessCountForUserInRound(FID, roundId)).toBe(before);
  });

  it('counts an addition as a guess from round 41', async () => {
    playAs(41);
    const result = await submitGuess({ fid: FID, word: ADDED_WORD });
    expect(result.status).toBe('incorrect');
  });
});
