use anchor_lang::prelude::*;

#[error_code]
pub enum SharpError {
    #[msg("Account is not the one expected")]
    BadAccount,
    #[msg("Only the SHARP keeper can do this")]
    NotAdmin,
    #[msg("Market id must be 1-32 characters")]
    BadMarket,
    #[msg("This market is closed for new bets")]
    MarketClosed,
    #[msg("Side must be YES (1) or NO (2)")]
    BadSide,
    #[msg("Price must be between 0 and $1")]
    BadPrice,
    #[msg("Bet size is out of range")]
    BadSize,
    #[msg("Not enough balance")]
    InsufficientBalance,
    #[msg("Order book is full")]
    BookFull,
    #[msg("Wallet has too many open bets")]
    TooManyBets,
    #[msg("No such resting order")]
    NoSuchOrder,
    #[msg("Market is not settled yet")]
    NotSettled,
    #[msg("Market is already settled")]
    AlreadySettled,
    #[msg("Nothing matched and the order was not allowed to rest")]
    NothingFilled,
    #[msg("Result account does not match this market")]
    BadResult,
    #[msg("Polymarket has not resolved this market yet")]
    NotResolved,
    #[msg("Refills are only for empty wallets")]
    NoRefill,
}
