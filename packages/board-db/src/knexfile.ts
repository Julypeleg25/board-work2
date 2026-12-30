import { createKnexMigratorConfig } from '@herd/sql-migrations';
import type { Knex } from 'knex';
import { loadBoardDbConfig } from './config/board-db-config';
import { REALITIES } from './config/board-db-config.constants';
import { BOARD_MIGRATIONS_LOCATION } from './database/migrations/database-migrations.constants';

const { realityDatabases } = loadBoardDbConfig();

const knexfile: Record<string, Knex.Config> = Object.fromEntries(
  REALITIES.map((reality) => [
    reality,
    {
      client: 'pg',
      connection:
        realityDatabases.find((database) => database.reality === reality)?.url ??
        (() => {
          throw new Error(`HERD_BOARD_DB_PRIMARY_URL_${reality.toUpperCase()} is not set`);
        }),
      migrations: createKnexMigratorConfig(BOARD_MIGRATIONS_LOCATION),
    },
  ]),
);

export default knexfile;
