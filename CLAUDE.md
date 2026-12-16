# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Let's Have A Word is a massively multiplayer 5-letter word guessing game on Farcaster. All players worldwide hunt the same secret word, with incorrect guesses displayed on a spinning wheel. Winners receive proportional payouts from a global prize pool.

**Prize currency is per-round, and both eras are live at once.** Rounds 1–33 paid ETH; round 34 onward pays $WORD. Never infer the currency from a build flag or a global constant — read `rounds.prize_currency`, because the archive renders both eras on one screen. Guess packs and Superguesses are bought with **ETH** in both eras; 80% of each purchase is converted and credited to the $WORD pool.

Several bugs have come from a hand-written field list silently dropping `prize_currency` — `Round.prizeCurrency` is optional, so nothing type-checks the omission and a missing value reads as an ETH round. If you `select()` a round and rebuild it into an object, carry the currency columns.

## Commands

```bash
# Development
npm run dev                    # Start Next.js dev server
npm run build                  # Build for production
npm run test                   # Run Vitest tests

# Database
npm run db:generate            # Generate Drizzle migrations from schema
npm run db:migrate             # Apply migrations
npm run db:studio              # Open Drizzle Studio GUI

# Utilities
npm run validate               # Validate word lists, migrations, crypto setup
npm run seed                   # Seed database with default game rules
npm run simulate-round         # Simulate full round on Sepolia testnet
npm run create-round           # Manually create a new game round
npm run oracle:cron            # Update $WORD market cap oracle
```

## Architecture

**Tech Stack**: Next.js 14, PostgreSQL + Drizzle ORM, Wagmi, Base blockchain, Farcaster Mini App SDK, Upstash Redis

### Entry Points
- `/pages/index.tsx` - Main game page with GameContent component
- `/pages/splash.tsx` - OG Hunter prelaunch campaign (when `NEXT_PUBLIC_PRELAUNCH_MODE=1`)
- `/pages/admin/index.tsx` - Admin dashboard with Operations, Analytics, Archive, Economics tabs

### Core Library (`/src/lib/`)
- `guesses.ts` - Guess submission and validation
- `daily-limits.ts` - Free/paid guess allocation and consumption order
- `rounds.ts` - Round lifecycle management
- `jackpot-contract.ts` - Base smart contract interactions
- `economics.ts` - Prize pool calculations and payouts
- `prize-display.ts` - How to render a prize; one place, so components do not each grow a currency branch
- `round-prize.ts` / `word-amounts.ts` - Currency-aware prize reads and $WORD arithmetic
- `word-jackpot-contract.ts` - WordJackpot (round 34+ prizes); `jackpot-contract.ts` is the ETH-era contract
- `word-pool-credits.ts` - Credits purchases to the $WORD pool, batched and flushed before resolve
- `encryption.ts` - AES-256-GCM answer encryption at rest
- `appErrors.ts` - 40+ unified error codes with user-facing messages

### API Structure (`/pages/api/`)
- **Game**: `/api/game.ts`, `/api/guess.ts`, `/api/wheel.ts`, `/api/round-state.ts`, `/api/user-state.ts`
- **Economy**: `/api/purchase-guess-pack.ts`, `/api/guess-pack-pricing.ts`, `/api/share-callback.ts`
- **Admin**: `/api/admin/operational/*` (kill switch, start/resolve rounds, contract diagnostics)
- **Cron**: `/api/cron/*` (health checks, oracle updates, archive sync, refund processing)

### Database Schema (`/src/db/schema.ts`)
Core tables: `users`, `rounds`, `guesses`, `daily_guess_state`, `round_payouts`, `pack_purchases`, `user_badges`, `game_rules`

### Word List (`/src/data/guess_words_clean.ts`)
- **4,382 curated words** - unified list for guessing and answers. Rounds 1-35 played with 4,438; the 146 `ROUND_36_ADDITIONS` count from round 36. Rounds 36-40 played with 4,584. The round-41 cleanup removed 509 words (66 of them moved to `BANNED_GUESSES`, and deleted from the category arrays too) and added 304 (`ROUND_41_ADDITIONS`, plus 11 in `SLANG_ALLOWLIST`). Round 41 played with 4,379; the three `ROUND_42_ADDITIONS` words (DEYSI, MELLO, and PAXOS) count from round 42.
- **A word list change while a round is live needs a temporary round gate**: that round's answer, bonus words and burn words were committed from the old list. See #326/#331 (round 36) and #338 plus its cleanup (round 41). Put the gate's machinery in its own file, never in `guess_words_clean.ts`.
- **The list is also Lexigotchi’s Dictionary**: Lexigotchi vendors `guess_words_clean.ts` byte for byte, so keep LHAW-only code out of it. Player-facing copy (the in-app FAQ, `FAQ.md`, `docs/GITBOOK.md`) says the two games share the list: keep that and every count in step when the list changes.
- Categories: CORE_COMMON (3,455), BIG_PLACES (19), COMMON_NAMES (31), MORPHOLOGICAL (391), SLANG_ALLOWLIST (47), ROUND_36_ADDITIONS (146), ROUND_41_ADDITIONS (293), ROUND_42_ADDITIONS (3)
- BANNED_GUESSES (82 words) filtered out automatically
- Uses `Set` for O(1) lookup performance

## Key Patterns

### Game Economics
- **Prize Split**: 80% winner | 10% Top 10 | 5% seed | 5% referrer (no referrer: 2.5% each → Top 10 & seed)
- **Seed Cap**: 0.02 ETH for ETH rounds (overflow → creator wallet). $WORD rounds cap the carry at `WORD_SEED_CARRY_MULTIPLE` × the round's own seed, priced by oracle at seed time.
- **Top 10 Lock**: Only guesses 1-850 count for rankings; later guesses win but don't rank (was 750 for rounds 1-3)
- **Guess Types**: Free (base) → $WORD bonus → Share bonus → Paid (consumed in order)
- **Daily Reset**: 11:00 UTC for free guesses
- **Pack Purchases**: Unlimited with volume pricing tiers (1×, 1.5×, 2× multipliers)

### Onchain Fairness
- **Commit-Reveal**: Answer committed to Base contract before guessing starts
- **Column Encryption**: Answers encrypted at rest with AES-256-GCM
- **Verification**: `/verify` page shows all onchain commitments and reveals

### Operational Safety
- **Kill Switch**: Cancels current round and triggers refunds
- **Dead Day Mode**: Finishes current round, prevents new ones
- **Sepolia Simulation**: Test full round lifecycle on testnet before mainnet

### Rate Limiting (Upstash Redis)
- Guesses: 8/10s burst + 30/60s sustained
- Purchases: 4/5min
- Fail-open if Redis unavailable

## Development Modes

```bash
NEXT_PUBLIC_TEST_MID_ROUND=true   # Pre-seeded round with mock data
NEXT_PUBLIC_LHAW_DEV_MODE=true    # No onchain calls, mock data, always shows tutorial
NEXT_PUBLIC_PRELAUNCH_MODE=1      # Routes all traffic to /splash
```

## Code Style

- **Apostrophes**: Use curly apostrophes (') not straight ones (') in UI text
- **No CLI scripts**: The user does not run anything via command line. Always create API endpoints (in `/pages/api/admin/operational/`) for admin tasks, data migrations, backfills, etc. Never suggest running npm scripts or CLI commands for operational tasks.

## Before You Write New Code

The 2026-08 admin cleanup deleted 26 one-off endpoints and ~1,300 dead lines. Most of it should never have been written. Before adding code, walk this ladder:

1. **Reuse an existing helper.** Formatting, status display, and prize rendering already have one home each: `components/admin/format.ts`, `components/admin/ui.tsx`, `components/admin/operational-status.tsx`, `src/lib/prize-display.ts`. Duplicating their logic is a known Bugbot magnet.
2. **Grow an existing endpoint before creating a new one.** A new parameter on an existing admin endpoint beats a new file that outlives its incident.
3. **No new dependencies** when the stdlib or an already-installed package does the job.
4. **One-incident code is born with an expiry.** If an endpoint or script exists for a single backfill or investigation, say so in the PR and delete it when the incident closes.

This ladder never overrides the defensive rules above: always carry the `prize_currency` columns, keep era-gating, and keep input validation and auth checks — minimalism trims scope, not safety.

## Changelog

When making changes, update the **Changelog** section in README.md:
- Add entries in **reverse chronological order** (newest first)
- Format: `### YYYY-MM-DD (after Round N)` or `### YYYY-MM-DD (during Round N)`
- Combine all changes from the same day into a single entry, even across multiple commits
- Keep entries concise with bullet points describing what changed

## Required Environment Variables

- `DATABASE_URL` - PostgreSQL connection
- `BASE_RPC_URL` - Base network RPC
- `NEYNAR_API_KEY` - Farcaster API access
- `OPERATOR_PRIVATE_KEY` - Contract transaction signing
- `ANSWER_ENCRYPTION_KEY` - 32-byte hex for AES-256-GCM

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

This codebase is yours: what it's for and how it's built are your call, and you'll keep building on it.
