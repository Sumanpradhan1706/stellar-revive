// Composition only. No CLI command or default RPC exchange.
import { createLifecycle } from '@stellar-revive/core';
import {
  transactionAdapter,
  lifecycleTransport,
} from '@stellar-revive/stellar-adapter';

export const runLifecycle = createLifecycle(
  transactionAdapter,
  lifecycleTransport,
);
