export interface EntityVersionChange {
  readonly id: string;
  readonly version: string | null;
}

export interface EntityVersionSubscriptionInput {
  readonly id: string;
  readonly version?: string | null;
}

export interface EntityVersionSubscriptionResponse {
  readonly subscribedEntityCount: number;
}
