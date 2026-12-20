# SHARP architecture

How the program, the router/keeper and the app fit together, with the exact rules each part enforces.

- [Accounts](#accounts)
- [Instructions](#instructions)
- [Matching](#matching)
- [Privacy model](#privacy-model)
- [Settlement](#settlement)
- [Routing and prices](#routing-and-prices)
- [Keeper](#keeper)
- [Running on Cloudflare](#running-on-cloudflare)
- [Router API](#router-api)
- [App](#app)
- [Tests](#tests)

## Accounts

All money amounts are in micro-dollars (`ONE = 1_000_000` = $1). Prices are per share in micro-dollars, between 0 and $1.

| Account | Seeds | Lives | Size | Readable by |
|---|---|---|---|---|
| Hub | `["hub"]` | Base layer, delegated to the TEE validator | small | anyone: counters for books, wallets, bets, matches |
| Book | `["book", market_id]` | Ephemeral account in the TEE rollup | 5,032 bytes | the keeper only |
| Wallet | `["wallet", owner]` | Ephemeral account in the TEE rollup | 2,632 bytes | its owner only |

**Book** (`state.rs`): market id, bound result account, close time, volume, escrow, status (open/settled), outcome, a `mirrored` flag, up to 40 resting orders and 48 positions.

- Order: owner, id, price, shares, filled, side (56 bytes)
- Position: owner, YES shares, NO shares, paid flag (56 bytes)

**Wallet**: owner, balance, locked (money behind resting orders), deposited, refills, and up to 32 bet records.

- Bet: book, order id, price, shares, filled, cost, payout, time, side, status (80 bytes)
- Status is one of: open, filled, won, lost, cancelled, refunded

Every read checks the account's owner program and an 8-byte magic (`SHRPBOOK`, `SHRPWLLT`) before trusting its bytes.

## Instructions

| Instruction | Who | What it does |
|---|---|---|
| `init_hub(prefund)` | admin, base layer | Creates the hub and funds it to sponsor ephemeral accounts |
| `delegate_hub` | admin, base layer | Delegates the hub to the TEE validator |
| `open_book(market, close_ts)` | admin, rollup | Creates a private ephemeral book; the keeper is its only reader |
| `open_wallet` | anyone, rollup | Creates the caller's private wallet; devnet starts it with $1,000 test dollars |
| `refill` | owner, devnet only | Adds $1,000 when balance + locked is under $5, at most 50 times |
| `place(side, price, shares, rest)` | owner | Matches against the best opposite orders; rests the remainder if `rest`, otherwise refunds it |
| `cancel(order_id)` | owner | Cancels the unfilled part of an order and unlocks its money |
| `sync` | anyone | Copies fills of a wallet's resting orders into its bet records |
| `bind_result(result_key)` | admin | Stores which Polymarket result account decides this book |
| `settle` | anyone | Reads the bound result account and settles the book (checks below) |
| `settle_mirror(outcome)` | admin, devnet only | Devnet stand-in for `settle`, since devnet can't read mainnet accounts (see Settlement) |
| `payout` | anyone | Pays a wallet's winning shares, refunds unfilled orders, marks bets won, lost or refunded; it can't pay twice |
| `credit(amount)` | admin, devnet only | Tops up the keeper's own wallet (the devnet house maker) |

Errors are named (`InsufficientBalance`, `MarketClosed`, `NothingFilled`, ...). The TEE hides transaction logs from outsiders, so `shared/chain.ts` decodes the custom error code with the IDL and shows the message in the app.

## Matching

`engine.rs` is plain Rust with unit tests, separate from the Anchor glue.

- A YES share and a NO share in the same market together pay exactly $1, whatever happens.
- A new YES order at price `p` matches resting NO orders at `q` when `p + q ≥ $1`, best price first (highest `q`, then oldest). A trader's own orders are skipped.
- The resting order gets its own price. The newcomer pays `$1 − q` per share and gets back the difference from what it locked at `p`.
- Each matched share moves exactly $1 into the book's escrow: `q` from the resting side and `$1 − q` from the newcomer.
- `payout` pays $1 per winning share from escrow. After every book is paid out, escrow is zero, and the tests check that money is conserved.

## Privacy model

- Books and wallets are created inside the rollup as **ephemeral accounts** (`EphemeralAccount::new(sponsor, target, vault).create(len)`). They never exist on Solana's base layer.
- Each one gets an **ephemeral permission** (`CreateEphemeralPermissionCpi`) with `is_private: true` and one member:
  - for a wallet, its owner
  - for a book, the keeper

  The member's flags allow it to read the account, its transaction logs, balances and messages.
- Reads go through the TEE RPC with an auth token tied to a key. A different key gets nothing back. The app's Wallet page runs this check live: "Read my wallet as a stranger" makes a fresh key, authenticates and asks for your wallet.
- Your Solana address on a public explorer shows no bets: they never touch the base layer.
- The keeper can read order books, because matching and settlement need them. It can't read wallets.
- Signing in with a wallet: the app asks the wallet to sign one fixed message, `SHARP private account`, which can't move funds. The SHARP key is `SHA-256(signature)`. Ed25519 signatures are deterministic, so the same wallet always gets the same SHARP account, on any device. Bets are then signed by the SHARP key, so no popups. The practice wallet skips this and makes a key in the browser.

## Settlement

Polymarket results reach Solana through Jupiter. For each resolved market, Jupiter writes a 95-byte account:
- owner: `3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp`
- address: PDA `["market_result", <32-char id>]`
- discriminator: `e474c0ea7d36458e`
- the outcome at byte 44: `1` = YES, `0` = NO

When a book's close time passes, the keeper:
1. asks Jupiter's API whether the market is closed and which result account it has
2. fetches that account from mainnet and checks:
   - its owner is Jupiter's result program
   - its address re-derives from the id stored inside it
   - its outcome byte agrees with the API
3. calls `bind_result` with that address and settles the book
4. calls `payout` for every wallet in the book

On mainnet, `settle` does the checks on-chain: the owner, the address against the bound key, the discriminator and the outcome byte. Devnet can't read mainnet accounts, so there the keeper runs the same checks off-chain and records the outcome with `settle_mirror`. The result account's address stays on the book, so anyone can verify it.

This path has been run against real, already-resolved Polymarket markets (`scripts/settle-test.ts`), and the keeper has settled several finished NFL and NHL games this way.

## Routing and prices

| Venue | Source | Price used | Fee included |
|---|---|---|---|
| SHARP | the private book | best opposite resting order, `$1 − q` | none |
| Polymarket | Jupiter Predict order book (`/orderbook/{market}`) | walks the book for your stake | Jupiter's 2% builder fee |
| Kalshi | Kalshi public events feed | top of book | `ceil(0.07 × n × p × (1 − p))` per order, rounded up to the cent |

- Markets are matched across venues in `server/src/catalog.ts`:
  - games by team pair and date
  - 2028 nominees by name
  - the Fed decision by bracket
- Quotes are sorted by how many shares your stake buys.
- When an outside venue wins on devnet, the **venue desk** takes over:
  1. your order rests in SHARP's book at that venue's all-in price
  2. the router re-checks the price against a fresh venue quote
  3. the desk takes the other side
  
  The bet records which venue market it stands in for. On mainnet this step becomes a Jupiter Predict order or a DFlow order.

## Keeper

`server/src/keeper.ts`, one pass at a time:

| Every pass | Every 3 | Every 6 | Every 12 |
|---|---|---|---|
| Read all books; spot new fills; `sync` the resting owners' wallets | Requote the devnet house maker | Settle closed books and pay out | Open books for new markets |

The devnet house maker is the keeper's own wallet. It quotes YES at the Polymarket mid minus $0.003 and NO at `1 − mid − $0.003`, about $150 per side, so any bet in the demo can match instantly.

## Running on Cloudflare

`worker/src/index.ts` runs the same router and keeper code inside one **Durable Object**:

- An **alarm every 2 s** does one small job, alternating between:
  - one keeper pass
  - one venue request of the price refresh (refreshed about every 45 s; the refresh is a queue of single requests, so no run is large)
- Spare slots **backfill 7 days of history** for each market: Polymarket's hourly prices and Kalshi's hourly candles. Open markets come first.
- **State is kept in Durable Object storage:**
  - the latest prices
  - chart history, split across 8 keys, 1,500 points per market
  - venue-desk records
  - which markets are already backfilled
- **The keeper's key is a Worker secret** (`ADMIN_KEY`). Keeper transactions are sent without waiting for confirmation; the next pass re-reads the books.
- **A cron trigger every 5 minutes** restarts the alarm loop if it ever stops.

## Router API

| Endpoint | Returns |
|---|---|
| `GET /api/markets` | every listed market with each side's prices per venue (fees in), the best venue, book status and a 48-point sparkline |
| `GET /api/quote?market&side&stake&user` | every route for that stake, best first: shares, average price, fees, all-in price per share |
| `POST /api/route` | venue desk: fills a resting order at Polymarket's or Kalshi's live price (devnet) |
| `GET /api/routed?user` | a user's venue-desk fills, for the My bets page |
| `GET /api/history?market` | chart points: time, then YES and NO all-in prices for SHARP, Polymarket and Kalshi |
| `GET /api/activity` | recent private matches: market, side, price, size. Never who. |
| `GET /api/stats`, `GET /api/health` | counts and freshness |

## App

`web/src/app`:

- **Connect:** wallet signature or practice wallet; the private wallet opens in about 0.5 s.
- **Markets:**
  - live stats: open markets, sides cheapest on SHARP, average saving, shares matched
  - categories and search
  - a sparkline per market, the best buy price per side, and the saving
- **Market page:**
  - a 7-day price chart per venue
  - the current price table and how the market settles
  - the ticket, with share bars per route, a payout summary, buy, or wait for a SHARP match
- **My bets:** in play, potential payout, paid out, net result, and live and finished bets with cancel.
- **Wallet:** the balance split (available, in orders, in bets), account details and the stranger check.

## Tests

- `cargo test -p sharp --lib`: engine unit tests for money conservation, partial fills and cancels, no cross and refunds at settlement, best price first and no self-match, and the account layout sizes.
- `npx tsx scripts/e2e.ts`: 22 checks on devnet's private rollup:
  - wallets open with $1,000
  - strangers can't read wallets or books
  - a resting order, and a match against it
  - escrow, sync and cancel
  - the overspend error decoded
  - the PDA derivation of a real result account, and a wrong result account rejected
  - settlement and payout, won and lost marked
  - money conserved, and a second payout pays nothing
- `npx tsx scripts/settle-test.ts`: the keeper's real settlement path against a resolved Polymarket market.
