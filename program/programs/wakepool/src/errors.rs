use anchor_lang::prelude::*;

#[error_code]
#[derive(PartialEq, Eq)]
pub enum WakeError {
    #[msg("Alarm time is invalid")]
    BadTime,
    #[msg("Alarm must be at least 1 hour away")]
    TooSoon,
    /// No longer returned (alarms may ring in a round's last 10 minutes);
    /// kept so later error codes stay stable.
    #[msg("Wake window must end before the round ends")]
    WindowPastRound,
    #[msg("Alarm is outside this round")]
    OutsideRound,
    #[msg("Cancel closes 15 minutes before the alarm")]
    Locked,
    #[msg("Check-in is outside the 10 minute window")]
    OutsideWindow,
    #[msg("The wake window is still open")]
    WindowOpen,
    #[msg("This alarm is not open")]
    NotOpen,
    #[msg("Round is still open")]
    RoundOpen,
    #[msg("Every alarm in the round must be finalized first")]
    NotFinal,
    #[msg("Alarm is not resolved")]
    NotResolved,
    #[msg("Wrong round")]
    WrongRound,
    #[msg("Mint decimals are too large")]
    BadMint,
    #[msg("Not enough SKR in the vault")]
    InsufficientVault,
    #[msg("Not allowed")]
    Unauthorized,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg("Allow scheduled locks in the vault first")]
    DelegateRequired,
    #[msg("Check in first")]
    NotCheckedIn,
    #[msg("The still-awake check is not open")]
    OutsideFollowUp,
    #[msg("Alarm must be within 14 days")]
    TooFar,
}
