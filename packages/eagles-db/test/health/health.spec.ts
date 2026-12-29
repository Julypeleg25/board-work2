import { describe, expect, it } from 'vitest';
import { createRealitiesHealth } from '../../src/health/health';

const passedCheck = { name: 'board objects installed', passed: true };
const failedCheck = { name: 'no invalid index', passed: false, detail: 'board.eagle_row_fox' };

describe('createRealitiesHealth', () => {
  it('is failing until every reality was verified', () => {
    const health = createRealitiesHealth(['opr', 'drl']);

    health.setRealityChecks('opr', [passedCheck]);

    expect(health.getHealthReport()).toEqual({
      status: 'failing',
      realities: {
        opr: [passedCheck],
        drl: [{ name: 'the database was verified', passed: false, detail: 'not yet' }],
      },
    });
  });

  it('is ok when every check of every reality passed', () => {
    const health = createRealitiesHealth(['opr', 'drl']);

    health.setRealityChecks('opr', [passedCheck]);
    health.setRealityChecks('drl', [passedCheck]);

    expect(health.getHealthReport().status).toBe('ok');
  });

  it('follows the last verify of a reality: failing after a failed check, ok after it passes again', () => {
    const health = createRealitiesHealth(['opr']);

    health.setRealityChecks('opr', [passedCheck, failedCheck]);

    expect(health.getHealthReport()).toEqual({
      status: 'failing',
      realities: { opr: [passedCheck, failedCheck] },
    });

    health.setRealityChecks('opr', [passedCheck]);

    expect(health.getHealthReport().status).toBe('ok');
  });
});
