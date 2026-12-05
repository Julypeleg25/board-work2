import type { WalPosition } from './wal-position.types';

/**
 * Converts PostgreSQL's text form of an LSN, two 32-bit hexadecimal halves separated by a slash (`16/B374D848`),
 * into one 64-bit number.
 */
export const parseLsn = (lsnText: string): bigint => {
  const [high, low] = lsnText.split('/');

  return (BigInt(`0x${high}`) << 32n) | BigInt(`0x${low}`);
};

export const createWalSourceId = (systemIdentifier: string, timelineId: number): string =>
  `${systemIdentifier}/${timelineId}`;

export const hasReachedWalPosition = (
  current: WalPosition,
  required?: WalPosition,
): boolean => {
  if (!required) return true;
  if (current.walSourceId !== required.walSourceId) return false;

  return current.lsn >= required.lsn;
};

export const getRequiredWalPosition = (
  previousPosition: WalPosition | undefined,
  newPosition: WalPosition,
): WalPosition => {
  if (!previousPosition) return newPosition;
  // Positions from different WAL sources are not comparable.
  if (previousPosition.walSourceId !== newPosition.walSourceId) return newPosition;

  return hasReachedWalPosition(previousPosition, newPosition) ? previousPosition : newPosition;
};
