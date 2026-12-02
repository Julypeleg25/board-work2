import type { EagleEntity } from '@herd/contract';

/**
 * One row of the entity document SQL. Source writers store `pelt` as a JSON object and moose `pelt` as a JSON object
 * or SQL NULL (coalesced to `{}`), so the SQL enrichment yields object documents.
 */
export interface EagleEntityRow {
  readonly data: Omit<EagleEntity, 'version'>;
  readonly version: string;
}

export interface EagleVersionRow {
  readonly id: string;
  readonly version: string;
}
