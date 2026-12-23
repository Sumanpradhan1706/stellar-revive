//! Disposable host probes. No RPC client, signing or filesystem state beyond the WASM input.
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use soroban_env_host::{
    budget::Budget,
    e2e_invoke::{invoke_host_function_in_recording_mode, RecordingInvocationAuthMode as Auth},
    fees::{FeeConfiguration, RentFeeConfiguration},
    storage::{EntryWithLiveUntil, SnapshotSource},
    xdr::*,
    HostError, LedgerInfo,
};
use soroban_simulation::{
    simulation::{
        simulate_invoke_host_function_op, InvokeHostFunctionSimulationResult as Simulation,
        SimulationAdjustmentConfig,
    },
    NetworkConfig,
};
use std::{collections::BTreeMap, rc::Rc};

const DIGEST: &str = "a36e8f4899c1259cf994e77bc9cd814db2a6718b487b195f8f477f39a78a625b";
// 4344 XDR bytes cost 4444 ordinary CPU units under the pinned test model.
// The 10x shadow allowance covers serialization before ValDeser on both hosts.
const CPU_LIMIT: i64 = 4336;
const SEED: [u8; 32] = [7; 32];
const AMOUNT: u64 = 9_007_199_254_740_993;

fn encode(value: &impl WriteXdr) -> String {
    STANDARD.encode(value.to_xdr(Limits::none()).unwrap())
}

#[derive(Clone, Default)]
struct Snapshot(BTreeMap<LedgerKey, EntryWithLiveUntil>);
impl SnapshotSource for Snapshot {
    fn get(&self, key: &Rc<LedgerKey>) -> Result<Option<EntryWithLiveUntil>, HostError> {
        Ok(self.0.get(key.as_ref()).cloned())
    }
}

// Explicit synthetic prices and metering, independent of public network settings.
fn config() -> NetworkConfig {
    let costs = |constant| {
        ContractCostParams(
            vec![
                ContractCostParamEntry {
                    ext: ExtensionPoint::V0,
                    const_term: constant,
                    linear_term: 128
                };
                ContractCostType::variants().len()
            ]
            .try_into()
            .unwrap(),
        )
    };
    NetworkConfig {
        fee_configuration: FeeConfiguration {
            fee_per_instruction_increment: 10,
            fee_per_disk_read_entry: 20,
            fee_per_write_entry: 30,
            fee_per_disk_read_1kb: 40,
            fee_per_write_1kb: 50,
            fee_per_historical_1kb: 60,
            fee_per_contract_event_1kb: 70,
            fee_per_transaction_size_1kb: 80,
        },
        rent_fee_configuration: RentFeeConfiguration {
            fee_per_rent_1kb: 1000,
            fee_per_write_1kb: 50,
            fee_per_write_entry: 30,
            persistent_rent_rate_denominator: 100_000,
            temporary_rent_rate_denominator: 1_000_000,
        },
        tx_max_instructions: 100_000_000,
        tx_memory_limit: 40_000_000,
        cpu_cost_params: costs(100),
        memory_cost_params: costs(1),
        min_temp_entry_ttl: 16,
        min_persistent_entry_ttl: 100_000,
        max_entry_ttl: 10_000_000,
    }
}

struct Probe {
    ledger: LedgerInfo,
    source: AccountId,
    snapshot: Snapshot,
    prices: NetworkConfig,
}

impl Probe {
    fn new(protocol: u32) -> Self {
        // Public half of the existing synthetic TypeScript fixture.
        let source = AccountId(PublicKey::PublicKeyTypeEd25519(Uint256([
            67, 4, 107, 254, 64, 146, 179, 233, 73, 148, 234, 218, 21, 220, 194, 13, 138, 170, 7,
            182, 88, 253, 57, 84, 235, 142, 14, 251, 139, 220, 165, 222,
        ])));
        let prices = config();
        let ledger = LedgerInfo {
            protocol_version: protocol,
            sequence_number: 100,
            timestamp: 999,
            network_id: Sha256::digest(b"Test SDF Network ; September 2015").into(),
            base_reserve: 5_000_000,
            min_temp_entry_ttl: prices.min_temp_entry_ttl,
            min_persistent_entry_ttl: prices.min_persistent_entry_ttl,
            max_entry_ttl: prices.max_entry_ttl,
        };
        let mut snapshot = Snapshot::default();
        let account = AccountEntry {
            account_id: source.clone(),
            balance: 100_000_000,
            seq_num: SequenceNumber(9_007_199_254_740_993),
            thresholds: Thresholds([1; 4]),
            ext: AccountEntryExt::V0,
            ..Default::default()
        };
        snapshot.0.insert(
            LedgerKey::Account(LedgerKeyAccount {
                account_id: source.clone(),
            }),
            (
                Rc::new(LedgerEntry {
                    last_modified_ledger_seq: 98,
                    data: LedgerEntryData::Account(account),
                    ext: LedgerEntryExt::V0,
                }),
                None,
            ),
        );
        Self {
            ledger,
            source,
            snapshot,
            prices,
        }
    }

    fn simulate(&self, f: &HostFunction, mode: Auth) -> Result<Simulation> {
        simulate_invoke_host_function_op(
            Rc::new(self.snapshot.clone()),
            &self.prices,
            &SimulationAdjustmentConfig::no_adjustments(),
            &self.ledger,
            f.clone(),
            mode,
            &self.source,
            SEED,
            true,
        )
    }

    fn reject(&self, name: &str, f: &HostFunction, mode: Auth) -> Result<Value> {
        use ScErrorCode::{InvalidAction, UnexpectedType};
        let (expected, cause) = match name {
            "malformed" => (ScError::WasmVm(InvalidAction), None),
            "exhausted" | "oneUnitControl" => (ScError::Budget(ScErrorCode::ExceededLimit), None),
            "zero" => (ScError::Context(InvalidAction), Some(ScError::Contract(2))),
            "truncated" => (
                ScError::Context(InvalidAction),
                Some(ScError::Auth(InvalidAction)),
            ),
            "missing" | "changedArguments" => (ScError::Auth(InvalidAction), None),
            "unsignedAddress" => (
                ScError::Auth(InvalidAction),
                Some(ScError::Value(UnexpectedType)),
            ),
            "duplicate" => (ScError::Storage(ScErrorCode::ExistingValue), None),
            _ => anyhow::bail!("unknown failure case {name}"),
        };
        let s = self.simulate(f, mode)?;
        let err = s
            .invoke_result
            .err()
            .with_context(|| format!("{name} unexpectedly succeeded"))?;
        let actual = ScError::try_from(&err)?;
        let mut evidence = json!({
            "error":encode(&actual),
            "diagnostics":s.diagnostic_events.iter().map(encode).collect::<Vec<_>>(),
            "modified":s.modified_entries.len(),"events":s.contract_events.len(),
            "hasData":s.transaction_data.is_some(),"instructions":s.simulated_instructions
        });
        if matches!(name, "exhausted" | "oneUnitControl") {
            let limit = self.prices.tx_max_instructions;
            evidence["cpuLimit"] = json!(limit);
            evidence["shadowLimit"] = json!(limit * 10);
            evidence["memory"] = json!(s.simulated_memory);
            eprintln!("protocol={} {name} cpu={}/{} shadowLimit={} memory={} error={actual:?} modified={} events={} data={}",
                self.ledger.protocol_version,s.simulated_instructions,limit,limit*10,s.simulated_memory,
                s.modified_entries.len(),s.contract_events.len(),s.transaction_data.is_some());
        }
        ensure!(
            actual == expected
                && s.transaction_data.is_none()
                && s.modified_entries.is_empty()
                && s.contract_events.is_empty()
                && s.auth.is_empty(),
            "{name}: expected {expected:?}, got {actual:?}: {evidence}"
        );
        if name == "exhausted" {
            ensure!(
                self.prices.tx_max_instructions == CPU_LIMIT
                    && i64::from(s.simulated_instructions) > CPU_LIMIT,
                "ordinary CPU exhaustion not established"
            );
        }
        // Constructor and account-auth wrappers deliberately mask the original cause.
        // Match all typed arguments after the human-readable message.
        if cause.is_some() || matches!(expected, ScError::Auth(_)) {
            let mut wanted = Vec::new();
            if matches!(expected, ScError::Auth(_)) {
                wanted.push(ScVal::Address(ScAddress::Account(self.source.clone())));
            }
            if let Some(inner) = cause {
                wanted.push(ScVal::Error(inner));
            }
            let topic = ScVal::Symbol(ScSymbol("error".try_into()?));
            let causes: Vec<_> = s
                .diagnostic_events
                .iter()
                .filter_map(|d| {
                    let ContractEventBody::V0(body) = &d.event.body;
                    if d.event.type_ != ContractEventType::Diagnostic
                        || body.topics.len() != 2
                        || body.topics[0] != topic
                        || body.topics[1] != ScVal::Error(expected.clone())
                    {
                        return None;
                    }
                    let ScVal::Vec(Some(args)) = &body.data else {
                        return None;
                    };
                    match args.0.as_slice() {
                        [ScVal::String(_), rest @ ..] => Some(rest),
                        _ => None,
                    }
                })
                .collect();
            ensure!(
                causes == [wanted.as_slice()],
                "{name}: missing or conflicting diagnostic arguments {wanted:?}: {evidence}"
            );
        }
        Ok(evidence)
    }

    // Simulation omits TTL deltas. Replay at the lower host layer with the same
    // budget and compare the raw write, footprint, auth, events and return value.
    fn capture(&self, f: &HostFunction, s: &Simulation, mode: Auth) -> Result<Value> {
        let c = &self.prices;
        let cpu = c.tx_max_instructions as u64;
        let mem = u64::from(c.tx_memory_limit);
        let budget = Budget::try_from_configs_with_shadow_limits(
            cpu,
            mem,
            cpu * 10,
            mem * 2,
            c.cpu_cost_params.clone(),
            c.memory_cost_params.clone(),
        )?;
        let mut diagnostics = vec![];
        let (auth_mode, input_auth): (&str, Vec<String>) = match &mode {
            Auth::Recording(_) => ("record", Vec::new()),
            Auth::Enforcing(entries) => ("enforce", entries.iter().map(encode).collect()),
        };
        let raw = invoke_host_function_in_recording_mode(
            &budget,
            true,
            f,
            &self.source,
            mode,
            self.ledger.clone(),
            Rc::new(self.snapshot.clone()),
            SEED,
            &mut diagnostics,
        )?;
        let result = s
            .invoke_result
            .as_ref()
            .map_err(|e| anyhow::anyhow!("{e}"))?;
        let data = s.transaction_data.as_ref().context("missing data")?;
        ensure!(
            raw.invoke_result? == *result && raw.auth == s.auth && raw.resources == data.resources
        );
        ensure!(raw.contract_events == s.contract_events && diagnostics == s.diagnostic_events);
        ensure!(raw.restored_rw_entry_indices.is_empty() && s.contract_events.is_empty());
        let fp = &data.resources.footprint;
        ensure!(
            fp.read_write.len() == 1
                && s.modified_entries.len() == 1
                && s.modified_entries[0].state_before.is_none()
        );
        let entry = s.modified_entries[0]
            .state_after
            .as_ref()
            .context("missing write")?;
        let mut changes = vec![];
        for row in raw.ledger_changes {
            let ttl = row.ttl_change.context("missing TTL")?;
            let key = LedgerKey::from_xdr(&row.encoded_key, Limits::none())?;
            let key_hash: [u8; 32] = Sha256::digest(&row.encoded_key).into();
            ensure!(
                ttl.key_hash == key_hash && ttl.durability == ContractDataDurability::Persistent
            );
            if row.read_only {
                ensure!(fp.read_only.contains(&key) && row.encoded_new_value.is_none());
                ensure!(
                    ttl.old_live_until_ledger == ttl.new_live_until_ledger
                        && ttl.old_live_until_ledger > 100
                );
            } else {
                ensure!(
                    key == fp.read_write[0]
                        && row.encoded_new_value == Some(entry.to_xdr(Limits::none())?)
                );
                ensure!(ttl.old_live_until_ledger == 0 && ttl.new_live_until_ledger == 100_099);
            }
            changes.push(
                json!({"key":encode(&key),"readOnly":row.read_only,"old":ttl.old_live_until_ledger,
                "new":ttl.new_live_until_ledger,"keyHash":STANDARD.encode(key_hash),
                "after":row.encoded_new_value.map(|v|STANDARD.encode(v))}),
            );
        }
        ensure!(changes.len() == fp.read_only.len() + 1);
        Ok(json!({
            "input":{"source":encode(&self.source),"network":STANDARD.encode(self.ledger.network_id),
                "protocol":self.ledger.protocol_version,"mode":auth_mode,"auth":input_auth},
            "function":encode(f),"ledger":self.ledger.sequence_number,"result":encode(result),
            "auth":s.auth.iter().map(encode).collect::<Vec<_>>(),
            "diagnostics":diagnostics.iter().map(encode).collect::<Vec<_>>(),
            "events":s.contract_events.iter().map(encode).collect::<Vec<_>>(),
            "changes":changes,"restored":raw.restored_rw_entry_indices,
            "transactionData":encode(data),"fee":data.resource_fee.to_string(),
            "instructions":s.simulated_instructions,"memory":s.simulated_memory
        }))
    }

    // Rebuild the authorization tree independently of the recording output.
    fn operation(f: &HostFunction, expected: &ScVal) -> Result<InvokeHostFunctionOp> {
        let auth = match (f, expected) {
            (HostFunction::UploadContractWasm(_), ScVal::Bytes(_)) => vec![],
            (HostFunction::CreateContractV2(args), ScVal::Address(address)) => {
                let child = SorobanAuthorizedInvocation {
                    function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
                        contract_address: address.clone(),
                        function_name: ScSymbol("__constructor".try_into()?),
                        args: args.constructor_args.clone(),
                    }),
                    sub_invocations: Default::default(),
                };
                vec![SorobanAuthorizationEntry {
                    credentials: SorobanCredentials::SourceAccount,
                    root_invocation: SorobanAuthorizedInvocation {
                        function: SorobanAuthorizedFunction::CreateContractV2HostFn(args.clone()),
                        sub_invocations: vec![child].try_into()?,
                    },
                }]
            }
            _ => anyhow::bail!("unsupported experiment"),
        };
        Ok(InvokeHostFunctionOp {
            host_function: f.clone(),
            auth: auth.try_into()?,
        })
    }

    // Diagnostic only. Do not assume a host rejects unused authorization or
    // rejects code that is still live in the current ledger.
    fn variation(&self, f: &HostFunction, auth: Vec<SorobanAuthorizationEntry>) -> Result<Value> {
        let input = auth.iter().map(encode).collect::<Vec<_>>();
        let s = self.simulate(f, Auth::Enforcing(auth))?;
        let (result, error) = match s.invoke_result {
            Ok(v) => (Some(encode(&v)), None),
            Err(e) => (None, Some(encode(&ScError::try_from(&e)?))),
        };
        Ok(json!({
            "function":encode(f),"inputAuth":input,"mode":"enforce",
            "ledger":self.ledger.sequence_number,"timestamp":self.ledger.timestamp,
            "liveUntil":self.snapshot.0.values().filter_map(|(_,ttl)|*ttl).collect::<Vec<_>>(),
            "measuredInstructions":s.simulated_instructions,"measuredMemory":s.simulated_memory,
            "transactionData":s.transaction_data.as_ref().map(encode),
            "estimatedInstructions":s.transaction_data.as_ref().map(|d|d.resources.instructions),
            "estimatedFee":s.transaction_data.as_ref().map(|d|d.resource_fee.to_string()),
            "result":result,"error":error,
            "auth":s.auth.iter().map(encode).collect::<Vec<_>>(),
            "diagnostics":s.diagnostic_events.iter().map(encode).collect::<Vec<_>>(),
            "events":s.contract_events.iter().map(encode).collect::<Vec<_>>(),
            "writes":s.modified_entries.iter().map(|d|json!({
                "before":d.state_before.as_ref().map(encode),"after":d.state_after.as_ref().map(encode)
            })).collect::<Vec<_>>()
        }))
    }

    fn matrix(
        &self,
        op: &InvokeHostFunctionOp,
        first: &Simulation,
        second: &Simulation,
    ) -> Result<(Value, Value)> {
        let independent =
            InvokeHostFunctionOp::from_xdr(op.to_xdr(Limits::none())?, Limits::none())?;
        ensure!(independent.auth.as_slice() == first.auth.as_slice());
        let replay = |ledger: &LedgerInfo,
                      prices: &NetworkConfig,
                      adjustment: SimulationAdjustmentConfig,
                      mode: Auth,
                      operation: &InvokeHostFunctionOp|
         -> Result<Value> {
            let recording = matches!(&mode, Auth::Recording(_));
            let baseline = if recording { first } else { second };
            let s = simulate_invoke_host_function_op(
                Rc::new(self.snapshot.clone()),
                prices,
                &adjustment,
                ledger,
                operation.host_function.clone(),
                mode,
                &self.source,
                SEED,
                true,
            )?;
            let data = s.transaction_data.context("missing matrix data")?;
            let result = s.invoke_result?;
            ensure!(
                Some(&result) == baseline.invoke_result.as_ref().ok()
                    && s.auth == baseline.auth
                    && s.contract_events == baseline.contract_events
                    && data.resources.footprint
                        == baseline
                            .transaction_data
                            .as_ref()
                            .context("missing reference")?
                            .resources
                            .footprint
            );
            if ledger.sequence_number == self.ledger.sequence_number {
                ensure!(
                    s.modified_entries == baseline.modified_entries
                        && s.diagnostic_events == baseline.diagnostic_events
                        && s.simulated_instructions == baseline.simulated_instructions
                        && s.simulated_memory == baseline.simulated_memory
                );
            }
            Ok(json!({
                "mode":if recording {"record"} else {"enforce"},
                "ledger":ledger.sequence_number,"timestamp":ledger.timestamp,
                "instructionPrice":prices.fee_configuration.fee_per_instruction_increment,
                "measuredInstructions":s.simulated_instructions,"measuredMemory":s.simulated_memory,
                "transactionData":encode(&data),"estimatedInstructions":data.resources.instructions,
                "estimatedFee":data.resource_fee.to_string(),"result":encode(&result),
                "auth":s.auth.iter().map(encode).collect::<Vec<_>>(),
                "diagnostics":s.diagnostic_events.iter().map(encode).collect::<Vec<_>>(),
                "events":s.contract_events.iter().map(encode).collect::<Vec<_>>(),
                "writes":s.modified_entries.iter().map(|d|json!({
                    "before":d.state_before.as_ref().map(encode),"after":d.state_after.as_ref().map(encode)
                })).collect::<Vec<_>>()
            }))
        };
        let mut prices = config();
        prices.fee_configuration.fee_per_instruction_increment *= 2;
        let mut later = self.ledger.clone();
        later.sequence_number += 1;
        later.timestamp += 5;
        let none = SimulationAdjustmentConfig::no_adjustments;
        let default = SimulationAdjustmentConfig::default_adjustment;
        let record = || Auth::recording(true, true);
        let enforce = || Auth::Enforcing(first.auth.clone());
        let ledger = &self.ledger;
        let base = &self.prices;
        let repeated = replay(ledger, base, none(), enforce(), op)?;
        let rebuilt = replay(
            ledger,
            base,
            none(),
            Auth::Enforcing(independent.auth.to_vec()),
            &independent,
        )?;
        ensure!(
            repeated == rebuilt
                && repeated["transactionData"]
                    == encode(
                        second
                            .transaction_data
                            .as_ref()
                            .context("missing enforcement data")?
                    )
        );
        let adjusted = json!({
            "repeat":replay(ledger,base,default(),enforce(),op)?,
            "independent":replay(ledger,base,default(),Auth::Enforcing(independent.auth.to_vec()),&independent)?,
            "next":replay(&later,base,default(),enforce(),op)?,
            "repriced":replay(ledger,&prices,default(),enforce(),op)?
        });
        Ok((
            json!({
                "operation":encode(&independent),
                "defaultAdjustment":replay(ledger,base,default(),record(),op)?,
                "defaultEnforce":replay(ledger,base,default(),enforce(),op)?,
                "repeatEnforce":repeated,"independentEnforce":rebuilt,
                "nextLedger":replay(&later,base,none(),record(),op)?,
                "nextEnforce":replay(&later,base,none(),enforce(),op)?,
                "doubleInstructionPrice":replay(ledger,&prices,none(),record(),op)?,
                "doubleEnforce":replay(ledger,&prices,none(),enforce(),op)?
            }),
            adjusted,
        ))
    }

    fn pair(
        &mut self,
        f: &HostFunction,
        expected: ScVal,
    ) -> Result<(Value, Vec<SorobanAuthorizationEntry>)> {
        let record = || Auth::recording(true, true);
        let first = self.simulate(f, record())?;
        let auth = first.auth.clone();
        let enforce = || Auth::Enforcing(auth.clone());
        let op = Self::operation(f, &expected)?;
        ensure!(op.auth.as_slice() == auth.as_slice());
        let second = self.simulate(f, enforce())?;
        let a = self.capture(f, &first, record())?;
        let b = self.capture(f, &second, enforce())?;
        for field in ["result", "auth", "events", "changes", "restored"] {
            ensure!(a[field] == b[field], "mode divergence in {field}");
        }
        let (sensitivity, adjusted) = self.matrix(&op, &first, &second)?;
        ensure!(second.invoke_result? == expected);
        ensure!(sensitivity["doubleInstructionPrice"]["transactionData"] != a["transactionData"]);
        ensure!(sensitivity["defaultAdjustment"]["transactionData"] != a["transactionData"]);
        let key = second
            .transaction_data
            .unwrap()
            .resources
            .footprint
            .read_write[0]
            .clone();
        let entry = second.modified_entries[0].state_after.clone().unwrap();
        ensure!(self
            .snapshot
            .0
            .insert(key, (Rc::new(entry), Some(100_099)))
            .is_none());
        Ok((
            json!({"record":a,"enforce":b,"sensitivity":sensitivity,"adjusted":adjusted}),
            auth,
        ))
    }
}

fn experiment(bytes: &[u8], protocol: u32) -> Result<Value> {
    ensure!(bytes.len() == 4336 && format!("{:x}", Sha256::digest(bytes)) == DIGEST);
    let mut p = Probe::new(protocol);
    let hash: [u8; 32] = Sha256::digest(bytes).into();
    let upload = HostFunction::UploadContractWasm(bytes.try_into()?);
    let malformed = p.reject(
        "malformed",
        &HostFunction::UploadContractWasm(vec![0_u8; 8].try_into()?),
        Auth::recording(true, true),
    )?;
    p.prices.tx_max_instructions = 1;
    let control = p.reject("oneUnitControl", &upload, Auth::recording(true, true))?;
    p.prices.tx_max_instructions = CPU_LIMIT;
    let exhausted = p.reject("exhausted", &upload, Auth::recording(true, true))?;
    p.prices = config();
    let (uploaded, empty) = p.pair(&upload, ScVal::Bytes(ScBytes(hash.to_vec().try_into()?)))?;
    ensure!(empty.is_empty());
    let admin = ScAddress::Account(p.source.clone());
    let preimage = ContractIdPreimage::Address(ContractIdPreimageFromAddress {
        address: admin.clone(),
        salt: Uint256([9; 32]),
    });
    let id = HashIdPreimage::ContractId(HashIdPreimageContractId {
        network_id: Hash(p.ledger.network_id),
        contract_id_preimage: preimage.clone(),
    });
    let address = ScAddress::Contract(ContractId(Hash(
        Sha256::digest(id.to_xdr(Limits::none())?).into(),
    )));
    let amount = |lo| ScVal::I128(Int128Parts { hi: 0, lo });
    let create = |lo| {
        HostFunction::CreateContractV2(CreateContractArgsV2 {
            contract_id_preimage: preimage.clone(),
            executable: ContractExecutable::Wasm(Hash(hash)),
            constructor_args: vec![ScVal::Address(admin.clone()), amount(lo)]
                .try_into()
                .unwrap(),
        })
    };
    let f = create(AMOUNT);
    let zero = p.reject("zero", &create(0), Auth::recording(true, true))?;
    let missing = p.reject("missing", &f, Auth::Enforcing(vec![]))?;
    let recorded = p.simulate(&f, Auth::recording(true, true))?;
    ensure!(
        recorded.auth.len() == 1
            && recorded.auth[0].credentials == SorobanCredentials::SourceAccount
    );
    let existing = p.variation(&upload, vec![])?;
    let surplus = Probe::new(protocol).variation(&upload, recorded.auth.clone())?;
    let mut short = Probe::new(protocol);
    short.snapshot = p.snapshot.clone();
    for (_, ttl) in short.snapshot.0.values_mut() {
        if ttl.is_some() {
            *ttl = Some(short.ledger.sequence_number);
        }
    }
    let last_live = short.variation(&f, recorded.auth.clone())?;
    let mut wrong = recorded.auth;
    let changed_arguments = p.reject(
        "changedArguments",
        &create(AMOUNT + 1),
        Auth::Enforcing(wrong.clone()),
    )?;
    let mut delegated = wrong.clone();
    delegated[0].credentials = SorobanCredentials::AddressV2(SorobanAddressCredentials {
        address: admin.clone(),
        nonce: 1,
        signature_expiration_ledger: 120,
        signature: ScVal::Void,
    });
    let unsigned_address = p.reject("unsignedAddress", &f, Auth::Enforcing(delegated))?;
    // Record whether surplus credentials are tolerated. The application rejects
    // duplicates regardless of the host's answer.
    let extra = p.simulate(
        &f,
        Auth::Enforcing(vec![wrong[0].clone(), wrong[0].clone()]),
    )?;
    let duplicate_auth_accepted = extra.invoke_result.is_ok();
    let duplicate_input = p.variation(&f, vec![wrong[0].clone(), wrong[0].clone()])?;
    ensure!(wrong[0].root_invocation.sub_invocations.len() == 1);
    wrong[0].root_invocation.sub_invocations = Default::default();
    let truncated = p.reject("truncated", &f, Auth::Enforcing(wrong))?;
    let (created, auth) = p.pair(&f, ScVal::Address(address.clone()))?;
    let duplicate = p.reject("duplicate", &f, Auth::Enforcing(auth))?;
    let mut getters = vec![];
    for (name, want) in [
        ("admin", ScVal::Address(admin.clone())),
        ("amount", amount(AMOUNT)),
        ("count", ScVal::U64(0)),
    ] {
        let call = HostFunction::InvokeContract(InvokeContractArgs {
            contract_address: address.clone(),
            function_name: ScSymbol(name.try_into()?),
            args: Default::default(),
        });
        let s = p.simulate(&call, Auth::Enforcing(vec![]))?;
        let value = s.invoke_result?;
        ensure!(value == want && s.modified_entries.is_empty() && s.contract_events.is_empty());
        getters.push(encode(&value));
    }
    Ok(
        json!({"protocol":protocol,"digest":DIGEST,"upload":uploaded,"create":created,"getters":getters,
        "variations":{"existingCode":existing,"surplusUpload":surplus,"lastLive":last_live,"duplicateCreate":duplicate_input},
        "duplicateAuthAccepted":duplicate_auth_accepted,"oneUnitControl":control,
        "failures":{"changedArguments":changed_arguments,"unsignedAddress":unsigned_address,
        "malformed":malformed,"exhausted":exhausted,"zero":zero,"missing":missing,"truncated":truncated,"duplicate":duplicate}}),
    )
}

fn main() -> Result<()> {
    let protocol = env!("CARGO_PKG_NAME")
        .strip_prefix("interop-")
        .unwrap()
        .parse()?;
    let path = std::env::args_os()
        .nth(1)
        .context("payment WASM path required")?;
    ensure!(std::fs::metadata(&path)?.len() == 4336);
    let bytes = std::fs::read(path)?;
    let evidence = experiment(&bytes, protocol)?;
    ensure!(
        evidence == experiment(&bytes, protocol)?,
        "nonrepeatable host output"
    );
    let output = serde_json::to_string(&evidence)?;
    ensure!(output.len() <= 262144);
    println!("{output}");
    Ok(())
}

#[test]
fn refuses_unauthenticated_bytes() {
    assert!(experiment(&[0; 4336], 27).is_err());
}
