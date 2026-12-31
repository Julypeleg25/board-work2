import type { EagleView } from '../eagle-views/eagle-views.constants';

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

export interface EntityVersionViewSubscriptionRequest extends EagleViewRef {
  version?: string | null;
}

export interface EagleViewChange {
  eagleId: string;
  view: EagleView;
  version: string | null;
}
