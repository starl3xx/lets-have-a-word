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
  getWordsForRound,
  WORD_LIST_EXPANSION_ROUND,
} from '../lib/word-validation';
import {
  WORDS,
  WORDS_THROUGH_ROUND_40,
  ROUND_36_ADDITIONS,
  ROUND_41_ADDITIONS,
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

/**
 * The words added from round 41.
 *
 * Rounds 1-40 played without them. From round 41 they are valid guesses and
 * possible answers, and WORDS holds 4,590.
 */
describe('round 41 word list additions', () => {
  it('adds 6 distinct words', () => {
    expect(ROUND_41_ADDITIONS).toHaveLength(6);
    expect(new Set(ROUND_41_ADDITIONS).size).toBe(6);
  });

  it('keeps every word 5 uppercase letters and none of them banned', () => {
    expect(ROUND_41_ADDITIONS.every(w => /^[A-Z]{5}$/.test(w))).toBe(true);
    const banned = ROUND_41_ADDITIONS.filter(w => BANNED_GUESSES.includes(w));
    expect(banned, `banned words in the additions: ${banned.join(', ')}`).toEqual([]);
  });

  it('makes WORDS the canonical 4,590, additions included', () => {
    expect(WORDS).toHaveLength(4590);
    expect(getGuessWords()).toHaveLength(4590);
    const missing = ROUND_41_ADDITIONS.filter(w => !isValidGuess(w) || !isValidAnswer(w));
    expect(missing, `additions not playable: ${missing.join(', ')}`).toEqual([]);
  });
});

/**
 * Round 40 keeps the list it started with.
 *
 * Round 40 was live when ROUND_41_ADDITIONS landed. Its answer, bonus words
 * and burn words were committed onchain from the 4,584-word list, so its
 * guesses, its wheel and its Superguess pricing must keep using that list.
 * TEMPORARY: delete with WORD_LIST_EXPANSION_ROUND once round 41 is underway.
 */
describe('round 40 keeps the list it started with', () => {
  it('pins round 40 to the exact list WORDS held before the additions', () => {
    // sha256 of WORDS.join('\n') on main at 318756a, before this change.
    const fingerprint = createHash('sha256').update(WORDS_THROUGH_ROUND_40.join('\n')).digest('hex');
    expect(fingerprint).toBe('f830f138be8fa4b781f1b10b3c0ec2fc5b1e4f5e97ad6d758970b7ef15188cfb');
  });

  it('serves round 40 the 4,584 words and none of the six', () => {
    const round40 = getWordsForRound(40);
    expect(round40).toHaveLength(4584);
    expect(round40).toEqual(WORDS_THROUGH_ROUND_40);
    expect(ROUND_41_ADDITIONS.filter(w => round40.includes(w))).toEqual([]);
    for (const w of ROUND_41_ADDITIONS) {
      expect(isValidGuessForRound(w, 40), `${w} in round 40`).toBe(false);
      expect(isValidGuessForRound(w.toLowerCase(), 40), `${w} lowercase in round 40`).toBe(false);
    }
  });

  it('serves round 41 and later all 4,590 words, the six included', () => {
    expect(WORD_LIST_EXPANSION_ROUND).toBe(41);
    for (const roundId of [41, 42]) {
      expect(getWordsForRound(roundId)).toEqual(WORDS);
      for (const w of ROUND_41_ADDITIONS) {
        expect(isValidGuessForRound(w, roundId), `${w} in round ${roundId}`).toBe(true);
      }
    }
  });

  it('grows the list without dropping any word round 40 had', () => {
    const words = new Set(WORDS);
    expect(WORDS_THROUGH_ROUND_40.filter(w => !words.has(w))).toEqual([]);
    expect([...WORDS_THROUGH_ROUND_40, ...ROUND_41_ADDITIONS].sort()).toEqual(WORDS);
  });

  it('still accepts ordinary words in round 40', () => {
    expect(isValidGuessForRound('BRAIN', 40)).toBe(true);
    expect(isValidGuessForRound('xyzab', 40)).toBe(false);
  });
});
