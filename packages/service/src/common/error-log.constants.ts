/** Stack frames logged for an unexpected error: enough to locate the failing code, short enough for one log line. */
export const MAX_LOGGED_STACK_FRAMES = 5;

/**
 * One V8 stack frame as V8 formats it: `at [function name (]location:line:column[)]`, where the location is a
 * file path, a `file://` URL or a `node:` module. A line of any other shape is not logged.
 */
export const STACK_FRAME_PATTERN = /^at (?:[\w$.<>[\] ]+ \()?(?:node:[\w/]+|file:\/\/\S+|\/\S+|[A-Za-z]:\\\S+):\d+:\d+\)?$/;
