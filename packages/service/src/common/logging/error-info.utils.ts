import type { ErrorInfo } from './logging.types';

const getStringProperty = (error: Error, propertyName: string): string | undefined => {
  const value: unknown = Reflect.get(error, propertyName);

  return typeof value === 'string' ? value : undefined;
};

export const getErrorInfo = (error: unknown): ErrorInfo => {
  if (!(error instanceof Error)) return { message: String(error) };

  return {
    name: error.name,
    message: error.message,
    code: getStringProperty(error, 'code'),
    cause: error.cause instanceof Error ? `${error.cause.name}: ${error.cause.message}` : undefined,
    stack: error.stack,
  };
};
