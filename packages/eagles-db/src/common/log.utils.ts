import type { Log, LogFields } from './log.types';

export const writeLog: Log = (level, message, fields = {}) => {
  const line = JSON.stringify({ time: new Date().toISOString(), level, message, ...fields });

  if (level === 'error') {
    console.error(line);
  } else {
    console.log(line);
  }
};

export const withLogFields =
  (log: Log, sharedFields: LogFields): Log =>
  (level, message, fields = {}) =>
    log(level, message, { ...sharedFields, ...fields });
