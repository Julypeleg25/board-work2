import type { WalPosition } from './wal-position.types';

export const parseLsn = (lsnText: string): bigint => {
  const [high, low] = lsnText.split('/');

  return (BigInt(`0x${high}`) << 32n) | BigInt(`0x${low}`);
};

export const formatLsn = (lsn: bigint): string =>
  `${(lsn >> 32n).toString(16).toUpperCase()}/${(lsn & 0xffffffffn).toString(16).toUpperCase()}`;

export const createWalSourceId = (systemIdentifier: string, timelineId: number): string =>
  `${systemIdentifier}/${timelineId}`;

export const hasReachedWalPosition = (current: WalPosition, required?: WalPosition): boolean =>
  !required || current.lsn >= required.lsn;

export const getRequiredWalPosition = (
  previousPosition: WalPosition | undefined,
  newPosition: WalPosition,
): WalPosition =>
  previousPosition && previousPosition.lsn >= newPosition.lsn ? previousPosition : newPosition;
