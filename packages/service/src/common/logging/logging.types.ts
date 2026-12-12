export type LogFields = Record<string, unknown>;

export interface ErrorInfo {
  readonly name?: string;
  readonly message: string;
  readonly reason?: string;
  readonly code?: string;
  readonly details?: LogFields;
  readonly cause?: string;
  readonly stack?: string;
}
