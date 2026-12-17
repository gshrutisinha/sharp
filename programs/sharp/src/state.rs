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
