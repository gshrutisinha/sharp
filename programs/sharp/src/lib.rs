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
