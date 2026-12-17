//! The order book. Pure functions over `Book` and `Wallet`, so they can be tested off chain.
//!
//! A YES share and a NO share together are always worth exactly $1, so a YES bid at `p`
//! matches a resting NO bid at `q` whenever `p + q >= $1`. The resting order keeps its own
//! price; the newcomer pays `$1 - q` and gets the difference back. Every matched share
//! therefore leaves exactly $1 in escrow, which is what the winner is paid.
use anchor_lang::prelude::*;

use crate::error::SharpError;
use crate::state::*;

pub struct Placed {
    pub order_id: u32,
    pub filled: u32,
    pub cost: u64,
    pub resting: u32,
}

fn pos_index(book: &mut Book, owner: &[u8; 32]) -> Result<usize> {
    if let Some(i) = book.pos.iter().position(|p| p.owner == *owner) {
        return Ok(i);
    }
    let i = book.pos.iter().position(|p| p.owner == [0u8; 32]).ok_or(SharpError::BookFull)?;
    book.pos[i] = Position { owner: *owner, ..Default::default() };
    Ok(i)
}

fn add_shares(book: &mut Book, owner: &[u8; 32], side: u8, n: u64) -> Result<()> {
    let i = pos_index(book, owner)?;
    let p = &mut book.pos[i];
    if side == YES {
        p.yes += n;
    } else {
        p.no += n;
    }
    Ok(())
}

/// A slot for the bet's record. None when all 32 hold live bets: the bet still counts (the
/// book holds positions and pays from them), it just is not listed in the wallet.
fn free_bet_slot(w: &Wallet) -> Option<usize> {
    if let Some(i) = w.bets.iter().position(|b| b.status == BET_EMPTY) {
        return Some(i);
    }
    // reuse the oldest finished bet
    w.bets
        .iter()
        .enumerate()
        .filter(|(_, b)| matches!(b.status, BET_WON | BET_LOST | BET_CANCELLED | BET_REFUNDED))
        .min_by_key(|(_, b)| b.ts)
        .map(|(i, _)| i)
}

/// Buy `shares` of `side` at no more than `price` each. Fills against the best resting
/// opposite orders first; what is left rests in the book if `rest`, else is refunded.
#[allow(clippy::too_many_arguments)]
pub fn place(book: &mut Book, book_key: &[u8; 32], w: &mut Wallet, side: u8, price: u32, shares: u32, rest: bool, now: i64) -> Result<Placed> {
    require!(book.status == OPEN, SharpError::MarketClosed);
    require!(book.close_ts == 0 || now < book.close_ts, SharpError::MarketClosed);
    require!(side == YES || side == NO, SharpError::BadSide);
    require!(price > 0 && (price as u64) < ONE, SharpError::BadPrice);
    require!(shares > 0 && shares <= 1_000_000, SharpError::BadSize);
    let max_cost = price as u64 * shares as u64;
    require!(w.balance >= max_cost, SharpError::InsufficientBalance);
    let slot = free_bet_slot(w);

    w.balance -= max_cost;
    book.escrow += max_cost;
    let taker = w.owner;
    let mut left = shares;
    let mut cost: u64 = 0;

    while left > 0 {
        // best opposite order: highest price, then oldest
        let mut best: Option<usize> = None;
        for (i, o) in book.orders.iter().enumerate() {
            if o.active == 0 || o.side == side || o.owner == taker || (o.price as u64 + price as u64) < ONE {
                continue;
            }
            match best {
                Some(b) if (book.orders[b].price, u32::MAX - book.orders[b].id) >= (o.price, u32::MAX - o.id) => {}
                _ => best = Some(i),
            }
        }
        let Some(bi) = best else { break };
        let maker = book.orders[bi];
        let f = left.min(maker.shares - maker.filled);
        let pay = ONE - maker.price as u64; // what the taker pays per share
        let refund = (price as u64 - pay) * f as u64;
        w.balance += refund;
        book.escrow -= refund;
        cost += pay * f as u64;
        left -= f;
        let o = &mut book.orders[bi];
        o.filled += f;
        if o.filled == o.shares {
            o.active = 0;
        }
        add_shares(book, &taker, side, f as u64)?;
        add_shares(book, &maker.owner, maker.side, f as u64)?;
        book.volume += f as u64;
    }

    let filled = shares - left;
    require!(filled > 0 || rest, SharpError::NothingFilled);
    let mut order_id = 0;
    let mut resting = 0;
    if left > 0 {
        let free = if rest { book.orders.iter().position(|o| o.active == 0) } else { None };
        match free {
            Some(i) => {
                book.next_id += 1;
                order_id = book.next_id;
                book.orders[i] = Order { owner: taker, id: order_id, price, shares: left, filled: 0, side, active: 1, _pad: [0; 6] };
                w.locked += price as u64 * left as u64;
                resting = left;
            }
            None => {
                require!(!rest || filled > 0, SharpError::BookFull);
                let back = price as u64 * left as u64;
                w.balance += back;
                book.escrow -= back;
            }
        }
    }

    let Some(slot) = slot else {
        return Ok(Placed { order_id, filled, cost, resting });
    };
    w.bets[slot] = Bet {
        book: *book_key,
        order_id,
        price,
        shares: filled + resting,
        filled,
        cost,
        payout: 0,
        ts: now,
        side,
        status: if resting > 0 { BET_OPEN } else { BET_FILLED },
        _pad: [0; 6],
    };
    Ok(Placed { order_id, filled, cost, resting })
}
