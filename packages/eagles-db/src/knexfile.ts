import type { Knex } from 'knex';
import { loadEaglesDbConfig } from './config/eagles-db-config';
import { REALITIES } from './config/eagles-db-config.constants';
import { KNEX_MIGRATOR_CONFIG } from './database/migrations/sql-migration-source';

const { realityDatabases } = loadEaglesDbConfig();

const knexfile: Record<string, Knex.Config> = Object.fromEntries(
  REALITIES.map((reality) => [
    reality,
    {
      client: 'pg',
      connection:
        realityDatabases.find((database) => database.reality === reality)?.url ??
        (() => {
          throw new Error(`HERD_EAGLES_DB_PRIMARY_URL_${reality.toUpperCase()} is not set`);
        }),
      migrations: KNEX_MIGRATOR_CONFIG,
    },
  ]),
);

export default knexfile;
