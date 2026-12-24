#!/bin/bash
# Invoked as an unprivileged user inside a checked, network-none container.
set +x
set -euo pipefail
umask 077
cd /tmp
stage=credentials
trap 'printf "%s" "$stage" > /tmp/failure' ERR
[[ $1 =~ ^(27|30)$ ]]
IFS= read -r network < /tmp/private/network
[[ $network =~ ^SR4-[0-9a-f]{64}$ ]]
mkdir -p history captive validator
stage=genesis
cd validator
pair=$(stellar-core gen-seed)
seed=$(awk '/^Secret seed:/ {print $3}' <<<"$pair")
public=$(awk '/^Public:/ {print $2}' <<<"$pair")
[[ $seed =~ ^S[A-Z2-7]{55}$ && $public =~ ^G[A-Z2-7]{55}$ ]]
cat >core.cfg <<EOF
TESTING_SOROBAN_HIGH_LIMIT_OVERRIDE=true
HTTP_PORT=11626
PUBLIC_HTTP_PORT=false
NETWORK_PASSPHRASE="$network"
NODE_SEED="$seed"
NODE_IS_VALIDATOR=true
ARTIFICIALLY_ACCELERATE_TIME_FOR_TESTING=true
DATABASE="sqlite3:///tmp/validator/core.db"
FAILURE_SAFETY=0
UNSAFE_QUORUM=true
[QUORUM_SET]
THRESHOLD_PERCENT=100
VALIDATORS=["$public"]
[HISTORY.vs]
get="cp /tmp/history/{0} {1}"
put="cp {0} /tmp/history/{1}"
mkdir="mkdir -p /tmp/history/{0}"
EOF
unset seed pair
stellar-core new-db --conf core.cfg
stellar-core force-scp --conf core.cfg
stellar-core new-hist vs --conf core.cfg
stage=validator
stellar-core --conf core.cfg run &
pid=$!
printf '%s %s\n' "$pid" "$(awk '{print $22}' /proc/$pid/stat)" > /tmp/validator.pid
for i in {1..45}; do
  if curl -q -fsS --max-time 2 http://127.0.0.1:11626/info >/dev/null; then break; fi
  sleep 1
done
stage=upgrade
# SCP header upgrade only. Do not run the image's transaction-based settings upgrades.
curl -q -fsS --max-time 5 "http://127.0.0.1:11626/upgrades?mode=set&upgradetime=1970-01-01T00:00:00Z&protocolversion=$1&basereserve=5000000" >/dev/null
stage=captive
cd /tmp
cat >captive.cfg <<EOF
NETWORK_PASSPHRASE="$network"
TESTING_SOROBAN_HIGH_LIMIT_OVERRIDE=true
HTTP_PORT=11826
PUBLIC_HTTP_PORT=false
PEER_PORT=11825
DATABASE="sqlite3:///tmp/captive/core.db"
ARTIFICIALLY_ACCELERATE_TIME_FOR_TESTING=true
ENABLE_SOROBAN_DIAGNOSTIC_EVENTS=true
ENABLE_DIAGNOSTICS_FOR_TX_SUBMISSION=true
UNSAFE_QUORUM=true
FAILURE_SAFETY=0
[[VALIDATORS]]
NAME="local_core"
HOME_DOMAIN="core.local"
PUBLIC_KEY="$public"
ADDRESS="127.0.0.1:11625"
QUALITY="MEDIUM"
HISTORY="cp /tmp/history/{0} {1}"
EOF
cat >rpc.cfg <<EOF
STRICT=true
PREFLIGHT_ENABLE_DEBUG=true
ENDPOINT="127.0.0.1:8003"
ADMIN_ENDPOINT=""
NETWORK_PASSPHRASE="$network"
STELLAR_CORE_URL="http://127.0.0.1:11826"
CAPTIVE_CORE_CONFIG_PATH="/tmp/captive.cfg"
CAPTIVE_CORE_STORAGE_PATH="/tmp/captive"
STELLAR_CAPTIVE_CORE_HTTP_QUERY_PORT=11828
STELLAR_CORE_BINARY_PATH="/usr/bin/stellar-core"
HISTORY_ARCHIVE_URLS=["file:///tmp/history"]
DB_PATH="/tmp/rpc.sqlite"
STELLAR_CAPTIVE_CORE_HTTP_PORT=11826
CHECKPOINT_FREQUENCY=8
EOF
unset network
stage=rpc
stellar-rpc --config-path=/tmp/rpc.cfg
