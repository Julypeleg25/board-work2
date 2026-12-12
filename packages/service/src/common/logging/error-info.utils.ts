import type { ErrorInfo, LogFields } from './logging.types';

const getStringProperty = (error: Error, propertyName: string): string | undefined => {
  const value: unknown = Reflect.get(error, propertyName);

  return typeof value === 'string' ? value : undefined;
};

export const getErrorInfo = (error: unknown): ErrorInfo => {
  if (!(error instanceof Error)) return { message: String(error) };

  const details: unknown = Reflect.get(error, 'details');

  return {
    name: error.name,
    message: error.message,
    reason: getStringProperty(error, 'reason'),
    code: getStringProperty(error, 'code'),
    details: typeof details === 'object' && details !== null ? (details as LogFields) : undefined,
    cause: error.cause instanceof Error ? `${error.cause.name}: ${error.cause.message}` : undefined,
    stack: error.stack,
  };
};
