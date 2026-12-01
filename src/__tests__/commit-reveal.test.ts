import { describe, it, expect } from 'vitest';
import {
  generateSalt,
  computeCommitHash,
  verifyCommit,
  createCommitment,
  createBonusWordsCommitment,
  verifyBonusWordsCommitment,
} from '../lib/commit-reveal';
import { WORDS } from '../data/guess_words_clean';

describe('Commit-Reveal', () => {
  it('should generate random salts', () => {
    const salt1 = generateSalt();
    const salt2 = generateSalt();

    expect(salt1).toBeDefined();
    expect(salt2).toBeDefined();
    expect(salt1).not.toBe(salt2); // Should be different
    expect(salt1.length).toBe(64); // 32 bytes = 64 hex chars
  });

  it('should compute consistent commit hashes', () => {
    const salt = 'test-salt-123';
    const answer = 'crane';

    const hash1 = computeCommitHash(salt, answer);
    const hash2 = computeCommitHash(salt, answer);

    expect(hash1).toBe(hash2); // Same input = same hash
    expect(hash1.length).toBe(64); // SHA-256 = 64 hex chars
  });

  it('should verify correct commits', () => {
    const salt = 'test-salt-456';
    const answer = 'slate';
    const commitHash = computeCommitHash(salt, answer);

    expect(verifyCommit(salt, answer, commitHash)).toBe(true);
  });

  it('should reject incorrect commits', () => {
    const salt = 'test-salt-789';
    const correctAnswer = 'crane';
    const wrongAnswer = 'slate';
    const commitHash = computeCommitHash(salt, correctAnswer);

    expect(verifyCommit(salt, wrongAnswer, commitHash)).toBe(false);
  });

  it('should create valid commitments', () => {
    const answer = 'audio';
    const { salt, commitHash } = createCommitment(answer);

    expect(salt).toBeDefined();
    expect(commitHash).toBeDefined();
    expect(verifyCommit(salt, answer, commitHash)).toBe(true);
  });

  it('should create unique commitments for same answer', () => {
    const answer = 'sharp';
    const commitment1 = createCommitment(answer);
    const commitment2 = createCommitment(answer);

    // Different salts
    expect(commitment1.salt).not.toBe(commitment2.salt);
    // Different commit hashes
    expect(commitment1.commitHash).not.toBe(commitment2.commitHash);
    // Both valid
    expect(verifyCommit(commitment1.salt, answer, commitment1.commitHash)).toBe(true);
    expect(verifyCommit(commitment2.salt, answer, commitment2.commitHash)).toBe(true);
  });
});

// Words the round-41 cleanup removed: the first four banned, the rest dropped.
const ROUND_41_REMOVED_SAMPLE = [
  'GROPE', 'GULAG', 'LEPER', 'WENCH',
  'AIRES', 'ALGAL', 'ALTHO', 'ALWAY', 'AMIGA', 'AMINE', 'ANJOU', 'ANOVA', 'ANSAR',
  'DROIT', 'IVIED', 'REALY', 'ZYNGA',
];

/**
 * Past-round verification reads no word list.
 *
 * A round's commitment is sha256(salt || answer), checked from the two stored
 * values alone, and the /verify page and archive import no word list. So
 * the round-41 cleanup, which removed 509 words, cannot change whether round
 * 40, or any earlier round, verifies. These tests pin that.
 */
describe('past-round verification does not depend on the current word list', () => {
  it('keeps the commit hash formula fixed, so stored onchain commitments still verify', () => {
    const salt = '000000000000000000000000000000000000000000000000000000000000002a';
    const pinned = '66554cd31a77ea683f2a5927bb29e881840e9d5c0a336d542c565b832d0eea76';
    expect(computeCommitHash(salt, 'BRAIN')).toBe(pinned);
    expect(verifyCommit(salt, 'BRAIN', pinned)).toBe(true);
  });

  it('verifies an answer that is no longer in WORDS', () => {
    // PYGMY left the list on 2026-04-02. A round that had it as its answer
    // must still verify against today's code.
    expect(WORDS).not.toContain('PYGMY');
    const { salt, commitHash } = createCommitment('PYGMY');
    expect(verifyCommit(salt, 'PYGMY', commitHash)).toBe(true);
  });

  it('verifies bonus words that are no longer in WORDS', () => {
    const bonusWords = ['PYGMY', ...ROUND_41_REMOVED_SAMPLE.slice(4, 13)];
    expect(bonusWords.filter(w => WORDS.includes(w))).toEqual([]);
    const { masterSalt, individualSalts, commitHash } = createBonusWordsCommitment(bonusWords);
    expect(verifyBonusWordsCommitment(masterSalt, bonusWords, individualSalts, commitHash)).toBe(true);
  });

  it('verifies words the round-41 cleanup removed, banned ones included', () => {
    for (const word of ROUND_41_REMOVED_SAMPLE) {
      expect(WORDS, word).not.toContain(word);
      const { salt, commitHash } = createCommitment(word);
      expect(verifyCommit(salt, word, commitHash), word).toBe(true);
    }
  });
});
