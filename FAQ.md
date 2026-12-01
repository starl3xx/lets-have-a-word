# Let's Have A Word! – FAQ

> **Prize currency.** Rounds 1–33 paid **ETH**. From round 34 the prize pool is
> denominated in **$WORD**. Guess packs and Superguesses are bought with **ETH**
> in both eras — 80% of each purchase is converted and credited to the pool.
> Where this document says ETH about the prize pool, it is describing rounds
> 1–33.

## How does the game work?

Every **Let's Have A Word!** player worldwide is hunting the same secret 5-letter word. Every incorrect guess helps everyone else by removing that word from play.

The **prize pool** is the total value collected during a round as players purchase guess packs — ETH in rounds 1–33, $WORD from round 34. When someone guesses correctly, the round ends and the **jackpot** — the winner's share of the prize pool — is paid out automatically onchain. A new round then starts with a new secret word.

## Can I see the word after someone wins?

**Yes.** When a round is won, the secret word is revealed publicly by @letshaveaword.

You can view all past winning words, round details, and payouts in the Round Archive:
https://letshaveaword.fun/archive

You can also independently verify each round's cryptographic commitments and reveals at:
https://letshaveaword.fun/verify

## What does "provably fair" mean?

Before each round begins, Let's Have A Word **commits onchain** to all **16 words** — the secret word, 10 bonus words, and 5 burn words — using cryptographic hashes.

The secret word is committed as a SHA-256 hash (with a hidden salt) to the JackpotManager contract. The 15 bonus and burn words are committed as keccak256 hashes to the WordManager contract. These commitments guarantee that **no words can be changed mid-round** — not by the game, not by the creator, not by anyone. Importantly, **the creator does not know the secret word while the round is live**. Words are only revealed after they're found or the round ends.

When a round ends:
- The secret word and salt are revealed by @letshaveaword
- Bonus and burn word hashes are verified against the committed values
- Anyone can recompute the hashes
- Anyone can verify all 16 words were fixed from the very start

You don't have to trust this; you can verify every round yourself at:
https://letshaveaword.fun/verify

This commit–reveal process makes every round transparent, verifiable, and fair.

---

## What are bonus words?

Each round has **10 hidden bonus words**, randomly selected from the full word list. When you guess one, you automatically receive **$1.50 of $WORD**, priced the moment you find it, so the number of tokens moves with the market. You don't need to do anything special — just guess a 5-letter word as usual, and if it matches a bonus word, the reward is sent to your connected wallet. You also earn **+250 XP** and the **Side Quest** Wordmark.

Bonus words are committed onchain as keccak256 hashes before the round starts, so no one (including the game's creator) can change them mid-round. When you find one, the contract verifies your word against the committed hash before releasing tokens.

## What are burn words?

Each round has **5 hidden burn words**, randomly selected from the full word list. When you guess one, **5M $WORD tokens are permanently destroyed** — burned from the supply forever. You don't receive any $WORD for finding a burn word, but you do earn **+100 XP** and the **Arsonist** Wordmark.

Like bonus words, burn words are committed onchain as keccak256 hashes before the round starts. The contract verifies the word against its committed hash before executing the burn.

## What is a Superguess?

Superguess is a high-stakes late-game mechanic. After the round reaches **850 guesses**, any player can purchase a Superguess with ETH for an **exclusive 25-guess, 10-minute window**.

During a Superguess, all other players are paused and watch live as spectators. If the Superguesser finds the secret word, they win the jackpot. If they use all 25 guesses or time runs out, normal play resumes immediately.

The price is **half the current prize pool** (minimum $10) and converts to ETH at purchase. 80% of the payment grows the prize pool, so even a missed Superguess makes the round bigger for everyone. Purchasing a Superguess earns the **Showstopper** Wordmark. One Superguess per round.

## What are Wordmarks?

Wordmarks are **collectible badges** displayed on your profile. You earn them by hitting specific milestones or achievements during gameplay. Once earned, they're yours permanently.

Here's the full list:

- **OG Hunter** — Participated in the OG Hunter prelaunch campaign
- **Side Quest** — Found a bonus word during a round
- **Arsonist** — Found a burn word during a round
- **Jackpot Winner** — Won a round jackpot
- **Double Dub** — Found two or more special words (bonus, burn, or secret) in the same round
- **Patron** — Someone you referred won a jackpot (you received the referrer payout)
- **Quickdraw** — Placed in the Top 10 Early Guessers
- **Encyclopedic** — Guessed words starting with every letter A–Z
- **Baker's Dozen** — Guessed words starting with 13 different letters, on 13 different days (only the first guess of each day counts)
- **Showstopper** — Purchased a Superguess
- **Early Adopter** — Played in any of the first 18 rounds
- **Trailblazer** — Made a round's #1 global guess

---

## What are free guesses?

Every player gets **1 free guess per day**. Free guesses don't cost anything (obvs) but can still win the jackpot. Free guesses **are** counted in the Top 10 Early Guessers ranking.

Free guesses reset daily at **11:00 UTC**.

## How do I get more guesses?

You can earn bonus free guesses by:
1. Sharing your daily guess on Farcaster (+1 guess/day)
2. Holding [$WORD](https://farcaster.xyz/~/token/eip155:8453/erc20:0x304e649e69979298BD1AEE63e175ADf07885fb4b) tokens (+1 to +3 guesses/day depending on balance and market cap tier)

You can also purchase paid guess packs (3 guesses per pack, unlimited purchases with volume-based pricing).

## What's the $WORD bonus?

Holding [$WORD](https://farcaster.xyz/~/token/eip155:8453/erc20:0x304e649e69979298BD1AEE63e175ADf07885fb4b) tokens gives you bonus free guesses every day. The tiers are set in **USD value**, so they stay fair as the token price moves:

- ~$25 of $WORD → **+1 guess/day** (Tier 1)
- ~$50 of $WORD → **+2 guesses/day** (Tier 2)
- ~$75 of $WORD → **+3 guesses/day** (Tier 3)

Staked tokens count toward your effective balance. The USD value converts to a token amount with the live onchain oracle, updated every 15 minutes.

## Why do I need $WORD to play? (round 34+)

From round 34, playing requires about **$3 of $WORD** in your wallet — held or staked, your choice. You keep the tokens; playing spends nothing.

**Played before round 28?** You are grandfathered in and play free forever.

This keeps the prize pool safe from bot farms: thousands of throwaway accounts each need their own funded wallet, which makes farming unprofitable. Buying an ETH guess pack does not replace the requirement — the $3 of $WORD is what proves an account is real.

## What is $WORD?

$WORD is the native token of Let's Have A Word. It powers the game's economy through holder bonuses, burn mechanics, and staking rewards.

Tap the **$WORD** button in the nav bar to view your balance, staking, and tokenomics.

## How does the $WORD token work in-game?

$WORD is the game's token on Base. It ties into gameplay in a few ways:

- **Bonus guesses**: Hold ~$25+ of $WORD to earn extra free guesses daily
- **Bonus word rewards**: Find a bonus word and receive $1.50 of $WORD
- **Burn word deflation**: Burn words permanently destroy 5M $WORD from the supply
- **Top 10 $WORD rewards**: The top 10 guessers in each round earn $WORD payouts on top of their share of the prize pool
- **Staking**: Lock your $WORD in the WordManager contract to earn streaming staking rewards

## How does the share bonus work?

Share your guess on Farcaster or Base **once per day** to earn **+1 free guess**. The bonus is applied automatically after you cast.

## How are paid guesses different?

Paid guesses:
- Cost ETH
- Increase the global prize pool
- Can be used anytime within the daily window (until the 11:00 UTC reset), even if a new round starts

## How much do guess packs cost?

Each pack contains **3 guesses**, available in 1-pack and 3-pack sizes. Pricing has two components:

**Stage-based pricing** (based on total guesses in round):
- 0–849 guesses (early): 0.00040 ETH base
- 850–1249 guesses (mid): 0.00060 ETH base
- 1250+ guesses (late): 0.00080 ETH base

**Volume-based multipliers** (based on daily purchases):
- Packs 1–3: 1× base price
- Packs 4–6: 1.5× base price
- Packs 7+: 2× base price

Pack purchases are **unlimited** — there's no daily cap. Volume multipliers reset at 11:00 UTC along with paid guess expiration.

## What happens to my unused guesses?

- Free guesses reset daily at **11:00 UTC**
- Paid guess credits expire at the end of each day (**11:00 UTC**)
- If a round ends and a new round starts on the same day, unused paid guesses carry over

---

## How is the prize pool split?

When a round is won, the prize pool is distributed atomically onchain in a single transaction:

- **80%** → Jackpot winner
- **10%** → Top 10 Early Guessers
- **5%** → Referrer (if one exists)
- **5%** → Next round seed

If the winner **does not** have a referrer:
- **2.5%** of the referrer share is added to the Top 10 pool
- **2.5%** is added to the next round seed
- Next round seed is capped at 0.02 ETH on ETH rounds (1–33). $WORD rounds cap the carry at a multiple of the round's own oracle-priced seed
- Any overflow above the cap goes to the treasury

Self-referrals are blocked. Null or zero referrers are treated as "no referrer."

## How do Top 10 rewards work?

Top 10 rewards are based on **early participation** in each round.

- Only the first **850 guesses** in a round are eligible for Top 10 ranking
- After guess #850, Top 10 locks
- Guesses after the lock can still win the jackpot, but do not affect Top 10 ranking

This incentivizes early guess purchasing during the high-uncertainty phase of the round and helps drive prize pool growth.

**Even if you don't win the jackpot, heavy participation can still pay.**

## How are Top 10 rewards split?

The Top 10 pool is split using fixed percentages:

- Rank #1: 19%
- Rank #2: 16%
- Rank #3: 14%
- Rank #4: 11%
- Rank #5: 10%
- Ranks #6–10: 6% each

This distribution is fixed and always applies when a round is resolved, scaling proportionally with the total Top 10 pool.

## How do referrals work?

Share your unique referral link with friends or on the timeline. If anyone who joins using your link **ever wins a jackpot**, you'll automatically receive **5% of that round's prize pool**.

You can track your referrals and earnings in the Refer sheet.

---

## What is the WordManager contract?

Let's Have A Word uses **two smart contracts on Base** to handle different parts of the game's onchain mechanics:

- **JackpotManager** (`0xfcb0D07a5BB5f004A1580D5Ae903E33c4A79EdB5`) — Managed **ETH** prize pools for rounds 1–33, and holds the secret-word commitments for those rounds, which is why it stays readable for verification. From round 34, prizes are held by **WordJackpot** and packs are bought through **WordPackSales**. When a round is won, this contract distributes the jackpot, Top 10 rewards, referrer share, and next round seed in a single atomic transaction.

- **WordManager** — Manages $WORD token mechanics including bonus word rewards, burn word destruction, keccak256 word commitments, and Synthetix-style streaming staking rewards. All 15 bonus and burn words are committed to this contract before a round starts. When a player finds one, the contract verifies the guess against the committed hash before releasing or burning tokens.

Together, these contracts ensure that both ETH prizes and $WORD token mechanics are handled transparently onchain.

---

## Why can't I play? / What are the eligibility requirements?

Let's Have A Word has multiple layers of bot prevention. To play, your account needs to clear all of them. They exist because — like any game with real payouts — coordinated bot farms try to flood guesses to win the jackpot by chance. Each layer below targets a different sybil signal, so a real player passes all of them while an attacker has to defeat each one.

**1. Neynar user quality score ≥ 0.55**

A score from Farcaster's reputation system reflecting account authenticity (onchain activity, social connections, account history). Below 0.55, you can't submit guesses or buy packs.
Learn more: https://docs.neynar.com/docs/neynar-user-quality-score#faqs

**2. Farcaster account age ≥ 14 days**

Your FID (the underlying Farcaster account ID) must have been registered at least 14 days before the round you're playing in. Source of truth is the Farcaster Hub's onchain registry — we don't trust self-reported timestamps.

**3. Connected wallet has real onchain history**

Your connected wallet needs a meaningful number of outgoing transactions on Base. A wallet that was just deployed and never used for anything else won't qualify. If you're using a brand-new wallet, transact on Base for a bit (a few token swaps, NFT mints, anything genuine) and try again. (Note: this layer applies to standard Ethereum-style wallets; Coinbase Smart Wallet users are evaluated by layer 4 below instead, since their tx counts don't reflect activity.)

**4. Coordinated mint detection**

If your connected wallet has Base activity, we also look at *when* it first appeared on Base. Coordinated bot farms tend to deploy wallets in single tight time windows (we observed 22 wallets in a 3-hour window during one attack). Real users land alone or in pairs, never in batches of 5+. If your wallet was deployed at the same moment as 4 or more other low-quality accounts that try to play, your account is flagged for review. (This used to apply only to `.base.eth` Coinbase Wallet usernames; it now considers any wallet with Base activity, because farms began playing from accounts without a basename. Wallets with no Base activity at all — e.g. pure Farcaster/Warpcast users — are unaffected.)

**5. Winner-eligibility re-check**

Even if a guess somehow gets through the gates above, when a player guesses the secret word the eligibility checks run a second time before the round resolves. If the would-be winner doesn't pass, the round does not pay out the jackpot. The bot's guess is treated identically to a wrong guess in every visible way (no observable difference for a script), and operators receive an alert to investigate.

If you can't play and you're a real human, the most common cause is a brand-new Farcaster account or a wallet you've never used outside this game. Activity on Farcaster and Base over time will fix both.

## How many possible words are there?

Let's Have A Word uses a custom list of **4,379** five-letter words.

The same list is the Dictionary in [Lexigotchi](https://lexigotchi.fun), starl3xx’s other word game, so every word you can guess here is a word there too.

This list is curated by the game's creator and is not the same as Wordle's or any other off-the-shelf word list. Unlike Wordle, which uses separate lists for answers and valid guesses, Let's Have A Word uses a single canonical list.

While there are 12,000+ five-letter entries if you include every possible dictionary term, most of those are obscure or non-standard. The game's list is intentionally curated to keep gameplay fair, challenging, and fun (have you found any easter eggs?).

## What is XP for?

XP boosts your staking rewards. Your lifetime XP determines your **staking tier**, which multiplies the $WORD you earn from staking:

- **Passive** (0 XP) — 1.00x multiplier
- **Bronze** (1,000 XP) — 1.15x multiplier
- **Silver** (5,000 XP) — 1.35x multiplier
- **Gold** (15,000 XP) — 1.60x multiplier

XP may unlock additional perks in the future.

## What is $WORD staking?

Staking lets you lock your $WORD tokens in the WordManager contract to earn streaming staking rewards. Rewards are distributed proportionally to all stakers every second during active reward periods.

Staked tokens count toward your **effective balance** for holder tier calculations, so staking can help you reach a higher bonus tier without buying more tokens.

Manage staking from the $WORD sheet (tap $WORD in the nav).

## Do top 10 players earn $WORD too?

**Yes!** On top of their share of the prize pool, the Top 10 Early Guessers receive $WORD token rewards. First place is worth $3.00 of $WORD, USD-denominated and priced at payout.

The $WORD Top 10 distribution follows the same ranking percentages as ETH (19% for #1, 16% for #2, etc.), with the total pool amount scaling with market cap.

## How does the $WORD fee distribution work?

The $WORD ecosystem has a built-in fee structure:

- **50%** → Game Treasury (operations, development)
- **25%** → Buyback & Stake (market support)
- **15%** → Player Rewards (bonus/burn/top 10)
- **10%** → Top 10 Referral rewards

View the full tokenomics breakdown in the $WORD sheet.

## How do I buy $WORD?

Tap the **Buy $WORD** button in the $WORD sheet. If you're playing in a Farcaster client, this opens the native token swap interface. Otherwise, it opens GeckoTerminal where you can swap on Base.

$WORD is an ERC-20 token on Base (address: 0x304e649e69979298BD1AEE63e175ADf07885fb4b).

## Can I play outside of Farcaster?

**Yes.** There are two doors and they are equal: **Play on Farcaster**, or **Sign in with Base** with any Base Account.

Signing in proves the wallet is yours. It is a signature, not a transaction, so it costs no gas and moves no money.

The Base app stopped being a Farcaster mini app host in April 2026, so the two are separate identities now. They do not share a wallet: your Base Account is a different address from the one Farcaster has verified for you. If you have played on Farcaster before, link the two rather than starting over.

## I’ve played on Farcaster. How do I keep my account in the Base app?

Link them, and do it **before you play**. Without linking, the Base app sees a brand new player, because your Base Account is a different wallet from the one Farcaster knows about.

**In Farcaster:** open Stats and tap *Get a link code*. Tap the code to copy it. It lasts 10 minutes.

**In the Base app:** sign in, then paste the code when you are asked, or find the same panel in Stats.

Your Wordmarks, XP, streak, referrals and reward-gate grandfathering all come with you.

One thing does not: **guesses already made on the unlinked account stay there.** Linking attaches the wallet to your real account going forward; it does not move play history backwards. That is why linking first is worth the minute it takes.

Two other things linking deliberately leaves alone. Your payout address is unchanged, because a link flow has no business quietly redirecting where winnings go. And a wallet can vouch for exactly one player, so it cannot be attached to several accounts.

## Why does my name show as a number?

If you signed in with a wallet and have no Farcaster account, there is no username to show, so the game falls back to your account number.

To fix it, set a **Basename** on your Base Account and it is picked up automatically. If you do have a Farcaster account, link it and your Farcaster name and avatar come across.

The small badge on an avatar shows which door a player came through, Farcaster or Base. It is not a ranking.

## Do I need ETH to play in the Base app?

Not to play. The reward gate asks for about **$3 of $WORD**, held or staked, and guessing itself costs nothing.

You need a little ETH only if you buy a guess pack or a Superguess, which are priced in ETH in both eras.
