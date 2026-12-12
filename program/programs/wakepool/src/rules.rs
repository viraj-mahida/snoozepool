use crate::{WakeError, STATUS_AWAKE, STATUS_CHECKED_IN, STATUS_COMMITTED, STATUS_MISSED};
use anchor_lang::prelude::Pubkey;

pub const ROUND_SECONDS: u64 = 12 * 60 * 60;
pub const STAKE_WHOLE: u64 = 10;
pub const MIN_LEAD: i64 = 60 * 60;
/// Match the scheduler's booking horizon, including for delegated locks.
pub const MAX_LEAD: i64 = 14 * 24 * 60 * 60;
pub const CANCEL_CUTOFF: i64 = 15 * 60;
/// First stage: check in within 10 minutes of the alarm.
pub const WAKE_WINDOW: i64 = 10 * 60;
/// Second stage: `confirm_awake` opens the moment `check_in` lands (no
/// delay), so the app sends both in one transaction with one signature.
/// Both are 0: the draw in `follow_up_at` always gives `now`.
/// (Was 5..=20 minutes, a separate "still awake?" ring. Changed after the
/// FYEO audit; this change is not audited.)
pub const FOLLOW_UP_MIN: i64 = 0;
pub const FOLLOW_UP_MAX: i64 = 0;
/// ...and stays open for 10 minutes, as long as the first window: a check-in
/// sent on its own (an older app) can still be confirmed in a second
/// transaction.
pub const FOLLOW_UP_WINDOW: i64 = 10 * 60;
/// Worst case from alarm to the last moment a position can still change.
pub const SETTLE_SPAN: i64 = WAKE_WINDOW + FOLLOW_UP_MAX + FOLLOW_UP_WINDOW;

pub fn round_end(round_id: u64) -> i64 {
    round_id
        .checked_add(1)
        .and_then(|n| n.checked_mul(ROUND_SECONDS))
        .map(|v| v.min(i64::MAX as u64) as i64)
        .unwrap_or(i64::MAX)
}

pub fn validate_commit(now: i64, alarm_ts: i64) -> Result<u64, WakeError> {
    if alarm_ts <= 0 || alarm_ts.checked_add(SETTLE_SPAN).is_none() {
        return Err(WakeError::BadTime);
    }
    let round_id = (alarm_ts as u64) / ROUND_SECONDS;
    if alarm_ts < now.saturating_add(MIN_LEAD) {
        return Err(WakeError::TooSoon);
    }
    if alarm_ts > now.saturating_add(MAX_LEAD) {
        return Err(WakeError::TooFar);
    }
    // The alarm itself picks the round; its windows may run past round end.
    // `claim` waits until every position is final (finalized_count ==
    // locked_count), so a late check-in or follow-up can never race a claim.
    // (Requiring the wake window inside the round made alarms in the last
    // 10 minutes of a round, e.g. 05:21-05:29 IST, impossible to book.)
    // Commits still close before round end: alarm_ts >= now + MIN_LEAD and
    // alarm_ts < round_end.
    Ok(round_id)
}

pub fn can_cancel(now: i64, alarm_ts: i64) -> bool {
    now < alarm_ts.saturating_sub(CANCEL_CUTOFF)
}

pub fn can_check_in(now: i64, alarm_ts: i64) -> bool {
    now >= alarm_ts && now <= alarm_ts.saturating_add(WAKE_WINDOW)
}

/// Cheap, deterministic mixer (splitmix64). Not a secure randomness beacon:
/// see docs/SECURITY.md "Follow-up randomness". This varies the reminder
/// time for ordinary users. A conditional transaction can bias the draw.
pub fn mix(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
    let mut z = x;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// Entropy for the follow-up draw. `recent_hash` is the newest entry of the
/// SlotHashes sysvar (the bank hash of the parent slot) at the moment
/// check-in executes. Before it was mixed in, the draw depended only on
/// (owner, round, slot, unix time), so a user could compute in advance which
/// landing slot gives the shortest or longest follow-up and time the
/// check-in for it. A bank hash is unknown until that slot is produced.
/// An all-zero hash (sysvar unavailable) degrades to the old behaviour
/// instead of failing the check-in, so an honest user never loses a stake
/// to a missing syscall.
pub fn follow_up_entropy(owner: &Pubkey, round_id: u64, slot: u64, now: i64, recent_hash: &[u8; 32]) -> u64 {
    let mut acc = mix(slot ^ round_id.rotate_left(17) ^ (now as u64).rotate_left(41));
    for chunk in owner.to_bytes().chunks(8).chain(recent_hash.chunks(8)) {
        let mut word = [0u8; 8];
        word[..chunk.len()].copy_from_slice(chunk);
        acc = mix(acc ^ u64::from_le_bytes(word));
    }
    acc
}

/// Byte range of the newest hash in the SlotHashes sysvar data:
/// u64 count, then (u64 slot, [u8; 32] hash) entries, newest first.
pub const SLOT_HASHES_NEWEST_HASH_OFFSET: u64 = 8 + 8;

/// Start of the follow-up window for a check-in at `now`.
pub fn follow_up_at(now: i64, entropy: u64) -> i64 {
    let span = (FOLLOW_UP_MAX - FOLLOW_UP_MIN + 1) as u64;
    now.saturating_add(FOLLOW_UP_MIN + (entropy % span) as i64)
}

pub fn can_confirm(now: i64, follow_up_at: i64) -> bool {
    follow_up_at > 0 && now >= follow_up_at && now <= follow_up_at.saturating_add(FOLLOW_UP_WINDOW)
}

/// Whether `finalize` may mark this position missed now.
pub fn can_finalize_missed(status: u8, now: i64, alarm_ts: i64, follow_up_at: i64) -> bool {
    match status {
        STATUS_COMMITTED => now > alarm_ts.saturating_add(WAKE_WINDOW),
        STATUS_CHECKED_IN => now > follow_up_at.saturating_add(FOLLOW_UP_WINDOW),
        _ => false,
    }
}

pub fn stake_amount(decimals: u8) -> Result<u64, WakeError> {
    let base = 10u64.checked_pow(decimals as u32).ok_or(WakeError::BadMint)?;
    base.checked_mul(STAKE_WHOLE).ok_or(WakeError::BadMint)
}

pub fn withdrawable(balance: u64, locked: u64) -> Result<u64, WakeError> {
    balance.checked_sub(locked).ok_or(WakeError::InsufficientVault)
}

pub fn can_pay_as(payer: &Pubkey, owner: &Pubkey, operator: &Pubkey) -> bool {
    payer == owner || payer == operator
}

/// Operator actions need the owner's on-chain consent; the owner never does.
pub fn operator_allowed(payer: &Pubkey, owner: &Pubkey, operator: &Pubkey, delegate_enabled: bool) -> bool {
    if payer == owner {
        return true;
    }
    payer == operator && delegate_enabled
}

/// Winners keep their own stake in the vault. They claim only a share of the
/// loser pot. If nobody woke, each loser claims their stake back from the pot.
/// If everyone woke, there is nothing to claim.
pub fn claim_amount(
    status: u8,
    stake: u64,
    awake_count: u32,
    missed_count: u32,
    awake_claimed: u32,
) -> Result<u64, WakeError> {
    if status != STATUS_AWAKE && status != STATUS_MISSED {
        return Err(WakeError::NotResolved);
    }
    if awake_count == 0 {
        if status == STATUS_MISSED {
            return Ok(stake);
        }
        return Ok(0);
    }
    if missed_count == 0 {
        return Ok(0);
    }
    if status == STATUS_MISSED {
        return Ok(0);
    }
    if awake_claimed >= awake_count {
        return Err(WakeError::NotResolved);
    }
    let pool = (stake as u128).checked_mul(missed_count as u128).ok_or(WakeError::BadMint)?;
    let awake = awake_count as u128;
    let mut amount = u64::try_from(pool / awake).map_err(|_| WakeError::BadMint)?;
    if awake_claimed + 1 == awake_count {
        amount = amount.checked_add((pool % awake) as u64).ok_or(WakeError::BadMint)?;
    }
    Ok(amount)
}

/// Count an awake morning in the owner's wake record.
pub fn record_awake(rec: &mut crate::state::WakeRecord, alarm_ts: i64) -> Result<(), WakeError> {
    rec.awake = rec.awake.checked_add(1).ok_or(WakeError::Overflow)?;
    if rec.streak == 0 {
        rec.streak_start_ts = alarm_ts;
    }
    rec.streak = rec.streak.checked_add(1).ok_or(WakeError::Overflow)?;
    rec.best_streak = rec.best_streak.max(rec.streak);
    rec.last_alarm_ts = rec.last_alarm_ts.max(alarm_ts);
    Ok(())
}

/// Count a missed morning. It breaks the streak unless it is older than the
/// whole current streak (a late `finalize` of an old miss must not wipe
/// mornings that came after it; it was already a break before them).
pub fn record_missed(rec: &mut crate::state::WakeRecord, alarm_ts: i64, dozed: bool) -> Result<(), WakeError> {
    rec.missed = rec.missed.checked_add(1).ok_or(WakeError::Overflow)?;
    if dozed {
        rec.dozed = rec.dozed.checked_add(1).ok_or(WakeError::Overflow)?;
    }
    if rec.streak > 0 && alarm_ts >= rec.streak_start_ts {
        rec.streak = 0;
        rec.streak_start_ts = 0;
    }
    rec.last_alarm_ts = rec.last_alarm_ts.max(alarm_ts);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::OPERATOR;
    use anchor_lang::prelude::Pubkey;
    use anchor_lang::Space;

    #[test]
    fn position_account_matches_the_crank_decoder() {
        // v1 prefix (90 bytes) + checked_in_at + follow_up_at + evidence + confirm_evidence.
        assert_eq!(8 + crate::Position::INIT_SPACE, 170);
    }

    #[test]
    fn wake_record_account_size() {
        assert_eq!(8 + crate::WakeRecord::INIT_SPACE, 8 + 32 + 1 + 4 * 5 + 8 + 8);
    }

    #[test]
    fn user_vault_account_size() {
        assert_eq!(8 + crate::UserVault::INIT_SPACE, 49);
    }

    #[test]
    fn rejects_unsettleable_times_without_panicking() {
        assert_eq!(validate_commit(0, i64::MAX), Err(WakeError::BadTime));
        assert_eq!(validate_commit(0, 14 * 86400 + 1), Err(WakeError::TooFar));
        assert_eq!(validate_commit(0, 14 * 86400), Ok(28));
        assert!(!can_finalize_missed(STATUS_COMMITTED, i64::MAX, i64::MAX, 0));
        assert!(!can_finalize_missed(STATUS_CHECKED_IN, i64::MAX, 0, i64::MAX));
        assert!(!can_cancel(0, i64::MIN));
    }

    #[test]
    fn rejects_alarm_inside_the_hour() {
        let now = 1_000_000;
        assert_eq!(validate_commit(now, now + MIN_LEAD - 1), Err(WakeError::TooSoon));
    }

    #[test]
    fn accepts_an_alarm_whose_wake_window_crosses_round_end() {
        let round_id = 10u64;
        let end = round_end(round_id);
        for alarm in [end - WAKE_WINDOW + 1, end - 60, end - 1] {
            assert_eq!(validate_commit(alarm - MIN_LEAD - 10, alarm), Ok(round_id));
        }
        // The very next second belongs to the next round.
        assert_eq!(validate_commit(end - MIN_LEAD - 10, end), Ok(round_id + 1));
    }

    #[test]
    fn accepts_alarm_one_hour_ahead_inside_the_round() {
        let round_id = 10u64;
        let start = (round_id * ROUND_SECONDS) as i64;
        let alarm = start + 4 * 60 * 60;
        assert_eq!(validate_commit(alarm - MIN_LEAD, alarm), Ok(round_id));
    }

    #[test]
    fn cancel_closes_at_fifteen_minutes() {
        let alarm = 5_000;
        assert!(can_cancel(alarm - CANCEL_CUTOFF - 1, alarm));
        assert!(!can_cancel(alarm - CANCEL_CUTOFF, alarm));
    }

    #[test]
    fn check_in_is_inclusive_of_the_window() {
        let alarm = 5_000;
        assert!(!can_check_in(alarm - 1, alarm));
        assert!(can_check_in(alarm, alarm));
        assert!(can_check_in(alarm + WAKE_WINDOW, alarm));
        assert!(!can_check_in(alarm + WAKE_WINDOW + 1, alarm));
    }

    #[test]
    fn everyone_awake_claims_nothing() {
        assert_eq!(claim_amount(STATUS_AWAKE, 10, 3, 0, 0), Ok(0));
    }

    #[test]
    fn everyone_missed_is_a_refund_from_the_pot() {
        assert_eq!(claim_amount(STATUS_MISSED, 10, 0, 2, 0), Ok(10));
    }

    #[test]
    fn winners_split_the_loser_pot_and_the_last_takes_dust() {
        assert_eq!(claim_amount(STATUS_AWAKE, 10, 3, 1, 0), Ok(3));
        assert_eq!(claim_amount(STATUS_AWAKE, 10, 3, 1, 1), Ok(3));
        assert_eq!(claim_amount(STATUS_AWAKE, 10, 3, 1, 2), Ok(4));
        assert_eq!(claim_amount(STATUS_MISSED, 10, 3, 1, 0), Ok(0));
    }

    #[test]
    fn withdraw_cannot_touch_locked() {
        assert_eq!(withdrawable(30, 10), Ok(20));
        assert_eq!(withdrawable(10, 10), Ok(0));
        assert_eq!(withdrawable(10, 20), Err(WakeError::InsufficientVault));
    }

    #[test]
    fn operator_can_commit_but_is_not_the_owner() {
        let owner = Pubkey::new_from_array([1; 32]);
        let other = Pubkey::new_from_array([2; 32]);
        assert!(can_pay_as(&OPERATOR, &owner, &OPERATOR));
        assert!(can_pay_as(&owner, &owner, &OPERATOR));
        assert!(!can_pay_as(&other, &owner, &OPERATOR));
        assert_ne!(OPERATOR, owner);
    }

    #[test]
    fn accepts_last_alarm_of_the_round_even_if_follow_up_spills_over() {
        let round_id = 10u64;
        let alarm = round_end(round_id) - WAKE_WINDOW;
        assert_eq!(validate_commit(alarm - MIN_LEAD, alarm), Ok(round_id));
    }

    #[test]
    fn delegate_account_size() {
        assert_eq!(8 + crate::Delegate::INIT_SPACE, 42);
    }

    #[test]
    fn follow_up_is_always_inside_its_bounds() {
        let now = 1_700_000_000;
        for seed in 0..10_000u64 {
            let at = follow_up_at(now, mix(seed));
            assert!(at >= now + FOLLOW_UP_MIN && at <= now + FOLLOW_UP_MAX, "{at}");
        }
    }

    #[test]
    fn confirm_opens_at_check_in_so_both_fit_in_one_transaction() {
        // Same unix time inside one transaction: confirm_awake right after
        // check_in must pass, whatever the entropy.
        let owner = Pubkey::new_from_array([7; 32]);
        for slot in 0..200u64 {
            let mut hash = [0u8; 32];
            hash[24..].copy_from_slice(&mix(slot).to_le_bytes());
            let now = 1_700_000_000 + slot as i64;
            let at = follow_up_at(now, follow_up_entropy(&owner, 3, slot, now, &hash));
            assert_eq!(at, now);
            assert!(can_confirm(now, at));
            assert!(can_confirm(now + FOLLOW_UP_WINDOW, at));
            assert!(!can_confirm(now + FOLLOW_UP_WINDOW + 1, at));
        }
        assert_eq!(follow_up_at(1_000, u64::MAX), 1_000);
        assert_eq!(SETTLE_SPAN, WAKE_WINDOW + FOLLOW_UP_WINDOW);
    }

    #[test]
    fn follow_up_entropy_still_mixes_owner_and_slot_hash() {
        // Kept so the draw works again if a delay is ever brought back.
        let owner = Pubkey::new_from_array([7; 32]);
        let other = Pubkey::new_from_array([8; 32]);
        assert_ne!(follow_up_entropy(&owner, 3, 9, 100, &[0; 32]), follow_up_entropy(&other, 3, 9, 100, &[0; 32]));
        assert_ne!(follow_up_entropy(&owner, 3, 9, 100, &[0; 32]), follow_up_entropy(&owner, 3, 9, 100, &[1; 32]));
    }

    #[test]
    fn confirm_window_is_inclusive_and_needs_a_check_in() {
        let at = 10_000;
        assert!(!can_confirm(at - 1, at));
        assert!(can_confirm(at, at));
        assert!(can_confirm(at + FOLLOW_UP_WINDOW, at));
        assert!(!can_confirm(at + FOLLOW_UP_WINDOW + 1, at));
        assert!(!can_confirm(5, 0));
    }

    #[test]
    fn finalize_rules_per_status() {
        let alarm = 50_000;
        let follow = alarm + 600;
        assert!(!can_finalize_missed(STATUS_COMMITTED, alarm + WAKE_WINDOW, alarm, 0));
        assert!(can_finalize_missed(STATUS_COMMITTED, alarm + WAKE_WINDOW + 1, alarm, 0));
        assert!(!can_finalize_missed(STATUS_CHECKED_IN, follow + FOLLOW_UP_WINDOW, alarm, follow));
        assert!(can_finalize_missed(STATUS_CHECKED_IN, follow + FOLLOW_UP_WINDOW + 1, alarm, follow));
        assert!(!can_finalize_missed(STATUS_AWAKE, i64::MAX / 2, alarm, follow));
        assert!(!can_finalize_missed(STATUS_MISSED, i64::MAX / 2, alarm, follow));
    }

    #[test]
    fn checked_in_positions_cannot_claim() {
        assert_eq!(claim_amount(STATUS_CHECKED_IN, 10, 1, 1, 0), Err(WakeError::NotResolved));
        assert_eq!(claim_amount(STATUS_COMMITTED, 10, 1, 1, 0), Err(WakeError::NotResolved));
    }

    #[test]
    fn split_conserves_the_pot_exactly() {
        let stake = 10_000_000u64; // 10 SKR at 6 decimals
        for awake in 1..40u32 {
            for missed in 1..40u32 {
                let mut paid = 0u64;
                for claimed in 0..awake {
                    paid += claim_amount(STATUS_AWAKE, stake, awake, missed, claimed).unwrap();
                }
                assert_eq!(paid, stake * missed as u64, "awake={awake} missed={missed}");
            }
        }
    }

    #[test]
    fn extra_claims_past_the_awake_count_are_rejected() {
        assert_eq!(claim_amount(STATUS_AWAKE, 10, 2, 1, 2), Err(WakeError::NotResolved));
    }

    #[test]
    fn operator_needs_consent_owner_does_not() {
        let owner = Pubkey::new_from_array([1; 32]);
        let other = Pubkey::new_from_array([2; 32]);
        assert!(operator_allowed(&owner, &owner, &OPERATOR, false));
        assert!(!operator_allowed(&OPERATOR, &owner, &OPERATOR, false));
        assert!(operator_allowed(&OPERATOR, &owner, &OPERATOR, true));
        assert!(!operator_allowed(&other, &owner, &OPERATOR, true));
    }

    #[test]
    fn round_end_saturates_instead_of_overflowing() {
        assert_eq!(round_end(u64::MAX), i64::MAX);
        assert_eq!(round_end(0), ROUND_SECONDS as i64);
    }

    #[test]
    fn wake_record_streaks() {
        use crate::state::WakeRecord;
        let mut r = WakeRecord::default();
        record_awake(&mut r, 100).unwrap();
        record_awake(&mut r, 200).unwrap();
        assert_eq!((r.awake, r.streak, r.best_streak, r.streak_start_ts), (2, 2, 2, 100));
        record_missed(&mut r, 300, true).unwrap();
        assert_eq!((r.missed, r.dozed, r.streak, r.best_streak), (1, 1, 0, 2));
        record_awake(&mut r, 400).unwrap();
        assert_eq!((r.streak, r.streak_start_ts, r.last_alarm_ts), (1, 400, 400));
        // A late finalize of a miss older than the streak keeps the streak.
        record_missed(&mut r, 350, false).unwrap();
        assert_eq!((r.missed, r.dozed, r.streak), (2, 1, 1));
        // A miss inside or after the streak breaks it.
        record_awake(&mut r, 500).unwrap();
        record_missed(&mut r, 450, false).unwrap();
        assert_eq!((r.streak, r.best_streak, r.last_alarm_ts), (0, 2, 500));
    }
}
