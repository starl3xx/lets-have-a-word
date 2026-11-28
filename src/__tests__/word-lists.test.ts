import { describe, it, expect } from 'vitest';
import { createHash } from 'crypto';
import {
  getAnswerWords,
  getGuessWords,
  isValidGuess,
  isValidAnswer,
  validateWordLists,
} from '../lib/word-lists';
import {
  isValidGuessForRound,
  isValidGuessInAnyList,
  isValidGuessForTyping,
  getWordsForRound,
  getWordCountForRound,
  WORD_LIST_CHANGE_ROUND,
} from '../lib/word-validation';
import {
  WORDS,
  CORE_COMMON,
  BIG_PLACES,
  COMMON_NAMES,
  MORPHOLOGICAL,
  SLANG_ALLOWLIST,
  ROUND_36_ADDITIONS,
  ROUND_41_ADDITIONS,
  BANNED_GUESSES,
} from '../data/guess_words_clean';
import {
  WORDS_THROUGH_ROUND_40,
  ROUND_41_SLANG_ADDITIONS,
  ROUND_41_BANNED,
  ROUND_41_REMOVED,
} from '../data/words_through_round_40';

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
 * Rounds 1-35 played with 4,438 words; rounds 36-40 play with 4,584. Every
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

  it('keeps every addition playable, in round 40 and from round 41', () => {
    expect(WORDS_THROUGH_ROUND_40).toHaveLength(4584);
    const missing = ROUND_36_ADDITIONS.filter(w => !isValidGuess(w) || !isValidAnswer(w));
    expect(missing, `additions not playable: ${missing.join(', ')}`).toEqual([]);
    const missingIn40 = ROUND_36_ADDITIONS.filter(w => !isValidGuessForRound(w, 40));
    expect(missingIn40, `additions not playable in round 40: ${missingIn40.join(', ')}`).toEqual([]);
  });
});

const REMOVED = [...ROUND_41_BANNED, ...ROUND_41_REMOVED];
const ADDED = [...ROUND_41_ADDITIONS, ...ROUND_41_SLANG_ADDITIONS];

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
    expect(ROUND_41_SLANG_ADDITIONS).toHaveLength(11);
    expect(new Set(ROUND_41_SLANG_ADDITIONS).size).toBe(11);
    expect(ROUND_41_SLANG_ADDITIONS.filter(w => !SLANG_ALLOWLIST.includes(w))).toEqual([]);
    expect(ROUND_41_SLANG_ADDITIONS.filter(w => ROUND_41_ADDITIONS.includes(w))).toEqual([]);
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

  it('adds only words round 40 did not have', () => {
    const round40 = new Set(WORDS_THROUGH_ROUND_40);
    expect(ADDED.filter(w => round40.has(w))).toEqual([]);
  });
});

/**
 * The words removed in the round-41 cleanup: 66 banned, 443 simply dropped.
 */
describe('round 41 word list removals', () => {
  it('removes 509 distinct words: 66 banned, 443 not', () => {
    expect(ROUND_41_BANNED).toHaveLength(66);
    expect(ROUND_41_REMOVED).toHaveLength(443);
    expect(new Set(REMOVED).size).toBe(509);
    expect(REMOVED.every(w => /^[A-Z]{5}$/.test(w))).toBe(true);
  });

  it('bans the 66 and leaves the 443 off BANNED_GUESSES', () => {
    expect(ROUND_41_BANNED.filter(w => !BANNED_GUESSES.includes(w))).toEqual([]);
    expect(ROUND_41_REMOVED.filter(w => BANNED_GUESSES.includes(w))).toEqual([]);
    expect(BANNED_GUESSES).toHaveLength(82);
  });

  it('deletes every removed word from the category arrays, so the ban is not all that keeps it out', () => {
    const arrays = { CORE_COMMON, BIG_PLACES, COMMON_NAMES, MORPHOLOGICAL, SLANG_ALLOWLIST, ROUND_36_ADDITIONS, ROUND_41_ADDITIONS };
    for (const [name, list] of Object.entries(arrays)) {
      const left = REMOVED.filter(w => list.includes(w));
      expect(left, `removed words still in ${name}: ${left.join(', ')}`).toEqual([]);
    }
  });

  it('makes no removed word a valid guess or answer from round 41', () => {
    const playable = REMOVED.filter(w => isValidGuess(w) || isValidAnswer(w) || isValidGuessForRound(w, 41));
    expect(playable, `removed words still playable: ${playable.join(', ')}`).toEqual([]);
  });

  it('makes WORDS the canonical 4,379: 4,584 - 509 + 304', () => {
    expect(WORDS).toHaveLength(4379);
    expect(getGuessWords()).toHaveLength(4379);
    expect(new Set(WORDS).size).toBe(4379);
  });
});

/**
 * Round 40 keeps the list it started with.
 *
 * Round 40 was live when the round-41 cleanup landed. Its answer, bonus words
 * and burn words were committed onchain from the 4,584-word list, so its
 * guesses, its wheel and its Superguess pricing must keep using that list.
 * TEMPORARY: delete with WORD_LIST_CHANGE_ROUND once round 41 is underway.
 */
describe('round 40 keeps the list it started with', () => {
  it('pins round 40 to the exact list WORDS held before the cleanup', () => {
    // sha256 of WORDS.join('\n') on main at 318756a, before this change.
    const fingerprint = createHash('sha256').update(WORDS_THROUGH_ROUND_40.join('\n')).digest('hex');
    expect(fingerprint).toBe('f830f138be8fa4b781f1b10b3c0ec2fc5b1e4f5e97ad6d758970b7ef15188cfb');
  });

  it('serves round 40 its 4,584 words: every removed word in, no addition', () => {
    expect(WORD_LIST_CHANGE_ROUND).toBe(41);
    const round40 = getWordsForRound(40);
    expect(round40).toHaveLength(4584);
    expect(round40).toEqual(WORDS_THROUGH_ROUND_40);
    expect(getWordCountForRound(40)).toBe(4584);
    for (const w of REMOVED) {
      expect(isValidGuessForRound(w, 40), `${w} in round 40`).toBe(true);
      expect(isValidGuessForRound(w.toLowerCase(), 40), `${w} lowercase in round 40`).toBe(true);
    }
    for (const w of ADDED) {
      expect(isValidGuessForRound(w, 40), `${w} in round 40`).toBe(false);
    }
  });

  it('serves round 41 and later the new list', () => {
    for (const roundId of [41, 42]) {
      expect(getWordsForRound(roundId)).toEqual(WORDS);
      expect(getWordCountForRound(roundId)).toBe(4379);
      for (const w of ADDED) expect(isValidGuessForRound(w, roundId), `${w} in round ${roundId}`).toBe(true);
      for (const w of REMOVED) expect(isValidGuessForRound(w, roundId), `${w} in round ${roundId}`).toBe(false);
    }
  });

  it('changes the list by exactly the cleanup, in both directions', () => {
    const now = new Set(WORDS);
    const before = new Set(WORDS_THROUGH_ROUND_40);
    expect(WORDS_THROUGH_ROUND_40.filter(w => !now.has(w)).sort()).toEqual([...REMOVED].sort());
    expect(WORDS.filter(w => !before.has(w)).sort()).toEqual([...ADDED].sort());
  });

  it('lets the pre-check through a word from either list, and nothing else', () => {
    expect([...REMOVED, ...ADDED].filter(w => !isValidGuessInAnyList(w))).toEqual([]);
    expect(isValidGuessInAnyList('BRAIN')).toBe(true);
    expect(isValidGuessInAnyList('xyzab')).toBe(false);
  });

  it('fails open in the typing hint until a round 41 or later is known', () => {
    for (const roundId of [null, 0, 40]) {
      expect(isValidGuessForTyping('REALY', roundId), `removed word, round ${roundId}`).toBe(true);
      expect(isValidGuessForTyping('LATKE', roundId), `addition, round ${roundId}`).toBe(true);
      expect(isValidGuessForTyping('xyzab', roundId)).toBe(false);
    }
    expect(isValidGuessForTyping('REALY', 41)).toBe(false);
    expect(isValidGuessForTyping('LATKE', 41)).toBe(true);
  });

  it('still accepts ordinary words in round 40', () => {
    expect(isValidGuessForRound('BRAIN', 40)).toBe(true);
    expect(isValidGuessForRound('xyzab', 40)).toBe(false);
  });
});
