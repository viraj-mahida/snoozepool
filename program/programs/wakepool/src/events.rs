use anchor_lang::prelude::*;

#[event]
pub struct DelegateSet {
    pub owner: Pubkey,
    pub enabled: bool,
}

#[event]
pub struct CheckedIn {
    pub owner: Pubkey,
    pub round_id: u64,
    pub checked_in_at: i64,
    pub follow_up_at: i64,
}

#[event]
pub struct Confirmed {
    pub owner: Pubkey,
    pub round_id: u64,
}

#[event]
pub struct Missed {
    pub owner: Pubkey,
    pub round_id: u64,
    /// True when the owner checked in but slept through the follow-up.
    pub dozed: bool,
}

#[event]
pub struct Claimed {
    pub owner: Pubkey,
    pub round_id: u64,
    pub amount: u64,
}
