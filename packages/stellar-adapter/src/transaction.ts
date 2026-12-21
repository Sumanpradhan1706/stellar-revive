import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { validateDeployment } from './deployment.js';
import { validClassicAddress, sourceEvidence } from './accounts.js';

// Structural inputs keep the adapter independent of core.
interface Body {
  intent: { sourceAddress: string; maxFeeStroops: string } & (
    | {
        operation: 'CreateAccount';
        destinationAddress: string;
        startingStroops: string;
      }
    | {
        operation: 'ChangeTrust';
        issuerAddress: string;
        code: string;
        assetType: 'credit_alphanum4' | 'credit_alphanum12';
        limitUnits: string;
      }
  );
  evidence: { sequence: string };
  minTime: number;
  maxTime: number;
}
function envelope(text: string) {
  if (!text.length || text.length > 4096)
    throw new Error('Invalid envelope size.');
  const env = xdr.TransactionEnvelope.fromXdr(text, 'base64');
  if (env.type !== 'envelopeTypeTx' || env.toXdr('base64') !== text)
    throw new Error('Expected canonical v1 XDR.');
  return env.v1;
}
export function transactionHash(text: string) {
  return Buffer.from(
    TransactionBuilder.fromXdr(text, Networks.TESTNET).hash(),
  ).toString('hex');
}
function build({ intent: i, evidence, minTime, maxTime }: Body) {
  const units =
    i.operation === 'CreateAccount' ? i.startingStroops : i.limitUnits;
  if (!/^[1-9][0-9]{0,18}$/.test(units) || BigInt(units) > 9223372036854775807n)
    throw new Error('Invalid amount.');
  const padded = units.padStart(8, '0');
  const amount = padded.slice(0, -7) + '.' + padded.slice(-7);
  const asset =
    i.operation === 'ChangeTrust'
      ? new Asset(i.code, i.issuerAddress)
      : undefined;
  if (
    i.operation === 'ChangeTrust' &&
    (!asset ||
      asset.isNative() ||
      asset.getAssetType() !== i.assetType ||
      i.sourceAddress === i.issuerAddress)
  )
    throw new Error('Unsupported line.');
  const transaction = new TransactionBuilder(
    new Account(i.sourceAddress, evidence.sequence),
    {
      fee: i.maxFeeStroops,
      networkPassphrase: Networks.TESTNET,
      timebounds: { minTime, maxTime },
    },
  )
    .addOperation(
      i.operation === 'ChangeTrust'
        ? Operation.changeTrust({ asset: asset!, limit: amount })
        : Operation.createAccount({
            destination: i.destinationAddress,
            startingBalance: amount,
          }),
    )
    .build();
  const unsignedXdr = transaction.toXdr();
  const { tx, signatures } = envelope(unsignedXdr);
  const op = tx.operations[0];
  if (
    signatures.length ||
    tx.operations.length !== 1 ||
    !op ||
    op.sourceAccount !== null ||
    (i.operation === 'ChangeTrust'
      ? op.body.type !== 'changeTrust' ||
        op.body.changeTrustOp.limit !== BigInt(i.limitUnits) ||
        op.body.changeTrustOp.line.toXdr('base64') !==
          asset!.toChangeTrustXdrObject().toXdr('base64')
      : op.body.type !== 'createAccount' ||
        op.body.createAccountOp.destination.toXdr('base64') !==
          Keypair.fromPublicKey(i.destinationAddress)
            .xdrPublicKey()
            .toXdr('base64') ||
        op.body.createAccountOp.startingBalance !==
          BigInt(i.startingStroops)) ||
    tx.sourceAccount.type !== 'keyTypeEd25519' ||
    !Buffer.from(tx.sourceAccount.ed25519.toBytes()).equals(
      Keypair.fromPublicKey(i.sourceAddress).rawPublicKey(),
    ) ||
    tx.seqNum !== BigInt(evidence.sequence) + 1n ||
    String(tx.fee) !== i.maxFeeStroops ||
    tx.memo.type !== 'memoNone' ||
    tx.ext.type !== 'v0' ||
    tx.cond.type !== 'precondTime' ||
    tx.cond.timeBounds.minTime !== BigInt(minTime) ||
    tx.cond.timeBounds.maxTime !== BigInt(maxTime)
  )
    throw new Error('Constructed body violates transaction policy.');
  return { unsignedXdr, hash: transactionHash(unsignedXdr) };
}
function verify(
  artifact: Body & { unsignedXdr: string; hash: string },
  signed: string,
) {
  const expected = envelope(artifact.unsignedXdr),
    actual = envelope(signed);
  const sig = actual.signatures[0];
  if (
    !sig ||
    actual.signatures.length !== 1 ||
    actual.tx.toXdr('base64') !== expected.tx.toXdr('base64') ||
    transactionHash(signed) !== artifact.hash
  )
    return false;
  const publicKey = Keypair.fromPublicKey(artifact.intent.sourceAddress);
  return (
    Buffer.from(sig.hint.toBytes()).equals(publicKey.signatureHint()) &&
    publicKey.verify(Buffer.from(artifact.hash, 'hex'), sig.signature)
  );
}
export const transactionAdapter = Object.freeze({
  validateDeployment,
  valid: validClassicAddress,
  source: sourceEvidence,
  build,
  verify,
});
