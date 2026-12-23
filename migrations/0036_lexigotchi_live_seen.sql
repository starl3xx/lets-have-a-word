-- 0036: seen-flag for the one-time “Lexigotchi is live” popup.
--
-- Lexigotchi opened on Base on December 22, 2026. The popup says so, and
-- replaces the launch popup of 0035, which stopped at Lexigotchi's beta
-- snapshot. A new flag, because has_seen_lexigotchi_launch is already true for
-- every player who saw that one, and this news is for them too.
-- has_seen_lexigotchi_launch stays, as the record of who saw it.
--
-- APPLY BEFORE DEPLOYING. schema.ts names this column, so every full-row read
-- of `users` selects it; code deployed ahead of the column breaks those reads.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS has_seen_lexigotchi_live boolean NOT NULL DEFAULT false;
