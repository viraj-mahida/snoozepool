use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{Mint, Token, TokenAccount};

use super::common::unlock;
use crate::{rules, Delegate, Position, Round, UserVault, WakeError, OPERATOR, SKR_MINT, STATUS_COMMITTED};

pub fn commit(ctx: Context<Commit>, alarm_ts: i64, round_id: u64) -> Result<()> {
    let delegate_enabled = ctx.accounts.delegate.as_ref().map(|d| d.enabled).unwrap_or(false);
    require!(
        rules::can_pay_as(&ctx.accounts.payer.key(), &ctx.accounts.owner.key(), &OPERATOR),
        WakeError::Unauthorized
    );
    require!(
        rules::operator_allowed(&ctx.accounts.payer.key(), &ctx.accounts.owner.key(), &OPERATOR, delegate_enabled),
        WakeError::DelegateRequired
    );
    let now = Clock::get()?.unix_timestamp;
    let derived = rules::validate_commit(now, alarm_ts)?;
    require!(derived == round_id, WakeError::WrongRound);

    let stake = rules::stake_amount(ctx.accounts.mint.decimals)?;
    let free = rules::withdrawable(ctx.accounts.vault_token.amount, ctx.accounts.user_vault.locked)?;
    require!(free >= stake, WakeError::InsufficientVault);
    ctx.accounts.user_vault.locked = ctx.accounts.user_vault.locked.checked_add(stake).ok_or(WakeError::Overflow)?;

    let round = &mut ctx.accounts.round;
    if !round.initialized {
        round.initialized = true;
        round.bump = ctx.bumps.round;
        round.round_id = round_id;
    } else {
        require!(round.round_id == round_id, WakeError::WrongRound);
    }
    round.locked_count = round.locked_count.checked_add(1).ok_or(WakeError::Overflow)?;

    let position = &mut ctx.accounts.position;
    position.round_id = round_id;
    position.alarm_ts = alarm_ts;
    position.status = STATUS_COMMITTED;
    position.bump = ctx.bumps.position;
    position.owner = ctx.accounts.owner.key();
    position.payer = ctx.accounts.payer.key();
    position.checked_in_at = 0;
    position.follow_up_at = 0;
    position.evidence = [0u8; 32];
    Ok(())
}

pub fn cancel(ctx: Context<Cancel>, round_id: u64) -> Result<()> {
    let delegate_enabled = ctx.accounts.delegate.as_ref().map(|d| d.enabled).unwrap_or(false);
    require!(
        rules::can_pay_as(&ctx.accounts.payer.key(), &ctx.accounts.owner.key(), &OPERATOR),
        WakeError::Unauthorized
    );
    require!(
        rules::operator_allowed(&ctx.accounts.payer.key(), &ctx.accounts.owner.key(), &OPERATOR, delegate_enabled),
        WakeError::DelegateRequired
    );
    let now = Clock::get()?.unix_timestamp;
    let alarm_ts = ctx.accounts.position.alarm_ts;
    require!(ctx.accounts.position.round_id == round_id, WakeError::WrongRound);
    require!(ctx.accounts.position.status == STATUS_COMMITTED, WakeError::NotOpen);
    require!(rules::can_cancel(now, alarm_ts), WakeError::Locked);
    require!(ctx.accounts.round.round_id == round_id, WakeError::WrongRound);

    let stake = rules::stake_amount(ctx.accounts.mint.decimals)?;
    unlock(&mut ctx.accounts.user_vault, stake)?;
    ctx.accounts.round.locked_count = ctx.accounts.round.locked_count.checked_sub(1).ok_or(WakeError::Overflow)?;
    Ok(())
}

#[derive(Accounts)]
#[instruction(alarm_ts: i64, round_id: u64)]
pub struct Commit<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: Seed Vault owner. Payer must be this key or OPERATOR.
    pub owner: UncheckedAccount<'info>,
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
        associated_token::mint = mint,
        associated_token::authority = user_vault,
    )]
    pub vault_token: Account<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + Round::INIT_SPACE,
        seeds = [b"round", round_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub round: Account<'info, Round>,
    #[account(
        init_if_needed,
        payer = payer,
        associated_token::mint = mint,
        associated_token::authority = round,
    )]
    pub pot: Account<'info, TokenAccount>,
    #[account(
        init,
        payer = payer,
        space = 8 + Position::INIT_SPACE,
        seeds = [b"pos", round_id.to_le_bytes().as_ref(), owner.key().as_ref()],
        bump,
    )]
    pub position: Account<'info, Position>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// Required when the operator pays. Pass the program id for "none".
    #[account(
        seeds = [b"delegate", owner.key().as_ref()],
        bump = delegate.bump,
        constraint = delegate.owner == owner.key() @ WakeError::Unauthorized,
    )]
    pub delegate: Option<Account<'info, Delegate>>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct Cancel<'info> {
    pub payer: Signer<'info>,
    /// CHECK: Seed Vault owner. Payer must be this key or OPERATOR.
    pub owner: UncheckedAccount<'info>,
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
        close = rent_receiver,
        seeds = [b"pos", round_id.to_le_bytes().as_ref(), owner.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == owner.key() @ WakeError::Unauthorized,
    )]
    pub position: Account<'info, Position>,
    /// CHECK: lamports return to whoever paid to create the position.
    #[account(mut, address = position.payer)]
    pub rent_receiver: UncheckedAccount<'info>,
    /// Required when the operator pays. Pass the program id for "none".
    #[account(
        seeds = [b"delegate", owner.key().as_ref()],
        bump = delegate.bump,
        constraint = delegate.owner == owner.key() @ WakeError::Unauthorized,
    )]
    pub delegate: Option<Account<'info, Delegate>>,
}
