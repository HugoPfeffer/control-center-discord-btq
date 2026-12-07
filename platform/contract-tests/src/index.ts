/**
 * Bot contract test suite. Implemented in milestone M1.
 * See docs/02-bot-contract.md section 5 for the nine checks.
 */
export const CONTRACT_VERSION = '1';

export const CHECKS: readonly string[] = [
  'manifest-file-valid',
  'served-manifest-equals-file',
  'protocol-endpoints-and-auth',
  'health-latency-under-load',
  'config-push-ack-and-reject',
  'start-without-control-plane',
  'graceful-shutdown',
  'log-lines-json-no-secrets',
  'image-non-root-and-folder-shape',
];
