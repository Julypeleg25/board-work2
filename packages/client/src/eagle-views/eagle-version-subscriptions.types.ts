import type { EagleView } from './eagle-views.constants';
import type { EagleViewData, EagleViewRef, EntityVersionViewSubscriptionRequest } from '../models/eagle-views';

/** A fetch of one view: the views found, and the ids whose request failed (to be fetched again). */
export interface FetchedViews {
  views: EagleViewData[];
  failedIds: string[];
  /** A request failure describes the operation, never permanent rejection of every requested ID. */
  error?: unknown;
}

export interface EntityVersionSubscriptionApi {
  fetchEagles(
    view: EagleView,
    eagleIds: readonly string[],
    /** Called once per underlying request, as soon as it settles, with this call's eagles in that request. */
    onEagleViewsFetched: (fetchedEagleIds: readonly string[], fetched: FetchedViews) => void,
  ): void;
  updateEntityVersionSubscriptions(
    viewsToWatch: readonly EntityVersionViewSubscriptionRequest[],
    viewsToUnwatch: readonly EagleViewRef[],
    signal?: AbortSignal,
  ): Promise<number>;
}
