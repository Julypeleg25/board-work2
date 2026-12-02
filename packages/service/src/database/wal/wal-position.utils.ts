import type { WalPosition } from './wal-position.types';

/**
 * Converts PostgreSQL's text form of an LSN, two 32-bit hexadecimal halves separated by a slash (`16/B374D848`),
 * into one 64-bit number.
 */
export const parseLsn = (lsn: string): bigint => {
  const [high, low] = lsn.split('/');

  return (BigInt(`0x${high}`) << 32n) | BigInt(`0x${low}`);
};

export const createWalHistoryId = (systemIdentifier: string, timelineId: number): string =>
  `${systemIdentifier}/${timelineId}`;

export const hasReachedWalPosition = (
  currentPosition: WalPosition,
  requiredPosition?: WalPosition,
): boolean =>
  !requiredPosition ||
  (currentPosition.walHistoryId === requiredPosition.walHistoryId &&
    currentPosition.lsn >= requiredPosition.lsn);

/**
 * Keeps the later position within the same history.
 * A position from a different history replaces the previous requirement.
 */
export const getRequiredWalPosition = (
  currentPosition: WalPosition | undefined,
  newPosition: WalPosition,
): WalPosition =>
  currentPosition && hasReachedWalPosition(currentPosition, newPosition) ? currentPosition : newPosition;
