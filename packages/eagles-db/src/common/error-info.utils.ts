import type { ErrorInfo } from './error-info.types';

const getErrorCode = (error: unknown): string | undefined => {
  if (!(error instanceof Error)) return undefined;

  const code: unknown = Reflect.get(error, 'code');

  return typeof code === 'string' ? code : undefined;
};

export const getErrorInfo = (error: unknown): ErrorInfo => {
  if (!(error instanceof Error)) return { message: String(error) };

  return { name: error.name, message: error.message, code: getErrorCode(error), stack: error.stack };
};
