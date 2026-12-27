type JsonValue = null | string | number | boolean | JsonValue[] | JsonObject;
interface JsonObject {
  [key: string]: JsonValue;
}

export interface EaglePlanningNames {
  readonly wolfNames: readonly string[];
  readonly hawkNames: readonly string[];
  readonly campaignNames: readonly string[];
}

interface NamedNumber {
  readonly name: string | null;
  readonly number: string | null;
}

interface EagleMoose extends JsonObject {
  readonly hasPartner: boolean | null;
  readonly isRestricted: boolean | null;
}

interface EaglePriorityFields {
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
}

interface EagleMooseLocation {
  readonly longitude: number | null;
  readonly latitude: number | null;
}

export interface EagleEntity {
  readonly id: string;
  readonly version: string;
  readonly updatedAt: string;
  readonly pelt: JsonObject;
  readonly connectedPlans: JsonValue;
  readonly moose: EagleMoose;
  readonly mooseEssence: string | null;
  readonly otterName: string | null;
  readonly fox: NamedNumber;
  readonly owl: NamedNumber;
  readonly boar: NamedNumber;
  readonly badgers: readonly JsonValue[];
  readonly reducedEntity: JsonValue;
  readonly priorityFields: EaglePriorityFields;
  readonly mooseLocation: EagleMooseLocation;
}

export interface EntityVersionChange {
  readonly id: string;
  readonly version: string | null;
}

export interface EntityVersionSubscriptionRequest {
  id: string;
  version?: string | null;
}

export interface EntityVersionSubscriptionResponse {
  readonly subscribedEntityCount: number;
}
