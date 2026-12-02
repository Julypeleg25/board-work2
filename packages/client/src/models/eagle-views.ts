import type { EagleView } from '../eagle-views/eagle-views.constants';

/** One client view carrying the entity content version supplied by the service. */
export interface EagleViewData {
  eagleId: string;
  view: EagleView;
  version: string;
  data: Record<string, unknown>;
}

export interface EagleViewRef {
  eagleId: string;
  view: EagleView;
}

/** Register a client view with its last known content version; null also watches a missing item. */
export interface EntityVersionViewSubscriptionRequest extends EagleViewRef {
  version?: string | null;
}

/** Delivered to client views watching this entity on the current socket. */
export interface EagleViewChange {
  eagleId: string;
  view: EagleView;
  /** `null` when the eagle no longer exists. */
  version: string | null;
}
