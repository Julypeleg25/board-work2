import type { Knex } from 'knex';
import { loadEaglesDbConfig } from './config/eagles-db-config';
import { REALITIES } from './config/eagles-db-config.constants';
import { MIGRATOR_CONFIG } from './database/migrations/sql-migration-source';

const { databases } = loadEaglesDbConfig();

const knexfile: Record<string, Knex.Config> = Object.fromEntries(
  REALITIES.map((reality) => [
    reality,
    {
      client: 'pg',
      connection:
        databases.find((database) => database.reality === reality)?.url ??
        (() => {
          throw new Error(`HERD_EAGLES_DB_PRIMARY_URL_${reality.toUpperCase()} is not set`);
        }),
      migrations: MIGRATOR_CONFIG,
    },
  ]),
);

export default knexfile;
