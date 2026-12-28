export interface ErrorInfo {
  readonly message: string;
  readonly name?: string;
  readonly code?: string;
  readonly stack?: string;
}
