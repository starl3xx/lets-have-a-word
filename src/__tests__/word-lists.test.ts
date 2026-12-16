import { describe, it, expect } from 'vitest';
import {
  getAnswerWords,
  getGuessWords,
  isValidGuess,
  isValidAnswer,
  validateWordLists,
} from '../lib/word-lists';
import {
  WORDS,
  CORE_COMMON,
  BIG_PLACES,
  COMMON_NAMES,
  MORPHOLOGICAL,
  SLANG_ALLOWLIST,
  ROUND_36_ADDITIONS,
  ROUND_41_ADDITIONS,
  ROUND_42_ADDITIONS,
  BANNED_GUESSES,
} from '../data/guess_words_clean';

describe('Word Lists - Milestone 4.13', () => {
  it('should load answer words (clean dictionaries)', () => {
    const words = getAnswerWords();
    expect(words).toBeDefined();
    expect(words.length).toBeGreaterThan(0);
    expect(words.every(w => w.length === 5)).toBe(true);
    expect(words.every(w => /^[A-Z]{5}$/.test(w))).toBe(true);
  });

  it('should load guess words (clean dictionaries)', () => {
    const words = getGuessWords();
    expect(words).toBeDefined();
    expect(words.length).toBeGreaterThan(0);
    expect(words.every(w => w.length === 5)).toBe(true);
    expect(words.every(w => /^[A-Z]{5}$/.test(w))).toBe(true);
  });

  it('should validate that answer words are subset of guess words', () => {
    const answerWords = getAnswerWords();
    const guessWords = new Set(getGuessWords());

    for (const word of answerWords) {
      expect(guessWords.has(word)).toBe(true);
    }
  });

  it('should not contain known garbage Scrabble words', () => {
    const guessWords = new Set(getGuessWords());
    const answerWords = new Set(getAnswerWords());

    // Verify no garbage words
    const garbageWords = ['AALII', 'AARGH', 'XYSTI', 'YEXED', 'ABACA', 'ABAFT'];

    for (const garbage of garbageWords) {
      expect(guessWords.has(garbage)).toBe(false);
      expect(answerWords.has(garbage)).toBe(false);
    }
  });

  it('should validate word lists without errors', () => {
    expect(() => validateWordLists()).not.toThrow();
  });

  it('should correctly validate guesses', () => {
    expect(isValidGuess('brain')).toBe(true);
    expect(isValidGuess('about')).toBe(true);
    expect(isValidGuess('xyzab')).toBe(false);
    expect(isValidGuess('notaword')).toBe(false);
  });

  it('should correctly validate answers', () => {
    expect(isValidAnswer('brain')).toBe(true);
    expect(isValidAnswer('about')).toBe(true);
    // Garbage words should NOT be valid answers
    expect(isValidAnswer('aalii')).toBe(false);
    expect(isValidAnswer('xysti')).toBe(false);
  });
});


/**
 * The words added from round 36.
 *
 * Rounds 1-35 played with 4,438 words, and rounds 36-40 with 4,584. Every
 * round-36 addition is a valid guess and a possible answer.
 */
describe('round 36 word list additions', () => {
  it('adds 146 distinct words', () => {
    expect(ROUND_36_ADDITIONS).toHaveLength(146);
    expect(new Set(ROUND_36_ADDITIONS).size).toBe(146);
  });

  it('keeps every word 5 uppercase letters and none of them banned', () => {
    expect(ROUND_36_ADDITIONS.every(w => /^[A-Z]{5}$/.test(w))).toBe(true);
    const banned = ROUND_36_ADDITIONS.filter(w => BANNED_GUESSES.includes(w));
    expect(banned, `banned words in the additions: ${banned.join(', ')}`).toEqual([]);
  });

  it('keeps every addition playable', () => {
    const missing = ROUND_36_ADDITIONS.filter(w => !isValidGuess(w) || !isValidAnswer(w));
    expect(missing, `additions not playable: ${missing.join(', ')}`).toEqual([]);
  });
});

/** Added to SLANG_ALLOWLIST in the round-41 cleanup. */
const ROUND_41_SLANG = [
  'ANONS', 'DAPPS', 'HODLS', 'LAMBO', 'MEMED', 'MFERS', 'PEPES', 'SPAMS',
  'STONK', 'VIBED', 'WOJAK',
];
const ADDED = [...ROUND_41_ADDITIONS, ...ROUND_41_SLANG];

/**
 * The words added in the round-41 cleanup.
 *
 * Rounds 1-40 played without them. From round 41 they are valid guesses and
 * possible answers.
 */
describe('round 41 word list additions', () => {
  it('adds 293 distinct words in ROUND_41_ADDITIONS', () => {
    expect(ROUND_41_ADDITIONS).toHaveLength(293);
    expect(new Set(ROUND_41_ADDITIONS).size).toBe(293);
  });

  it('adds 11 distinct words to SLANG_ALLOWLIST', () => {
    expect(new Set(ROUND_41_SLANG).size).toBe(11);
    expect(ROUND_41_SLANG.filter(w => !SLANG_ALLOWLIST.includes(w))).toEqual([]);
    expect(ROUND_41_SLANG.filter(w => ROUND_41_ADDITIONS.includes(w))).toEqual([]);
  });

  it('keeps every addition 5 uppercase letters and none of them banned', () => {
    expect(ADDED.every(w => /^[A-Z]{5}$/.test(w))).toBe(true);
    const banned = ADDED.filter(w => BANNED_GUESSES.includes(w));
    expect(banned, `banned words in the additions: ${banned.join(', ')}`).toEqual([]);
  });

  it('makes every addition a valid guess and a possible answer', () => {
    const missing = ADDED.filter(w => !isValidGuess(w) || !isValidAnswer(w));
    expect(missing, `additions not playable: ${missing.join(', ')}`).toEqual([]);
  });
});

/**
 * The words removed in the round-41 cleanup: 66 banned, 443 simply dropped.
 * The PR that made the cleanup (#338) lists all 509. A sample of each kind
 * stands in for them here.
 */
const REMOVED_AND_BANNED = ['GROPE', 'GULAG', 'LEPER', 'WENCH'];
const REMOVED_NOT_BANNED = ['AIRES', 'DROIT', 'IVIED', 'REALY', 'ZYNGA'];

describe('round 41 word list removals', () => {
  it('bans 82 words, the 66 from the cleanup included', () => {
    expect(BANNED_GUESSES).toHaveLength(82);
    expect(REMOVED_AND_BANNED.filter(w => !BANNED_GUESSES.includes(w))).toEqual([]);
    expect(REMOVED_NOT_BANNED.filter(w => BANNED_GUESSES.includes(w))).toEqual([]);
  });

  it('deletes removed words from the category arrays, so the ban is not all that keeps them out', () => {
    const arrays = { CORE_COMMON, BIG_PLACES, COMMON_NAMES, MORPHOLOGICAL, SLANG_ALLOWLIST, ROUND_36_ADDITIONS, ROUND_41_ADDITIONS, ROUND_42_ADDITIONS };
    for (const [name, list] of Object.entries(arrays)) {
      const left = [...REMOVED_AND_BANNED, ...REMOVED_NOT_BANNED].filter(w => list.includes(w));
      expect(left, `removed words still in ${name}: ${left.join(', ')}`).toEqual([]);
    }
  });

  it('makes no removed word a valid guess or answer', () => {
    const playable = [...REMOVED_AND_BANNED, ...REMOVED_NOT_BANNED].filter(w => isValidGuess(w) || isValidAnswer(w));
    expect(playable, `removed words still playable: ${playable.join(', ')}`).toEqual([]);
  });

});

/**
 * The words added for round 42.
 *
 * Rounds 1-41 played without them. From round 42 they are valid guesses and
 * possible answers.
 */
describe('round 42 word list additions', () => {
  it('adds DEYSI, MELLO, and PAXOS, and only those', () => {
    expect(ROUND_42_ADDITIONS).toEqual(['DEYSI', 'MELLO', 'PAXOS']);
  });

  it('adds no word that an earlier array already holds', () => {
    const earlier = [
      ...CORE_COMMON, ...BIG_PLACES, ...COMMON_NAMES, ...MORPHOLOGICAL,
      ...SLANG_ALLOWLIST, ...ROUND_36_ADDITIONS, ...ROUND_41_ADDITIONS,
    ];
    expect(ROUND_42_ADDITIONS.filter(w => earlier.includes(w))).toEqual([]);
    expect(ROUND_42_ADDITIONS.filter(w => BANNED_GUESSES.includes(w))).toEqual([]);
  });

  it('makes every addition a valid guess and a possible answer', () => {
    const missing = ROUND_42_ADDITIONS.filter(w => !isValidGuess(w) || !isValidAnswer(w));
    expect(missing, `additions not playable: ${missing.join(', ')}`).toEqual([]);
    for (const w of ['DEYSI', 'MELLO', 'PAXOS']) expect(WORDS).toContain(w);
  });

  it('makes WORDS the canonical 4,382: 4,379 + 3', () => {
    expect(WORDS).toHaveLength(4382);
    expect(getGuessWords()).toHaveLength(4382);
    expect(new Set(WORDS).size).toBe(4382);
  });
});
