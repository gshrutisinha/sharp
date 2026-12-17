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

/// Copy fills that happened while this wallet's orders were resting into its bets.
pub fn sync(book: &Book, book_key: &[u8; 32], w: &mut Wallet) {
    for b in w.bets.iter_mut() {
        if b.book != *book_key || b.status != BET_OPEN || b.order_id == 0 {
            continue;
        }
        let o = book.orders.iter().find(|o| o.id == b.order_id && o.owner == w.owner);
        // an order's slot is only reused once it is fully filled (cancels update the bet first)
        let (now_filled, active) = match o {
            Some(o) => ((b.shares - o.shares) + o.filled, o.active == 1),
            None => (b.shares, false),
        };
        let now_filled = now_filled.min(b.shares);
        if now_filled > b.filled {
            let d = (now_filled - b.filled) as u64;
            b.cost += d * b.price as u64;
            w.locked = w.locked.saturating_sub(d * b.price as u64);
            b.filled = now_filled;
        }
        if !active {
            b.status = BET_FILLED;
        }
    }
}

/// Take a resting order off the book and give back what was not filled.
pub fn cancel(book: &mut Book, book_key: &[u8; 32], w: &mut Wallet, order_id: u32) -> Result<u64> {
    require!(book.status == OPEN, SharpError::MarketClosed);
    sync(book, book_key, w);
    let i = book
        .orders
        .iter()
        .position(|o| o.id == order_id && o.owner == w.owner && o.active == 1)
        .ok_or(SharpError::NoSuchOrder)?;
    let o = book.orders[i];
    let back = o.price as u64 * (o.shares - o.filled) as u64;
    book.orders[i].active = 0;
    book.escrow -= back;
    w.balance += back;
    w.locked = w.locked.saturating_sub(back);
    for b in w.bets.iter_mut() {
        if b.book == *book_key && b.order_id == order_id && b.status == BET_OPEN {
            b.shares = b.filled;
            b.status = if b.filled == 0 { BET_CANCELLED } else { BET_FILLED };
        }
    }
    Ok(back)
}

/// After settlement: pay this wallet its winning shares and return anything still resting.
/// Safe to call more than once.
pub fn payout(book: &mut Book, book_key: &[u8; 32], w: &mut Wallet) -> Result<u64> {
    require!(book.status == SETTLED, SharpError::NotSettled);
    sync(book, book_key, w);
    let mut credit: u64 = 0;
    // unfilled remainders
    for o in book.orders.iter_mut() {
        if o.active == 1 && o.owner == w.owner {
            let back = o.price as u64 * (o.shares - o.filled) as u64;
            o.active = 0;
            credit += back;
            w.locked = w.locked.saturating_sub(back);
        }
    }
    // winning shares
    if let Some(p) = book.pos.iter_mut().find(|p| p.owner == w.owner) {
        if p.paid == 0 {
            p.paid = 1;
            credit += ONE * if book.outcome == YES { p.yes } else { p.no };
        }
    }
    book.escrow -= credit;
    w.balance += credit;
    for b in w.bets.iter_mut() {
        if b.book != *book_key || !matches!(b.status, BET_OPEN | BET_FILLED) {
            continue;
        }
        if b.filled == 0 {
            b.status = BET_REFUNDED;
        } else if b.side == book.outcome {
            b.status = BET_WON;
            b.payout = ONE * b.filled as u64;
        } else {
            b.status = BET_LOST;
        }
        b.shares = b.filled;
    }
    Ok(credit)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book() -> Box<Book> {
        let mut b: Box<Book> = Box::new(bytemuck::Zeroable::zeroed());
        b.magic = BOOK_MAGIC;
        b
    }
    fn wallet(id: u8, bal: u64) -> Box<Wallet> {
        let mut w: Box<Wallet> = Box::new(bytemuck::Zeroable::zeroed());
        w.magic = WALLET_MAGIC;
        w.owner = [id; 32];
        w.balance = bal;
        w
    }
    const K: [u8; 32] = [9; 32];

    #[test]
    fn match_conserves_money() {
        let mut b = book();
        let mut a = wallet(1, 1000 * ONE);
        let mut c = wallet(2, 1000 * ONE);
        // A rests YES 208 @ 4.8c
        let r = place(&mut b, &K, &mut a, YES, 48_000, 208, true, 1).unwrap();
        assert_eq!((r.filled, r.resting), (0, 208));
        // C buys NO 208 @ up to 96c: pays 95.2c
        let r2 = place(&mut b, &K, &mut c, NO, 960_000, 208, true, 2).unwrap();
        assert_eq!(r2.filled, 208);
        assert_eq!(r2.cost, 952_000 * 208);
        assert_eq!(c.balance, 1000 * ONE - 952_000 * 208);
        assert_eq!(b.escrow, 208 * ONE);
        sync(&b, &K, &mut a);
        assert_eq!(a.bets[0].filled, 208);
        assert_eq!(a.locked, 0);
        b.status = SETTLED;
        b.outcome = YES;
        let pa = payout(&mut b, &K, &mut a).unwrap();
        let pc = payout(&mut b, &K, &mut c).unwrap();
        assert_eq!((pa, pc), (208 * ONE, 0));
        assert_eq!(b.escrow, 0);
        assert_eq!(a.balance + c.balance, 2000 * ONE);
        assert_eq!(a.bets[0].status, BET_WON);
        assert_eq!(c.bets[0].status, BET_LOST);
        // idempotent
        assert_eq!(payout(&mut b, &K, &mut a).unwrap(), 0);
    }

    #[test]
    fn partial_fill_cancel_and_refund() {
        let mut b = book();
        let mut a = wallet(1, 100 * ONE);
        let mut c = wallet(2, 100 * ONE);
        place(&mut b, &K, &mut a, YES, 400_000, 100, true, 1).unwrap();
        let r = place(&mut b, &K, &mut c, NO, 650_000, 30, false, 2).unwrap();
        assert_eq!((r.filled, r.cost), (30, 600_000 * 30));
        let back = cancel(&mut b, &K, &mut a, 1).unwrap();
        assert_eq!(back, 400_000 * 70);
        assert_eq!(a.bets[0].filled, 30);
        assert_eq!(a.bets[0].status, BET_FILLED);
        assert_eq!(a.locked, 0);
        assert_eq!(b.escrow, 30 * ONE);
        b.status = SETTLED;
        b.outcome = NO;
        payout(&mut b, &K, &mut a).unwrap();
        payout(&mut b, &K, &mut c).unwrap();
        assert_eq!(b.escrow, 0);
        assert_eq!(a.balance + c.balance, 200 * ONE);
        assert_eq!(c.balance, 100 * ONE - 600_000 * 30 + 30 * ONE);
    }

    #[test]
    fn no_cross_no_fill_and_unfilled_refund_at_settle() {
        let mut b = book();
        let mut a = wallet(1, 100 * ONE);
        let mut c = wallet(2, 100 * ONE);
        place(&mut b, &K, &mut a, YES, 300_000, 10, true, 1).unwrap();
        let r = place(&mut b, &K, &mut c, NO, 600_000, 10, true, 2).unwrap(); // 0.3 + 0.6 < 1
        assert_eq!(r.filled, 0);
        b.status = SETTLED;
        b.outcome = YES;
        payout(&mut b, &K, &mut a).unwrap();
        payout(&mut b, &K, &mut c).unwrap();
        assert_eq!(a.balance, 100 * ONE);
        assert_eq!(c.balance, 100 * ONE);
        assert_eq!(a.bets[0].status, BET_REFUNDED);
        assert_eq!(b.escrow, 0);
    }

    #[test]
    fn best_price_first_and_no_self_match() {
        let mut b = book();
        let mut m1 = wallet(1, 100 * ONE);
        let mut m2 = wallet(2, 100 * ONE);
        let mut t = wallet(3, 100 * ONE);
        place(&mut b, &K, &mut m1, NO, 900_000, 5, true, 1).unwrap();
        // own order is skipped
        assert!(place(&mut b, &K, &mut m1, YES, 200_000, 1, false, 3).is_err());
        place(&mut b, &K, &mut m2, NO, 940_000, 5, true, 2).unwrap();
        let r = place(&mut b, &K, &mut t, YES, 100_000, 7, false, 4).unwrap();
        // 5 @ 6c from m2 (best), 2 @ 10c from m1
        assert_eq!(r.filled, 7);
        assert_eq!(r.cost, 60_000 * 5 + 100_000 * 2);
    }
}

#[cfg(test)]
mod layout {
    use crate::state::*;
    #[test]
    fn sizes_match_the_ts_decoder() {
        assert_eq!(BOOK_LEN, 5032);
        assert_eq!(WALLET_LEN, 2632);
        assert_eq!(core::mem::size_of::<Order>(), 56);
        assert_eq!(core::mem::size_of::<Position>(), 56);
        assert_eq!(core::mem::size_of::<Bet>(), 80);
        assert_eq!(core::mem::offset_of!(Book, orders), 104);
        assert_eq!(core::mem::offset_of!(Book, pos), 2344);
        assert_eq!(core::mem::offset_of!(Wallet, bets), 72);
    }
}
