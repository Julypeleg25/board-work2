export interface EntityVersionChange {
  readonly id: string;
  readonly version: string | null;
}

export interface EntityVersionSubscriptionRequest {
  readonly id: string;
  readonly version?: string | null;
}

export interface EntityVersionSubscriptionResponse {
  readonly subscribedEntityCount: number;
}
