use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::{rules, Claimed, Position, Round, UserVault, WakeError, SKR_MINT, STATUS_AWAKE};

pub fn claim(ctx: Context<Claim>, round_id: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(ctx.accounts.round.round_id == round_id, WakeError::WrongRound);
    require!(now >= rules::round_end(round_id), WakeError::RoundOpen);
    require!(ctx.accounts.round.finalized_count == ctx.accounts.round.locked_count, WakeError::NotFinal);
    require!(ctx.accounts.position.round_id == round_id, WakeError::WrongRound);

    let status = ctx.accounts.position.status;
    let stake = rules::stake_amount(ctx.accounts.mint.decimals)?;
    let amount = rules::claim_amount(
        status,
        stake,
        ctx.accounts.round.awake_count,
        ctx.accounts.round.missed_count,
        ctx.accounts.round.awake_claimed,
    )?;

    if status == STATUS_AWAKE && ctx.accounts.round.awake_count > 0 && ctx.accounts.round.missed_count > 0 {
        ctx.accounts.round.awake_claimed =
            ctx.accounts.round.awake_claimed.checked_add(1).ok_or(WakeError::Overflow)?;
    }
    ctx.accounts.round.claimed_count = ctx.accounts.round.claimed_count.checked_add(1).ok_or(WakeError::Overflow)?;

    if amount > 0 {
        pay_claim(ctx.accounts, amount)?;
    }
    emit!(Claimed { owner: ctx.accounts.position.owner, round_id, amount });
    Ok(())
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct Claim<'info> {
    pub payer: Signer<'info>,
    /// CHECK: position owner. Anyone may claim into this owner's vault.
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
        close = rent_receiver,
        seeds = [b"pos", round_id.to_le_bytes().as_ref(), owner.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == owner.key() @ WakeError::Unauthorized,
    )]
    pub position: Account<'info, Position>,
    /// CHECK: lamports return to whoever paid to create the position.
    #[account(mut, address = position.payer)]
    pub rent_receiver: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

fn pay_claim(accounts: &Claim, amount: u64) -> Result<()> {
    let round_id = accounts.round.round_id.to_le_bytes();
    let bump = [accounts.round.bump];
    let seeds: &[&[u8]] = &[b"round", round_id.as_ref(), &bump];
    token::transfer_checked(
        CpiContext::new_with_signer(
            Token::id(),
            TransferChecked {
                mint: accounts.mint.to_account_info(),
                from: accounts.pot.to_account_info(),
                to: accounts.vault_token.to_account_info(),
                authority: accounts.round.to_account_info(),
            },
            &[seeds],
        ),
        amount,
        accounts.mint.decimals,
    )?;
    Ok(())
}
