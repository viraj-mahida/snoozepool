use anchor_lang::prelude::*;

use crate::{UserVault, WakeError};

pub(super) fn unlock(vault: &mut Account<UserVault>, stake: u64) -> Result<()> {
    vault.locked = vault.locked.checked_sub(stake).ok_or(WakeError::InsufficientVault)?;
    Ok(())
}
