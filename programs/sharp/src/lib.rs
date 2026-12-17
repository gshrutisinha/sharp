//! SHARP — every bet at the best price, nobody sees it.
//!
//! A prediction-market order book that runs inside a MagicBlock Private Ephemeral Rollup
//! (Intel TDX TEE). People who want opposite sides of the same question are matched here
//! with no exchange fee; the router sends everything else to Polymarket (via Jupiter) or
//! Kalshi. Matched bets are paid from Polymarket's own result, which Jupiter writes onto
//! Solana.
//!
//! * Hub    — delegated PDA; pays rent for the ephemeral accounts below.
//! * Book   — one per market: orders + positions. Private permission: keeper only.
//! * Wallet — one per user: balance + bets. Private permission: its owner only.
#![allow(deprecated)]
#![allow(unexpected_cfgs)]

#[cfg(all(target_os = "solana", feature = "custom-panic"))]
#[no_mangle]
fn custom_panic(_: &core::panic::PanicInfo<'_>) {}

use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use ephemeral_rollups_sdk::access_control::instructions::CreateEphemeralPermissionCpi;
use ephemeral_rollups_sdk::access_control::structs::{EphemeralMembersArgs, EphemeralPermission, Member, AUTHORITY_FLAG, TX_BALANCES_FLAG, TX_LOGS_FLAG, TX_MESSAGE_FLAG};
use ephemeral_rollups_sdk::anchor::{delegate, ephemeral};
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephemeral_accounts::EphemeralAccount;

pub mod engine;
pub mod error;
pub mod state;

use error::SharpError;
use state::*;

declare_id!("2gV8RwVyX9VbsUiBEPXyFuoyAhJdWdAYDoikoNiofEKW");

/// Runs the keeper: opens books, binds result accounts. No power over balances.
pub const ADMIN: Pubkey = pubkey!("AM65reBPck1YaJPhjeEFHUhhbqn3HJzksAEfGHBcn6MR");
/// MagicBlock's TEE validator (same identity on devnet and mainnet).
pub const TEE_VALIDATOR: Pubkey = pubkey!("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
/// The program Jupiter uses to write Polymarket results onto Solana.
pub const POLY_RESULT_PROGRAM: Pubkey = pubkey!("3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp");
/// Result accounts: 8-byte discriminator, 4+32 market id, then the outcome byte (1 yes, 0 no).
pub const POLY_RESULT_DISC: [u8; 8] = [0xe4, 0x74, 0xc0, 0xea, 0x7d, 0x36, 0x45, 0x8e];
pub const POLY_RESULT_OUTCOME_AT: usize = 44;
/// Test dollars a new devnet wallet starts with.
pub const STARTING_BALANCE: u64 = 1_000 * ONE;

#[ephemeral]
#[program]
pub mod sharp {
    use super::*;

    // ── Solana, admin ─────────────────────────────────────────────

    pub fn init_hub(ctx: Context<InitHub>, prefund: u64) -> Result<()> {
        require_keys_eq!(ctx.accounts.payer.key(), ADMIN, SharpError::NotAdmin);
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer { from: ctx.accounts.payer.to_account_info(), to: ctx.accounts.hub.to_account_info() },
            ),
            prefund,
        )?;
        ctx.accounts.hub.load_init()?;
        Ok(())
    }

    /// Hand the hub to the TEE. Any other validator could rewrite balances.
    pub fn delegate_hub(ctx: Context<DelegateHub>) -> Result<()> {
        require_keys_eq!(ctx.accounts.payer.key(), ADMIN, SharpError::NotAdmin);
        let validator = ctx.accounts.validator.as_ref().map(|v| v.key());
        require!(validator == Some(TEE_VALIDATOR), SharpError::BadAccount);
        let (hub, _) = Pubkey::find_program_address(&[HUB_SEED], &crate::ID);
        require_keys_eq!(ctx.accounts.pda.key(), hub, SharpError::BadAccount);
        ctx.accounts.delegate_pda(&ctx.accounts.payer, &[HUB_SEED], DelegateConfig { validator, ..Default::default() })?;
        Ok(())
    }

    // ── Rollup, admin ─────────────────────────────────────────────

    /// Open a market's private book. Only the keeper may read it.
    pub fn open_book<'info>(ctx: Context<'info, Sealed<'info>>, market: String, close_ts: i64) -> Result<()> {
        require_keys_eq!(ctx.accounts.signer.key(), ADMIN, SharpError::NotAdmin);
        let id = market_bytes(&market)?;
        let bump = expect_pda(&ctx.accounts.target, &[BOOK_SEED, &id])?;
        let fresh = create_sealed(&ctx, &[BOOK_SEED, &id, &[bump]], BOOK_LEN as u32, ADMIN)?;
        let target = ctx.accounts.target.to_account_info();
        let mut data = target.try_borrow_mut_data()?;
        let b: &mut Book = bytemuck::from_bytes_mut(&mut data[..BOOK_LEN]);
        if fresh {
            b.magic = BOOK_MAGIC;
            b.market = id;
            ctx.accounts.hub.load_mut()?.books += 1;
        }
        b.close_ts = close_ts;
        Ok(())
    }

    /// Record which Polymarket result account (published by Jupiter) settles this book.
    pub fn bind_result(ctx: Context<Keeper>, result_key: Pubkey) -> Result<()> {
        require_keys_eq!(ctx.accounts.admin.key(), ADMIN, SharpError::NotAdmin);
        let ai = ctx.accounts.book.to_account_info();
        let mut data = ai.try_borrow_mut_data()?;
        let b = book_mut(&ai, &mut data)?;
        require!(b.status == OPEN, SharpError::AlreadySettled);
        b.result_key = result_key.to_bytes();
        Ok(())
    }

    /// Devnet only: copy a mainnet Polymarket result. The bound result key stays on the book
    /// so anyone can check the outcome against mainnet. Mainnet builds settle with `settle`.
    pub fn settle_mirror(ctx: Context<Keeper>, outcome: u8) -> Result<()> {
        require!(!cfg!(feature = "mainnet"), SharpError::BadResult);
        require_keys_eq!(ctx.accounts.admin.key(), ADMIN, SharpError::NotAdmin);
        require!(outcome == YES || outcome == NO, SharpError::BadSide);
        let ai = ctx.accounts.book.to_account_info();
        let mut data = ai.try_borrow_mut_data()?;
        let b = book_mut(&ai, &mut data)?;
        require!(b.status == OPEN, SharpError::AlreadySettled);
        require!(b.result_key != [0u8; 32], SharpError::BadResult);
        b.status = SETTLED;
        b.outcome = outcome;
        b.mirrored = 1;
        Ok(())
    }

    /// Devnet only: give the keeper's market-maker wallet test money to quote with.
    pub fn credit(ctx: Context<Credit>, amount: u64) -> Result<()> {
        require!(!cfg!(feature = "mainnet"), SharpError::NoRefill);
        require_keys_eq!(ctx.accounts.admin.key(), ADMIN, SharpError::NotAdmin);
        let ai = ctx.accounts.wallet.to_account_info();
        let mut data = ai.try_borrow_mut_data()?;
        let w = wallet_mut(&ai, &mut data)?;
        require_keys_eq!(Pubkey::new_from_array(w.owner), ADMIN, SharpError::BadAccount);
        w.balance += amount;
        w.deposited += amount;
        Ok(())
    }

    // ── Rollup, anyone ────────────────────────────────────────────

    /// Settle from Polymarket's result account on Solana. Permissionless.
    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let r = &ctx.accounts.result;
        require_keys_eq!(*r.owner, POLY_RESULT_PROGRAM, SharpError::BadResult);
        let ai = ctx.accounts.book.to_account_info();
        let mut data = ai.try_borrow_mut_data()?;
        let b = book_mut(&ai, &mut data)?;
        require!(b.status == OPEN, SharpError::AlreadySettled);
        require!(b.result_key == r.key().to_bytes(), SharpError::BadResult);
        let rd = r.try_borrow_data()?;
        require!(rd.len() > POLY_RESULT_OUTCOME_AT && rd[..8] == POLY_RESULT_DISC, SharpError::NotResolved);
        b.outcome = match rd[POLY_RESULT_OUTCOME_AT] {
            1 => YES,
            0 => NO,
            _ => return err!(SharpError::NotResolved),
        };
        b.status = SETTLED;
        Ok(())
    }

    /// Create the caller's private wallet. Devnet: starts with $1,000 of test money.
    pub fn open_wallet<'info>(ctx: Context<'info, Sealed<'info>>) -> Result<()> {
        let owner = ctx.accounts.signer.key();
        let bump = expect_pda(&ctx.accounts.target, &[WALLET_SEED, owner.as_ref()])?;
        let fresh = create_sealed(&ctx, &[WALLET_SEED, owner.as_ref(), &[bump]], WALLET_LEN as u32, owner)?;
        if fresh {
            let target = ctx.accounts.target.to_account_info();
            let mut data = target.try_borrow_mut_data()?;
            let w: &mut Wallet = bytemuck::from_bytes_mut(&mut data[..WALLET_LEN]);
            w.magic = WALLET_MAGIC;
            w.owner = owner.to_bytes();
            #[cfg(not(feature = "mainnet"))]
            {
                w.balance = STARTING_BALANCE;
                w.deposited = STARTING_BALANCE;
            }
            ctx.accounts.hub.load_mut()?.wallets += 1;
        }
        Ok(())
    }

    /// Devnet: top an empty wallet back up to $1,000 of test money.
    pub fn refill(ctx: Context<UserWallet>) -> Result<()> {
        require!(!cfg!(feature = "mainnet"), SharpError::NoRefill);
        let ai = ctx.accounts.wallet.to_account_info();
        let mut data = ai.try_borrow_mut_data()?;
        let w = wallet_mut(&ai, &mut data)?;
        require_keys_eq!(Pubkey::new_from_array(w.owner), ctx.accounts.owner.key(), SharpError::BadAccount);
        require!(w.balance + w.locked < 5 * ONE && w.refills < 50, SharpError::NoRefill);
        w.balance += STARTING_BALANCE;
        w.deposited += STARTING_BALANCE;
        w.refills += 1;
        Ok(())
    }

    /// Bet: buy `shares` of `side` (1 YES, 2 NO) at no more than `price` micro-dollars each.
    /// Matches the best opposite orders first; the rest rests if `rest`, else is refunded.
    pub fn place(ctx: Context<Trade>, side: u8, price: u32, shares: u32, rest: bool) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let bk = ctx.accounts.book.key().to_bytes();
        let (bai, wai) = (ctx.accounts.book.to_account_info(), ctx.accounts.wallet.to_account_info());
        let (mut bd, mut wd) = (bai.try_borrow_mut_data()?, wai.try_borrow_mut_data()?);
        let b = book_mut(&bai, &mut bd)?;
        let w = wallet_mut(&wai, &mut wd)?;
        require_keys_eq!(Pubkey::new_from_array(w.owner), ctx.accounts.owner.key(), SharpError::BadAccount);
        let r = engine::place(b, &bk, w, side, price, shares, rest, now)?;
        let mut hub = ctx.accounts.hub.load_mut()?;
        hub.bets += 1;
        hub.matched += r.filled as u64;
        Ok(())
    }

    pub fn cancel(ctx: Context<Trade>, order_id: u32) -> Result<()> {
        let bk = ctx.accounts.book.key().to_bytes();
        let (bai, wai) = (ctx.accounts.book.to_account_info(), ctx.accounts.wallet.to_account_info());
        let (mut bd, mut wd) = (bai.try_borrow_mut_data()?, wai.try_borrow_mut_data()?);
        let b = book_mut(&bai, &mut bd)?;
        let w = wallet_mut(&wai, &mut wd)?;
        require_keys_eq!(Pubkey::new_from_array(w.owner), ctx.accounts.owner.key(), SharpError::BadAccount);
        engine::cancel(b, &bk, w, order_id)?;
        Ok(())
    }

    /// Bring a wallet's resting bets up to date with fills. Anyone may call it.
    pub fn sync(ctx: Context<Crank>) -> Result<()> {
        let bk = ctx.accounts.book.key().to_bytes();
        let (bai, wai) = (ctx.accounts.book.to_account_info(), ctx.accounts.wallet.to_account_info());
        let (mut bd, mut wd) = (bai.try_borrow_mut_data()?, wai.try_borrow_mut_data()?);
        let b = book_mut(&bai, &mut bd)?;
        let w = wallet_mut(&wai, &mut wd)?;
        engine::sync(b, &bk, w);
        Ok(())
    }

    /// Pay a wallet out of a settled book. Anyone may call it; paying twice pays nothing.
    pub fn payout(ctx: Context<Crank>) -> Result<()> {
        let bk = ctx.accounts.book.key().to_bytes();
        let (bai, wai) = (ctx.accounts.book.to_account_info(), ctx.accounts.wallet.to_account_info());
        let (mut bd, mut wd) = (bai.try_borrow_mut_data()?, wai.try_borrow_mut_data()?);
        let b = book_mut(&bai, &mut bd)?;
        let w = wallet_mut(&wai, &mut wd)?;
        engine::payout(b, &bk, w)?;
        Ok(())
    }
}

// ── helpers ───────────────────────────────────────────────────────

pub fn expect_pda(target: &AccountInfo, seeds: &[&[u8]]) -> Result<u8> {
    let (key, bump) = Pubkey::find_program_address(seeds, &crate::ID);
    require_keys_eq!(*target.key, key, SharpError::BadAccount);
    Ok(bump)
}

/// Create a private ephemeral account (paid by the hub) whose only reader is `reader`.
/// Returns true if it was created now.
fn create_sealed<'info>(ctx: &Context<'info, Sealed<'info>>, own_seeds: &[&[u8]], len: u32, reader: Pubkey) -> Result<bool> {
    let a = &ctx.accounts;
    let hub_seeds: &[&[u8]] = &[HUB_SEED, &[ctx.bumps.hub]];
    let hub_ai = a.hub.to_account_info();
    let target = a.target.to_account_info();
    let vault = a.ephemeral_vault.to_account_info();
    let fresh = target.data_is_empty();
    if fresh {
        EphemeralAccount::new(&hub_ai, &target, &vault).with_signer_seeds(&[hub_seeds, own_seeds]).create(len)?;
    }
    let perm = a.target_permission.to_account_info();
    let (pk, _) = EphemeralPermission::find_pda(target.key);
    require_keys_eq!(*perm.key, pk, SharpError::BadAccount);
    if perm.data_is_empty() {
        CreateEphemeralPermissionCpi {
            payer: hub_ai,
            permissioned_account: target,
            permission: perm,
            vault,
            magic_program: a.magic_program.to_account_info(),
            permission_program: a.permission_program.to_account_info(),
            args: EphemeralMembersArgs {
                is_private: true,
                members: vec![Member { flags: AUTHORITY_FLAG | TX_LOGS_FLAG | TX_BALANCES_FLAG | TX_MESSAGE_FLAG, pubkey: reader }],
            },
        }
        .invoke_signed(&[hub_seeds, own_seeds])?;
    }
    Ok(fresh)
}

// ── accounts ──────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct InitHub<'info> {
    #[account(init, payer = payer, space = 8 + core::mem::size_of::<Hub>(), seeds = [HUB_SEED], bump)]
    pub hub: AccountLoader<'info, Hub>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateHub<'info> {
    /// CHECK: the hub PDA, checked in the handler
    #[account(mut, del)]
    pub pda: UncheckedAccount<'info>,
    pub payer: Signer<'info>,
    /// CHECK: TEE validator identity
    pub validator: Option<UncheckedAccount<'info>>,
}

/// Create a private ephemeral account (a book or a wallet) and its permission.
#[derive(Accounts)]
pub struct Sealed<'info> {
    #[account(mut, seeds = [HUB_SEED], bump)]
    pub hub: AccountLoader<'info, Hub>,
    /// CHECK: expect_pda in the handler
    #[account(mut)]
    pub target: UncheckedAccount<'info>,
    /// CHECK: checked against EphemeralPermission::find_pda
    #[account(mut)]
    pub target_permission: UncheckedAccount<'info>,
    #[account(mut)]
    pub signer: Signer<'info>,
    /// CHECK: permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: ephemeral rent vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Keeper<'info> {
    /// CHECK: book_mut checks owner + magic
    #[account(mut)]
    pub book: UncheckedAccount<'info>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct Credit<'info> {
    /// CHECK: wallet_mut checks owner + magic; the handler checks it is the admin's
    #[account(mut)]
    pub wallet: UncheckedAccount<'info>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    /// CHECK: book_mut checks owner + magic
    #[account(mut)]
    pub book: UncheckedAccount<'info>,
    /// CHECK: owner and key checked in the handler
    pub result: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct UserWallet<'info> {
    /// CHECK: wallet_mut checks owner + magic; the handler checks it is the signer's
    #[account(mut, seeds = [WALLET_SEED, owner.key().as_ref()], bump)]
    pub wallet: UncheckedAccount<'info>,
    pub owner: Signer<'info>,
}

#[derive(Accounts)]
pub struct Trade<'info> {
    #[account(mut, seeds = [HUB_SEED], bump)]
    pub hub: AccountLoader<'info, Hub>,
    /// CHECK: book_mut checks owner + magic
    #[account(mut)]
    pub book: UncheckedAccount<'info>,
    /// CHECK: wallet_mut checks owner + magic; seeds tie it to the signer
    #[account(mut, seeds = [WALLET_SEED, owner.key().as_ref()], bump)]
    pub wallet: UncheckedAccount<'info>,
    pub owner: Signer<'info>,
}

#[derive(Accounts)]
pub struct Crank<'info> {
    /// CHECK: book_mut checks owner + magic
    #[account(mut)]
    pub book: UncheckedAccount<'info>,
    /// CHECK: wallet_mut checks owner + magic
    #[account(mut)]
    pub wallet: UncheckedAccount<'info>,
    pub signer: Signer<'info>,
}
