#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, Env,
};

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    Amount,
    Count,
    Record(u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub payer: Address,
    pub amount: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    Initialized = 1,
    InvalidAmount = 2,
    Duplicate = 3,
    Overflow = 4,
    MissingConfig = 5,
}

#[contractevent]
pub struct Recorded {
    #[topic]
    pub id: u64,
    pub payer: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Configured {
    pub amount: i128,
}

#[contract]
pub struct Payment;

#[contractimpl]
impl Payment {
    pub fn __constructor(env: Env, admin: Address, amount: i128) -> Result<(), Error> {
        let store = env.storage().instance();
        if store.has(&Key::Admin) {
            return Err(Error::Initialized);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        admin.require_auth();
        store.set(&Key::Admin, &admin);
        store.set(&Key::Amount, &amount);
        store.set(&Key::Count, &0_u64);
        Ok(())
    }

    pub fn admin(env: Env) -> Result<Address, Error> {
        env.storage()
            .instance()
            .get(&Key::Admin)
            .ok_or(Error::MissingConfig)
    }

    pub fn amount(env: Env) -> Result<i128, Error> {
        env.storage()
            .instance()
            .get(&Key::Amount)
            .ok_or(Error::MissingConfig)
    }

    pub fn count(env: Env) -> Result<u64, Error> {
        env.storage()
            .instance()
            .get(&Key::Count)
            .ok_or(Error::MissingConfig)
    }

    pub fn configure(env: Env, amount: i128) -> Result<(), Error> {
        Self::admin(env.clone())?.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        env.storage().instance().set(&Key::Amount, &amount);
        Configured { amount }.publish(&env);
        Ok(())
    }

    /// Jointly attest to a record. This does not transfer tokens.
    pub fn record(env: Env, id: u64, payer: Address, amount: i128) -> Result<(), Error> {
        let admin = Self::admin(env.clone())?;
        admin.require_auth();
        if payer != admin {
            payer.require_auth();
        }
        if amount <= 0 || Self::amount(env.clone())? != amount {
            return Err(Error::InvalidAmount);
        }
        let key = Key::Record(id);
        let records = env.storage().persistent();
        if records.has(&key) {
            return Err(Error::Duplicate);
        }
        let next = Self::count(env.clone())?
            .checked_add(1)
            .ok_or(Error::Overflow)?;
        let receipt = Receipt {
            payer: payer.clone(),
            amount,
        };
        records.set(&key, &receipt);
        env.storage().instance().set(&Key::Count, &next);
        Recorded { id, payer, amount }.publish(&env);
        Ok(())
    }

    pub fn lookup(env: Env, id: u64) -> Option<Receipt> {
        env.storage().persistent().get(&Key::Record(id))
    }
}

#[cfg(test)]
mod test;
