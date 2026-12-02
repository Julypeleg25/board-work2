import { describe, expect, it } from 'vitest';
import { createKnex } from '../src/database/db-connection-factory';

const options = {
  url: process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres',
  poolMax: 1,
  acquireTimeoutMs: 2000,
  statementTimeoutMs: 2000,
};

describe('parameterized PostgreSQL session settings', () => {
  it('initializes the configured session settings on a real connection', async () => {
    const db = createKnex({ ...options, jit: false, workMem: '8MB' });
    try {
      const { rows } = await db.raw<{ rows: { jit: string; work_mem: string }[] }>(
        "SELECT current_setting('jit') AS jit, current_setting('work_mem') AS work_mem",
      );
      expect(rows[0]).toEqual({ jit: 'off', work_mem: '8MB' });
    } finally {
      await db.destroy();
    }
  });
  it('rejects SQL syntax in a setting value instead of executing an additional statement', async () => {
    const db = createKnex({ ...options, workMem: "16MB'; SET application_name='injected'; --" });
    try {
      await expect(db.raw('SELECT 1')).rejects.toThrow(/work_mem/);
    } finally {
      await db.destroy();
    }
  });
});
