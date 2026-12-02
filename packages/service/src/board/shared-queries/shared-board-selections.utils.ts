import { createHash } from 'node:crypto';
import { stringifyWithSortedKeys, type Selection } from '@herd/contract';

export const getSelectionHash = (normalizedSelection: Selection): string =>
  createHash('sha256').update(stringifyWithSortedKeys(normalizedSelection)).digest('base64url');
