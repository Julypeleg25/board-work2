export interface ErrorInfo {
  readonly name?: string;
  readonly message: string;
  readonly code?: string;
  readonly cause?: string;
  readonly stack?: string;
}
