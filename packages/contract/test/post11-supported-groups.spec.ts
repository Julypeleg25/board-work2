import { expect, it } from 'vitest';
import { boardQueryInputSchema } from '../src';
it('rejects HORNET_NAME with its missing-source explanation and retains HORNET', () => {
  const query = { herdEnvironment: 'LOCAL', selection: { eagleIds: ['1'] }, groupBy: ['HORNET_NAME'] };
  const rejected = boardQueryInputSchema.safeParse(query);
  expect(rejected.success).toBe(false);
  if (!rejected.success) expect(rejected.error.message).toContain('source mapping is not established');
  expect(boardQueryInputSchema.safeParse({ ...query, groupBy: ['HORNET'] }).success).toBe(true);
});
