export type ClientFailureCode = 'storage_read_failed' | 'storage_write_failed' | 'socket_disposal_failed';

export type ClientFailureLogger = (code: ClientFailureCode) => void;

export const logClientFailureToConsole: ClientFailureLogger = (code) =>
  console.warn('Herd Board client failure', code);
