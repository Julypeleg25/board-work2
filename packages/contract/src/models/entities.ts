export type JsonValue = null | string | number | boolean | JsonValue[] | JsonObject;
export interface JsonObject {
  [key: string]: JsonValue;
}

/** Distinct, sorted planning names; absent and unlinked Eagles return empty arrays. */
export interface EaglePlanningNames {
  readonly wolfNames: readonly string[];
  readonly hawkNames: readonly string[];
  readonly campaignNames: readonly string[];
}

interface NamedNumber {
  readonly name: string | null;
  readonly number: string | null;
}

/** One complete entity document, shaped by the service's SQL; `version` is its opaque content hash. */
export interface EagleEntity {
  readonly id: string;
  readonly version: string;
  readonly updatedAt: string;
  readonly pelt: JsonObject;
  readonly connectedPlans: JsonValue;
  readonly moose: JsonObject & {
    readonly hasPartner: boolean | null;
    readonly isRestricted: boolean | null;
  };
  readonly mooseEssence: string | null;
  readonly otterName: string | null;
  readonly fox: NamedNumber;
  readonly owl: NamedNumber;
  readonly boar: NamedNumber;
  readonly badgers: readonly JsonValue[];
  readonly reducedEntity: JsonValue;
  readonly priorityFields: {
    readonly trailStep: string | null;
    readonly trailStepNumber: string | null;
    readonly tetherStatus: string | null;
    readonly groveRank: number | null;
    readonly huntStatus: string | null;
    readonly linkStatus: string | null;
    readonly chosenWolvesStatus: string | null;
    readonly isTimeCritical: boolean;
    readonly latestEventAt: string | null;
    readonly mooseCode: string | null;
  };
  readonly mooseLocation: {
    readonly longitude: number | null;
    readonly latitude: number | null;
  };
}

/** A watched entity's current version; `null` when the entity no longer exists. */
export interface EntityVersionChange {
  readonly id: string;
  readonly version: string | null;
}

export interface EntityVersionSubscriptionRequest {
  id: string;
  version?: string | null;
}

export interface EntityVersionSubscriptionResponse {
  /** Distinct entity IDs the socket subscribes to after the mutation. */
  readonly subscribedEntityCount: number;
}
