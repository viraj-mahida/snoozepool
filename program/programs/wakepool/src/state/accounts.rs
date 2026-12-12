use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct Round {
    pub initialized: bool,
    pub bump: u8,
    pub round_id: u64,
    pub locked_count: u32,
    pub awake_count: u32,
    pub missed_count: u32,
    pub finalized_count: u32,
    pub awake_claimed: u32,
    pub claimed_count: u32,
}

/// Layout note: the first 90 bytes (through `payer`) are unchanged from v1 so
/// off-chain decoders that read status/owner/payer by offset keep working.
/// v2 fields are appended.
#[account]
#[derive(InitSpace)]
pub struct Position {
    pub round_id: u64,
    pub alarm_ts: i64,
    pub status: u8,
    pub bump: u8,
    /// The Seed Vault wallet. Check-in must be signed by this key.
    pub owner: Pubkey,
    /// Who paid rent to create this position. Close returns lamports here.
    pub payer: Pubkey,
    /// Solana clock time of the first-stage check-in (0 until then).
    pub checked_in_at: i64,
    /// Start of the follow-up window, picked at check-in (0 until then).
    pub follow_up_at: i64,
    /// SHA-256 commitment to the client's wake evidence (missions, motion,
    /// device integrity flags). Not verified on-chain; it binds the app's
    /// audit log to this position so it cannot be rewritten later.
    pub evidence: [u8; 32],
    /// v3: SHA-256 commitment to the follow-up (stage two) evidence, written
    /// by `confirm_awake`. Zero until then, and zero for missed positions.
    pub confirm_evidence: [u8; 32],
}

#[account]
#[derive(InitSpace)]
pub struct UserVault {
    pub owner: Pubkey,
    pub bump: u8,
    /// SKR reserved by open committed positions, in token base units.
    pub locked: u64,
}

/// Owner-signed consent for the operator (Convex crank) to lock stake for
/// scheduled alarms. Without it, the operator cannot commit or cancel.
#[account]
#[derive(InitSpace)]
pub struct Delegate {
    pub owner: Pubkey,
    pub enabled: bool,
    pub bump: u8,
}

/// v3: one per owner, `["record", owner]`. A public, tamper-proof wake
/// history: written only by `confirm_awake` (awake) and `finalize` (missed),
/// so neither the app nor the crank can edit it. Friends, pools and
/// leaderboards can read a streak straight from the chain.
#[account]
#[derive(InitSpace, Default)]
pub struct WakeRecord {
    pub owner: Pubkey,
    pub bump: u8,
    pub awake: u32,
    pub missed: u32,
    /// Subset of `missed`: checked in, then slept through the follow-up.
    pub dozed: u32,
    /// Consecutive awake mornings since the last miss.
    pub streak: u32,
    pub best_streak: u32,
    /// Alarm time of the first awake morning in the current streak.
    pub streak_start_ts: i64,
    /// Newest alarm time recorded (awake or missed).
    pub last_alarm_ts: i64,
}
