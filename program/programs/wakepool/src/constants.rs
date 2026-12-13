use anchor_lang::prelude::*;

/// Devnet test mint (6 decimals). The mint authority is a separate key,
/// not this program and not the operator. Mainnet SKR is
/// SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3.
pub const SKR_MINT: Pubkey = pubkey!("9AyFnv4CWopJf33WCis9D28hJvpeKAFwMCMfFXFgGgBd");

/// Convex crank. Pays commit, cancel, finalize, and claim when the owner has delegated.
/// The upgrade authority is a different wallet and is not stored here.
pub const OPERATOR: Pubkey = pubkey!("H9tTam8RTPcJ6hNHZwiahfZN43wuchLFPLmPnDeBGnqk");

pub const STATUS_COMMITTED: u8 = 0;
/// Final: the owner checked in inside the wake window and confirmed
/// (usually in the same transaction). Stake is unlocked.
pub const STATUS_AWAKE: u8 = 1;
/// Final: no check-in inside the wake window, or no follow-up confirmation.
pub const STATUS_MISSED: u8 = 2;
/// Provisional: checked in inside the wake window, not confirmed yet.
/// Stake stays locked until `confirm_awake` or `finalize`.
pub const STATUS_CHECKED_IN: u8 = 3;
