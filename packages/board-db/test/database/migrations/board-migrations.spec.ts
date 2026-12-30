import { listMigrationNames, loadMigrationsConfig } from '@herd/sql-migrations';
import { describe, expect, it } from 'vitest';
import { BOARD_MIGRATIONS_LOCATION } from '../../../src/database/migrations/database-migrations.constants';

describe('the migrations of the board', () => {
  it('have a configuration file that lists every migration', () => {
    expect(loadMigrationsConfig(BOARD_MIGRATIONS_LOCATION).map(({ name }) => name)).toEqual(
      listMigrationNames(BOARD_MIGRATIONS_LOCATION.migrationsDirectory),
    );
  });
});
