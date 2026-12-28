import { describe, expect, it } from 'vitest';
import { createHealth } from '../../src/health/health';

const passedCheck = { name: 'board objects installed', passed: true, detail: '' };
const failedCheck = { name: 'no invalid index', passed: false, detail: 'board.eagle_row_fox' };

describe('createHealth', () => {
  it('is failing until every reality was verified', () => {
    const health = createHealth(['0', '1']);

    health.report('0', { checks: [passedCheck] });

    expect(health.read()).toEqual({
      status: 'failing',
      realities: {
        '0': [passedCheck],
        '1': [{ name: 'the database was verified', passed: false, detail: 'not yet' }],
      },
    });
  });

  it('is ok when every check of every reality passed', () => {
    const health = createHealth(['0', '1']);

    health.report('0', { checks: [passedCheck] });
    health.report('1', { checks: [passedCheck] });

    expect(health.read().status).toBe('ok');
  });

  it('follows the last verify of a reality: failing after a failed check, ok after it passes again', () => {
    const health = createHealth(['0']);

    health.report('0', { checks: [passedCheck, failedCheck] });

    expect(health.read()).toEqual({ status: 'failing', realities: { '0': [passedCheck, failedCheck] } });

    health.report('0', { checks: [passedCheck] });

    expect(health.read().status).toBe('ok');
  });
});
