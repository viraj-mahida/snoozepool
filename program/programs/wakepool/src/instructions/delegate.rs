use anchor_lang::prelude::*;

use crate::{Delegate, DelegateSet};

pub fn set_delegate(ctx: Context<SetDelegate>, enabled: bool) -> Result<()> {
    let delegate = &mut ctx.accounts.delegate;
    delegate.owner = ctx.accounts.owner.key();
    delegate.enabled = enabled;
    delegate.bump = ctx.bumps.delegate;
    emit!(DelegateSet { owner: delegate.owner, enabled });
    Ok(())
}

#[derive(Accounts)]
pub struct SetDelegate<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        init_if_needed,
        payer = owner,
        space = 8 + Delegate::INIT_SPACE,
        seeds = [b"delegate", owner.key().as_ref()],
        bump,
    )]
    pub delegate: Account<'info, Delegate>,
    pub system_program: Program<'info, System>,
}
