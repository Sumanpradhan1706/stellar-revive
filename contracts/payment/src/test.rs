use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _, MockAuth, MockAuthInvoke},
    IntoVal,
};

fn setup() -> (Env, Address, Address, Address) {
    let env = Env::default();
    let admin = Address::generate(&env);
    let payer = Address::generate(&env);
    env.mock_all_auths();
    let id = env.register(Payment, PaymentArgs::__constructor(&admin, &7_i128));
    env.set_auths(&[]);
    (env, id, admin, payer)
}

#[test]
fn initialized_once() {
    let (env, id, admin, payer) = setup();
    let client = PaymentClient::new(&env, &id);
    assert_eq!(client.admin(), admin);
    assert_eq!(client.count(), 0);
    assert_eq!(client.lookup(&1), None);
    env.as_contract(&id, || {
        let result = Payment::__constructor(env.clone(), payer, 9);
        assert_eq!(result, Err(Error::Initialized));
    });
    assert_eq!(client.amount(), 7);
    assert_eq!(client.admin(), admin);
}

#[test]
fn rejects_nonpositive_initial_amount() {
    let env = Env::default();
    let admin = Address::generate(&env);
    env.mock_all_auths();
    let id = env.register(Payment, PaymentArgs::__constructor(&admin, &1_i128));
    env.as_contract(&id, || {
        env.storage().instance().remove(&Key::Admin);
        for amount in [0, -1] {
            let result = Payment::__constructor(env.clone(), admin.clone(), amount);
            assert_eq!(result, Err(Error::InvalidAmount));
        }
        assert!(!env.storage().instance().has(&Key::Admin));
    });
}

#[test]
fn only_admin_can_configure() {
    let (env, id, admin, payer) = setup();
    let client = PaymentClient::new(&env, &id);
    let invoke = MockAuthInvoke {
        contract: &id,
        fn_name: "configure",
        args: (9_i128,).into_val(&env),
        sub_invokes: &[],
    };
    let wrong = MockAuth {
        address: &payer,
        invoke: &invoke,
    };
    assert!(client.mock_auths(&[wrong]).try_configure(&9).is_err());
    assert_eq!(client.amount(), 7);
    let right = MockAuth {
        address: &admin,
        invoke: &invoke,
    };
    client.mock_auths(&[right]).configure(&9);
    assert_eq!(client.amount(), 9);
}

#[test]
fn both_identities_must_authorize_exact_receipt() {
    let (env, id, admin, payer) = setup();
    let client = PaymentClient::new(&env, &id);
    let invoke = MockAuthInvoke {
        contract: &id,
        fn_name: "record",
        args: (1_u64, payer.clone(), 7_i128).into_val(&env),
        sub_invokes: &[],
    };
    let auth = |address| MockAuth {
        address,
        invoke: &invoke,
    };
    for signer in [&admin, &payer] {
        let one = [auth(signer)];
        assert!(client.mock_auths(&one).try_record(&1, &payer, &7).is_err());
        assert_eq!(client.count(), 0);
    }
    let both = [auth(&admin), auth(&payer)];
    client.mock_auths(&both).record(&1, &payer, &7);
    assert_eq!(env.events().all().events().len(), 1);
    assert_eq!(client.count(), 1);
    assert_eq!(client.lookup(&1), Some(Receipt { payer, amount: 7 }));
}

#[test]
fn exact_amount_and_unique_ids_survive_reconfiguration() {
    let (env, id, _, payer) = setup();
    env.mock_all_auths();
    let client = PaymentClient::new(&env, &id);
    for amount in [0, -1] {
        let result = client.try_configure(&amount);
        assert_eq!(result, Err(Ok(Error::InvalidAmount)));
    }
    for amount in [-1, 0, 8] {
        let result = client.try_record(&1, &payer, &amount);
        assert_eq!(result, Err(Ok(Error::InvalidAmount)));
    }
    client.configure(&i128::MAX);
    client.record(&u64::MAX, &payer, &i128::MAX);
    client.configure(&1);
    let duplicate = client.try_record(&u64::MAX, &payer, &1);
    assert_eq!(duplicate, Err(Ok(Error::Duplicate)));
    assert_eq!(client.lookup(&u64::MAX).unwrap().amount, i128::MAX);
    assert_eq!(client.count(), 1);
}

#[test]
fn overflow_cannot_write_a_receipt() {
    let (env, id, admin, _) = setup();
    env.mock_all_auths();
    let client = PaymentClient::new(&env, &id);
    env.as_contract(&id, || {
        env.storage().instance().set(&Key::Count, &u64::MAX);
    });
    let result = client.try_record(&1, &admin, &7);
    assert_eq!(result, Err(Ok(Error::Overflow)));
    assert_eq!(client.lookup(&1), None);
    assert_eq!(client.count(), u64::MAX);
}
