import type { EagleView } from './eagle-views.constants';
import type {
  EagleViewData,
  EagleViewRef,
  EntityVersionViewSubscriptionRequest,
} from '../models/eagle-views';

export interface FetchedViews {
  views: EagleViewData[];
  failedIds: string[];
  error?: unknown;
}

export interface EntityVersionSubscriptionApi {
  fetchEagles(
    view: EagleView,
    eagleIds: readonly string[],
    onEagleViewsFetched: (fetchedEagleIds: readonly string[], fetched: FetchedViews) => void,
  ): void;
  updateEntityVersionSubscriptions(
    viewsToWatch: readonly EntityVersionViewSubscriptionRequest[],
    viewsToUnwatch: readonly EagleViewRef[],
    signal: AbortSignal,
  ): Promise<void>;
}
