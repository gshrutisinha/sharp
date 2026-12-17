//! Account layouts. Books and wallets are ephemeral accounts: they are created inside the
//! Private Ephemeral Rollup, owned by this program and read with bytemuck (no Anchor header).
use anchor_lang::prelude::*;
use bytemuck::{Pod, Zeroable};

use crate::error::SharpError;

/// $1.00 in micro-dollars: what one winning share pays.
pub const ONE: u64 = 1_000_000;

pub const HUB_SEED: &[u8] = b"hub";
pub const BOOK_SEED: &[u8] = b"book";
pub const WALLET_SEED: &[u8] = b"wallet";

pub const BOOK_MAGIC: u64 = 0x4b4f_4f42_5052_4853; // "SHRPBOOK"
pub const WALLET_MAGIC: u64 = 0x544c_4c57_5052_4853; // "SHRPWLLT"

pub const MAX_ORDERS: usize = 40;
pub const MAX_POS: usize = 48;
pub const MAX_BETS: usize = 32;

pub const YES: u8 = 1;
pub const NO: u8 = 2;

// book status
pub const OPEN: u8 = 0;
pub const SETTLED: u8 = 2;

// bet status
pub const BET_EMPTY: u8 = 0;
pub const BET_OPEN: u8 = 1; // resting, maybe partly filled
pub const BET_FILLED: u8 = 2; // nothing left resting
pub const BET_WON: u8 = 3;
pub const BET_LOST: u8 = 4;
pub const BET_CANCELLED: u8 = 5; // cancelled with nothing filled
pub const BET_REFUNDED: u8 = 6; // never filled, money back at settlement

/// Delegated to the TEE. Pays rent for every ephemeral book and wallet.
#[account(zero_copy)]
#[repr(C)]
pub struct Hub {
    pub books: u32,
    pub wallets: u32,
    pub bets: u64,
    pub matched: u64,
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable, Default)]
pub struct Order {
    pub owner: [u8; 32],
    pub id: u32,
    /// limit price, micro-dollars per share
    pub price: u32,
    pub shares: u32,
    pub filled: u32,
    pub side: u8,
    pub active: u8,
    pub _pad: [u8; 6],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable, Default)]
pub struct Position {
    pub owner: [u8; 32],
    pub yes: u64,
    pub no: u64,
    pub paid: u64,
}

/// One market's order book and every position in it. Private: only the keeper can read it.
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
pub struct Book {
    pub magic: u64,
    /// SHARP market id, ascii, zero padded (e.g. "nba-gsw-tor-1218")
    pub market: [u8; 32],
    /// Polymarket's result account on Solana (written by Jupiter), once known
    pub result_key: [u8; 32],
    pub close_ts: i64,
    /// matched shares, all time
    pub volume: u64,
    /// micro-dollars held for resting orders and matched shares
    pub escrow: u64,
    pub next_id: u32,
    pub status: u8,
    pub outcome: u8,
    /// 1 = outcome copied from mainnet by the keeper (devnet), 0 = read on chain
    pub mirrored: u8,
    pub _pad: u8,
    pub orders: [Order; MAX_ORDERS],
    pub pos: [Position; MAX_POS],
}
pub const BOOK_LEN: usize = core::mem::size_of::<Book>();

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable, Default)]
pub struct Bet {
    pub book: [u8; 32],
    pub order_id: u32,
    pub price: u32,
    pub shares: u32,
    pub filled: u32,
    /// paid for the filled shares
    pub cost: u64,
    pub payout: u64,
    pub ts: i64,
    pub side: u8,
    pub status: u8,
    pub _pad: [u8; 6],
}

/// A user's private balance and bets. Only the owner can read it.
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
pub struct Wallet {
    pub magic: u64,
    pub owner: [u8; 32],
    /// free to bet, micro-dollars
    pub balance: u64,
    /// held for resting orders
    pub locked: u64,
    pub deposited: u64,
    pub refills: u32,
    pub _pad: u32,
    pub bets: [Bet; MAX_BETS],
}
pub const WALLET_LEN: usize = core::mem::size_of::<Wallet>();

pub fn book_mut<'a>(ai: &'a AccountInfo, data: &'a mut [u8]) -> Result<&'a mut Book> {
    require_keys_eq!(*ai.owner, crate::ID, SharpError::BadAccount);
    require!(data.len() >= BOOK_LEN, SharpError::BadAccount);
    let b: &mut Book = bytemuck::from_bytes_mut(&mut data[..BOOK_LEN]);
    require!(b.magic == BOOK_MAGIC, SharpError::BadAccount);
    Ok(b)
}

pub fn wallet_mut<'a>(ai: &'a AccountInfo, data: &'a mut [u8]) -> Result<&'a mut Wallet> {
    require_keys_eq!(*ai.owner, crate::ID, SharpError::BadAccount);
    require!(data.len() >= WALLET_LEN, SharpError::BadAccount);
    let w: &mut Wallet = bytemuck::from_bytes_mut(&mut data[..WALLET_LEN]);
    require!(w.magic == WALLET_MAGIC, SharpError::BadAccount);
    Ok(w)
}

pub fn market_bytes(id: &str) -> Result<[u8; 32]> {
    let b = id.as_bytes();
    require!(!b.is_empty() && b.len() <= 32, SharpError::BadMarket);
    let mut out = [0u8; 32];
    out[..b.len()].copy_from_slice(b);
    Ok(out)
}
