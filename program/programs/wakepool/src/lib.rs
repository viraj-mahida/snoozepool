#![allow(unexpected_cfgs)]
#![allow(rust_analyzer::inactive_code)]

use anchor_lang::prelude::*;

mod constants;
mod errors;
mod events;
pub mod instructions;
mod rules;
pub mod state;

pub use constants::*;
pub use errors::*;
pub use events::*;
pub use instructions::{
    Cancel, CheckIn, Claim, Commit, ConfirmAwake, Deposit, Finalize, OpenVault, SetDelegate, Withdraw,
};
pub use rules::*;
pub use state::*;

pub(crate) use instructions::{
    claim::__client_accounts_claim, delegate::__client_accounts_set_delegate, round::__client_accounts_cancel,
    round::__client_accounts_commit, vault::__client_accounts_deposit, vault::__client_accounts_open_vault,
    vault::__client_accounts_withdraw, wake::__client_accounts_check_in, wake::__client_accounts_confirm_awake,
    wake::__client_accounts_finalize,
};

declare_id!("6NAXP2vU9yLjdKUXmJrozir7hWqw2xerBRcUSVFrZWgg");

#[program]
pub mod wakepool {
    use super::*;

    pub fn open_vault(ctx: Context<OpenVault>) -> Result<()> {
        crate::instructions::vault::open_vault(ctx)
    }

    /// Owner-signed consent for the operator to lock stake for scheduled
    /// alarms (and cancel them). Calling with `false` revokes it.
    pub fn set_delegate(ctx: Context<SetDelegate>, enabled: bool) -> Result<()> {
        crate::instructions::delegate::set_delegate(ctx, enabled)
    }

    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        crate::instructions::vault::deposit(ctx, amount)
    }

    pub fn withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
        crate::instructions::vault::withdraw(ctx, amount)
    }

    pub fn commit(ctx: Context<Commit>, alarm_ts: i64, round_id: u64) -> Result<()> {
        crate::instructions::round::commit(ctx, alarm_ts, round_id)
    }

    pub fn cancel(ctx: Context<Cancel>, round_id: u64) -> Result<()> {
        crate::instructions::round::cancel(ctx, round_id)
    }

    /// Stage 1: the owner proves they are up inside the 10-minute window.
    /// The stake stays locked until `confirm_awake`, which may run in the
    /// same transaction (the follow-up window opens at check-in).
    pub fn check_in(ctx: Context<CheckIn>, round_id: u64, evidence: [u8; 32]) -> Result<()> {
        crate::instructions::wake::check_in(ctx, round_id, evidence)
    }

    /// Stage 2: counts the position awake and unlocks the stake. The app
    /// sends it right after `check_in`, in one transaction.
    pub fn confirm_awake(ctx: Context<ConfirmAwake>, round_id: u64, evidence: [u8; 32]) -> Result<()> {
        crate::instructions::wake::confirm_awake(ctx, round_id, evidence)
    }

    /// Permissionless: mark a position missed once its last open window has
    /// closed (no check-in, or check-in without follow-up confirmation).
    pub fn finalize(ctx: Context<Finalize>, round_id: u64) -> Result<()> {
        crate::instructions::wake::finalize(ctx, round_id)
    }

    pub fn claim(ctx: Context<Claim>, round_id: u64) -> Result<()> {
        crate::instructions::claim::claim(ctx, round_id)
    }
}
