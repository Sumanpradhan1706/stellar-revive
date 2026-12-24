import assert from 'node:assert/strict';
const phases = new Set(
  'dependencies acquisition image binaries creation isolation environment credentials genesis validator upgrade captive history rpc network synchronization source configuration recording candidate repeat rebuild leeway controls subsequent verification publication cleanup'.split(
    ' ',
  ),
);
const reasons = new Set(
  'invalidEvidence invalidConfiguration timeout cancelled transport unavailable exit malformed unsupported inconclusive rpcValidation hostApplication simulatorFailure identityMismatch suspension resume boundaryMismatch cleanupFailed'.split(
    ' ',
  ),
);
export class Failure extends Error {
  constructor(reason, exitCode) {
    super(reasons.has(reason) ? reason : 'invalidEvidence');
    if (Number.isInteger(exitCode) && exitCode >= 0 && exitCode <= 255)
      this.exitCode = exitCode;
  }
}
export function tracker(protocol) {
  assert([27, 30].includes(protocol));
  const started = Date.now();
  let stage = 'dependencies';
  return {
    at(s) {
      assert(phases.has(s));
      stage = s;
    },
    describe(e) {
      return {
        protocol,
        stage,
        reason:
          e instanceof Failure && reasons.has(e.message)
            ? e.message
            : 'invalidEvidence',
        elapsedMs: Math.min(3600000, Math.max(0, Date.now() - started)),
        ...(e instanceof Failure &&
        Number.isInteger(e.exitCode) &&
        e.exitCode >= 0 &&
        e.exitCode <= 255
          ? { exitCode: e.exitCode }
          : {}),
      };
    },
  };
}
