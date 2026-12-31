import type { Knex } from 'knex';

interface ConnectionPoolUsage {
  numUsed(): number;
  numPendingAcquires(): number;
}

export type KnexClientWithPool = Knex.Client & ConnectionPoolOwner;

interface ConnectionPoolOwner {
  readonly pool: ConnectionPoolUsage;
}
