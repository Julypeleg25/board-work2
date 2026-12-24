import { describe, expect, it } from 'vitest';
import { getErrorInfo } from '../../src/common/logging/error-info.utils';
import { DATABASE_READ_ERROR_REASON, DatabaseReadError } from '../../src/database/database-read.errors';

describe('getErrorInfo', () => {
  it('describes a plain error by its name, message and stack', () => {
    const error = new TypeError('not a function');

    expect(getErrorInfo(error)).toEqual({
      name: 'TypeError',
      message: 'not a function',
      reason: undefined,
      code: undefined,
      details: undefined,
      cause: undefined,
      stack: error.stack,
    });
  });

  it('includes the reason, details and cause of a database read error', () => {
    const error = new DatabaseReadError(
      DATABASE_READ_ERROR_REASON.READ_DATABASE_LAGGING,
      'Read database is lagging',
      {
        details: { requiredLsn: '0/64' },
        cause: new Error('timeout'),
      },
    );

    expect(getErrorInfo(error)).toMatchObject({
      name: 'DatabaseReadError',
      message: 'Read database is lagging',
      reason: 'read_database_lagging',
      details: { requiredLsn: '0/64' },
      cause: 'Error: timeout',
    });
  });

  it('includes the code of a database driver error', () => {
    const error = Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });

    expect(getErrorInfo(error).code).toBe('57014');
  });

  it('leaves out a code, reason or details of an unexpected type', () => {
    const error = Object.assign(new Error('failed'), {
      code: 500,
      reason: { nested: true },
      details: 'text',
    });

    expect(getErrorInfo(error)).toMatchObject({ code: undefined, reason: undefined, details: undefined });
  });

  it('leaves out a cause that is not an error', () => {
    expect(getErrorInfo(new Error('failed', { cause: 'text' })).cause).toBeUndefined();
  });

  it('describes a thrown value that is not an error by its text', () => {
    expect(getErrorInfo('boom')).toEqual({ message: 'boom' });
    expect(getErrorInfo(undefined)).toEqual({ message: 'undefined' });
  });
});
