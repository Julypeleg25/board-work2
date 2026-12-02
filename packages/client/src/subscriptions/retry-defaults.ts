/** Client retry ceilings are shared; each operation still owns its own retry lifecycle and attempt count. */
export const MAX_RETRY_DELAY_MS = 30_000;
export const NETWORK_RETRY_BASE_MS = 500;
