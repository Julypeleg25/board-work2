import { getSystemErrorMap } from 'node:util';
import { DatabaseError } from 'pg';
import { DatabaseReadError } from '../database/database-read.errors';
import { MAX_LOGGED_STACK_FRAMES, STACK_FRAME_PATTERN } from './error-log.constants';

/**
 * A log-safe summary of an error: never its message, which can carry SQL, parameter values or payloads.
 * - database errors: name and reason or SQLSTATE;
 * - system errors: name and errno code;
 * - any other error: name and its first stack frames, when they can be separated from the message.
 */
export const formatErrorSummary = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return 'UnknownError';
  }

  if (error instanceof DatabaseReadError) {
    return `${error.name} ${error.reason}`;
  }

  if (error instanceof DatabaseError && error.code) {
    return `${error.name} ${error.code}`;
  }

  if ('errno' in error && typeof error.errno === 'number') {
    const systemErrorCode = getSystemErrorMap().get(error.errno)?.[0];

    if (systemErrorCode) {
      return `${error.name} ${systemErrorCode}`;
    }
  }

  const stackFrames = getStackFrames(error);
  return stackFrames.length ? `${error.name} ${stackFrames.join(' < ')}` : error.name;
};

/**
 * The stack starts with the error's `toString()` (name and message, possibly over several lines). Only when that
 * header matches exactly can the frames after it be told apart from the message; otherwise (the message changed
 * after the stack was captured, or a library rewrote the stack) no frame is returned. Every returned line also has
 * the exact shape V8 gives a frame.
 */
const getStackFrames = (error: Error): string[] => {
  const header = error.toString();

  if (typeof error.stack !== 'string' || !error.stack.startsWith(`${header}\n`)) {
    return [];
  }

  return error.stack
    .slice(header.length + 1)
    .split('\n')
    .map((stackLine) => stackLine.trim())
    .filter((stackLine) => STACK_FRAME_PATTERN.test(stackLine))
    .slice(0, MAX_LOGGED_STACK_FRAMES);
};
