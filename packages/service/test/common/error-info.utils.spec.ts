import { describe, expect, it } from 'vitest';
import { getErrorInfo } from '../../src/common/logging/error-info.utils';

describe('getErrorInfo', () => {
  it('describes a plain error by its name, message and stack', () => {
    const error = new TypeError('not a function');

    expect(getErrorInfo(error)).toEqual({
      name: 'TypeError',
      message: 'not a function',
      code: undefined,
      cause: undefined,
      stack: error.stack,
    });
  });

  it('includes the cause of an error', () => {
    const error = new Error('Database read cancelled', {
      cause: new Error('timeout'),
    });

    expect(getErrorInfo(error)).toMatchObject({
      name: 'Error',
      message: 'Database read cancelled',
      cause: 'Error: timeout',
    });
  });

  it('includes the code of a database driver error', () => {
    const error = Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });

    expect(getErrorInfo(error).code).toBe('57014');
  });

  it('leaves out a code of an unexpected type', () => {
    const error = Object.assign(new Error('failed'), {
      code: 500,
    });

    expect(getErrorInfo(error)).toMatchObject({ code: undefined });
  });

  it('leaves out a cause that is not an error', () => {
    expect(getErrorInfo(new Error('failed', { cause: 'text' })).cause).toBeUndefined();
  });

  it('describes a thrown value that is not an error by its text', () => {
    expect(getErrorInfo('boom')).toEqual({ message: 'boom' });
    expect(getErrorInfo(undefined)).toEqual({ message: 'undefined' });
  });
});
