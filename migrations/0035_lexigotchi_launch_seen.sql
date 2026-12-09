-- 0035: seen-flag for the one-time Lexigotchi launch popup.
--
-- The popup says Lexigotchi opens on Base mainnet on December 22, 2026, and
-- that beta testers who finish its checklist by December 21 get the gift-only
-- Holidays 2026 card face. It replaces the beta-tester popup of 0034. A new
-- flag, because has_seen_lexigotchi_beta is already true for every player who
-- saw that one, and this news is for them too. has_seen_lexigotchi_beta stays,
-- as the record of who saw the beta ask.
--
-- APPLY BEFORE DEPLOYING. schema.ts names this column, so every full-row read
-- of `users` selects it; code deployed ahead of the column breaks those reads.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS has_seen_lexigotchi_launch boolean NOT NULL DEFAULT false;
