import { Asset, Keypair, xdr } from '@stellar/stellar-sdk';

export interface LineQuery {
  id: string;
  holder: string;
  code: string;
  issuer: string;
  assetType: 'credit_alphanum4' | 'credit_alphanum12';
}

export function lineKey(q: LineQuery) {
  if (
    typeof q.code !== 'string' ||
    !/^[a-zA-Z0-9]{1,12}$/.test(q.code) ||
    q.holder === q.issuer
  )
    throw new Error('Invalid classic trustline.');
  const asset = new Asset(q.code, q.issuer);
  if (asset.isNative() || asset.getAssetType() !== q.assetType)
    throw new Error('Invalid classic asset type.');
  return xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({
      accountId: Keypair.fromPublicKey(q.holder).xdrPublicKey(),
      asset: asset.toTrustLineXdrObject(),
    }),
  ).toXdr('base64');
}

export function decodeLine(
  key: string,
  data: xdr.LedgerEntryData,
  ledger: number,
  lastModifiedLedgerSeq: number,
) {
  if (data.type !== 'trustline') throw new Error();
  const { accountId, asset, balance, limit, flags, ext } = data.value;
  const embedded = xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({ accountId, asset }),
  );
  const { buying, selling } =
    ext.type === 'v1' ? ext.v1.liabilities : { buying: 0n, selling: 0n };
  if (
    embedded.toXdr('base64') !== key ||
    limit <= 0n ||
    balance < 0n ||
    buying < 0n ||
    selling < 0n ||
    selling > balance ||
    balance + buying > limit ||
    flags > 7 ||
    (flags & 3) === 3 ||
    (ext.type === 'v1' &&
      ext.v1.ext.type === 'v2' &&
      ext.v1.ext.v2.liquidityPoolUseCount < 0)
  )
    throw new Error();
  return {
    state: 'present' as const,
    ledger,
    lastModifiedLedgerSeq,
    balance: balance.toString(),
    limit: limit.toString(),
    flags,
    buyingLiabilities: buying.toString(),
    sellingLiabilities: selling.toString(),
  };
}
