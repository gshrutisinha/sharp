#!/bin/bash
# Build and deploy (or upgrade) the devnet program. Devnet only takes SBPF v3 (SIMD-0500)
# and solana-cli 3.x can't parse v3 ELFs, so deploy with agave 4.4.
SOL4=~/.local/share/agave-4.4.2/bin/solana
KEY=~/.config/solana/range-devnet.json
PID=2gV8RwVyX9VbsUiBEPXyFuoyAhJdWdAYDoikoNiofEKW
set -eo pipefail
cd "$(dirname "$0")/.."
if ! { cargo build-sbf --manifest-path programs/sharp/Cargo.toml --arch v3 --tools-version v1.57 && mkdir -p target/idl && anchor idl build -o target/idl/sharp.json; } > /tmp/sharp-build.log 2>&1; then grep -E "^error" -A8 /tmp/sharp-build.log | head -40; echo "BUILD FAILED"; exit 1; fi
SIZE=$(stat -f%z target/deploy/sharp.so)
echo "program: $SIZE bytes"
CUR=$(solana program show $PID -u devnet 2>/dev/null | awk '/Data Length/ {print $3}' || true)
if [ -n "$CUR" ] && [ "$SIZE" -gt "$CUR" ]; then
  $SOL4 program extend $PID $((SIZE - CUR + 20480)) -k $KEY -u https://rpc.magicblock.app/devnet
fi
$SOL4 program deploy target/deploy/sharp.so --program-id target/deploy/sharp-keypair.json \
  -k $KEY -u https://api.devnet.solana.com --with-compute-unit-price 1000 --max-sign-attempts 20 2>&1 | tail -2
solana program dump $PID /tmp/sharp-onchain.so -u devnet >/dev/null
head -c "$SIZE" /tmp/sharp-onchain.so | cmp -s - target/deploy/sharp.so && echo "VERIFIED: on-chain bytes match" || { echo "MISMATCH: deploy did not land"; exit 1; }
cp target/idl/sharp.json shared/idl/
solana balance -k $KEY -u devnet
