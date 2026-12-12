use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use super::common::unlock;
use crate::{
    rules, CheckedIn, Confirmed, Missed, Position, Round, UserVault, WakeError, WakeRecord, SKR_MINT, STATUS_AWAKE,
    STATUS_CHECKED_IN, STATUS_COMMITTED, STATUS_MISSED,
};

pub fn check_in(ctx: Context<CheckIn>, round_id: u64, evidence: [u8; 32]) -> Result<()> {
    let clock = Clock::get()?;
    let now = clock.unix_timestamp;
    let position = &mut ctx.accounts.position;
    require!(position.round_id == round_id, WakeError::WrongRound);
    require!(position.status == STATUS_COMMITTED, WakeError::NotOpen);
    require!(rules::can_check_in(now, position.alarm_ts), WakeError::OutsideWindow);
    require!(ctx.accounts.round.round_id == round_id, WakeError::WrongRound);

    let recent_hash = newest_slot_hash();
    let entropy = rules::follow_up_entropy(&position.owner, round_id, clock.slot, now, &recent_hash);
    let follow_up_at = rules::follow_up_at(now, entropy);
    position.status = STATUS_CHECKED_IN;
    position.checked_in_at = now;
    position.follow_up_at = follow_up_at;
    position.evidence = evidence;
    emit!(CheckedIn { owner: position.owner, round_id, checked_in_at: now, follow_up_at });
    Ok(())
}

pub fn confirm_awake(ctx: Context<ConfirmAwake>, round_id: u64, evidence: [u8; 32]) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(ctx.accounts.position.round_id == round_id, WakeError::WrongRound);
    require!(ctx.accounts.position.status == STATUS_CHECKED_IN, WakeError::NotCheckedIn);
    require!(rules::can_confirm(now, ctx.accounts.position.follow_up_at), WakeError::OutsideFollowUp);
    require!(ctx.accounts.round.round_id == round_id, WakeError::WrongRound);

    let stake = rules::stake_amount(ctx.accounts.mint.decimals)?;
    unlock(&mut ctx.accounts.user_vault, stake)?;
    ctx.accounts.position.status = STATUS_AWAKE;
    ctx.accounts.position.confirm_evidence = evidence;
    let record = &mut ctx.accounts.record;
    init_record(record, ctx.accounts.owner.key(), ctx.bumps.record);
    rules::record_awake(record, ctx.accounts.position.alarm_ts)?;
    let round = &mut ctx.accounts.round;
    round.awake_count = round.awake_count.checked_add(1).ok_or(WakeError::Overflow)?;
    round.finalized_count = round.finalized_count.checked_add(1).ok_or(WakeError::Overflow)?;
    emit!(Confirmed { owner: ctx.accounts.position.owner, round_id });
    Ok(())
}

pub fn finalize(ctx: Context<Finalize>, round_id: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(ctx.accounts.position.round_id == round_id, WakeError::WrongRound);
    let status = ctx.accounts.position.status;
    require!(status == STATUS_COMMITTED || status == STATUS_CHECKED_IN, WakeError::NotOpen);
    require!(
        rules::can_finalize_missed(status, now, ctx.accounts.position.alarm_ts, ctx.accounts.position.follow_up_at),
        WakeError::WindowOpen
    );
    require!(ctx.accounts.round.round_id == round_id, WakeError::WrongRound);

    let stake = rules::stake_amount(ctx.accounts.mint.decimals)?;
    sweep_miss(ctx.accounts, stake)?;
    unlock(&mut ctx.accounts.user_vault, stake)?;
    ctx.accounts.position.status = STATUS_MISSED;
    let alarm_ts = ctx.accounts.position.alarm_ts;
    let record = &mut ctx.accounts.record;
    init_record(record, ctx.accounts.wallet.key(), ctx.bumps.record);
    rules::record_missed(record, alarm_ts, status == STATUS_CHECKED_IN)?;
    let round = &mut ctx.accounts.round;
    round.missed_count = round.missed_count.checked_add(1).ok_or(WakeError::Overflow)?;
    round.finalized_count = round.finalized_count.checked_add(1).ok_or(WakeError::Overflow)?;
    emit!(Missed { owner: ctx.accounts.position.owner, round_id, dozed: status == STATUS_CHECKED_IN });
    Ok(())
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct CheckIn<'info> {
    pub owner: Signer<'info>,
    #[account(address = SKR_MINT)]
    pub mint: Account<'info, Mint>,
    #[account(
        mut,
        seeds = [b"vault", owner.key().as_ref()],
        bump = user_vault.bump,
        has_one = owner,
    )]
    pub user_vault: Account<'info, UserVault>,
    #[account(
        mut,
        seeds = [b"round", round_id.to_le_bytes().as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,
    #[account(
        mut,
        seeds = [b"pos", round_id.to_le_bytes().as_ref(), owner.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == owner.key() @ WakeError::Unauthorized,
    )]
    pub position: Account<'info, Position>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct ConfirmAwake<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(address = SKR_MINT)]
    pub mint: Account<'info, Mint>,
    #[account(
        mut,
        seeds = [b"vault", owner.key().as_ref()],
        bump = user_vault.bump,
        has_one = owner,
    )]
    pub user_vault: Account<'info, UserVault>,
    #[account(
        mut,
        seeds = [b"round", round_id.to_le_bytes().as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,
    #[account(
        mut,
        seeds = [b"pos", round_id.to_le_bytes().as_ref(), owner.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == owner.key() @ WakeError::Unauthorized,
    )]
    pub position: Account<'info, Position>,
    /// v3: the owner's public wake record (created on the first awake morning).
    #[account(
        init_if_needed,
        payer = owner,
        space = 8 + WakeRecord::INIT_SPACE,
        seeds = [b"record", owner.key().as_ref()],
        bump,
    )]
    pub record: Account<'info, WakeRecord>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct Finalize<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: bound by the vault and position PDA seeds.
    pub wallet: UncheckedAccount<'info>,
    #[account(address = SKR_MINT)]
    pub mint: Account<'info, Mint>,
    #[account(
        mut,
        seeds = [b"vault", wallet.key().as_ref()],
        bump = user_vault.bump,
        constraint = user_vault.owner == wallet.key() @ WakeError::Unauthorized,
    )]
    pub user_vault: Account<'info, UserVault>,
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = user_vault,
    )]
    pub vault_token: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"round", round_id.to_le_bytes().as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = round,
    )]
    pub pot: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"pos", round_id.to_le_bytes().as_ref(), wallet.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == wallet.key() @ WakeError::Unauthorized,
    )]
    pub position: Account<'info, Position>,
    pub token_program: Program<'info, Token>,
    /// v3: the wallet's public wake record. Required, so whoever finalizes a
    /// miss cannot leave it out to keep a streak alive.
    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + WakeRecord::INIT_SPACE,
        seeds = [b"record", wallet.key().as_ref()],
        bump,
    )]
    pub record: Account<'info, WakeRecord>,
    pub system_program: Program<'info, System>,
}

/// First write to a fresh `init_if_needed` record sets owner and bump.
fn init_record(record: &mut WakeRecord, owner: Pubkey, bump: u8) {
    if record.owner == Pubkey::default() {
        record.owner = owner;
        record.bump = bump;
    }
}

/// Newest bank hash from the SlotHashes sysvar, read with the
/// `sol_get_sysvar` syscall (40 bytes, no extra account, no client change).
/// Zero if the syscall is unavailable: check-in must never fail on it.
fn newest_slot_hash() -> [u8; 32] {
    let mut hash = [0u8; 32];
    let ok = anchor_lang::compat::solana_sysvar::get_sysvar(
        &mut hash,
        &<SlotHashes as anchor_lang::solana_program::sysvar::SysvarId>::id(),
        rules::SLOT_HASHES_NEWEST_HASH_OFFSET,
        32,
    );
    if ok.is_err() {
        hash = [0u8; 32];
    }
    hash
}

fn sweep_miss(accounts: &Finalize, amount: u64) -> Result<()> {
    let owner = accounts.wallet.key();
    let bump = [accounts.user_vault.bump];
    let seeds: &[&[u8]] = &[b"vault", owner.as_ref(), &bump];
    token::transfer_checked(
        CpiContext::new_with_signer(
            Token::id(),
            TransferChecked {
                mint: accounts.mint.to_account_info(),
                from: accounts.vault_token.to_account_info(),
                to: accounts.pot.to_account_info(),
                authority: accounts.user_vault.to_account_info(),
            },
            &[seeds],
        ),
        amount,
        accounts.mint.decimals,
    )?;
    Ok(())
}
