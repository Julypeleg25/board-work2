import {
  type EagleViewCache,
  changedCachedEagleIds,
  getCachedEagleView,
  createEagleViewCache,
} from '@herd/client';
import type { MapFeature, MapLocationData } from './map-data.types';

const hasValidMapLocation = (data: Record<string, unknown> | undefined): data is MapLocationData => {
  return (
    typeof data?.['longitude'] === 'number' &&
    Number.isFinite(data['longitude']) &&
    Math.abs(data['longitude']) <= 180 &&
    typeof data['latitude'] === 'number' &&
    Number.isFinite(data['latitude']) &&
    Math.abs(data['latitude']) <= 90
  );
};

const getCachedMapPoint = (eagleId: string, cache: EagleViewCache): MapFeature | undefined => {
  const data = getCachedEagleView(cache, eagleId)?.data;
  return hasValidMapLocation(data)
    ? {
        eagleId,
        longitude: data['longitude'],
        latitude: data['latitude'],
        huntStatus: typeof data['huntStatus'] === 'string' ? data['huntStatus'] : null,
      }
    : undefined;
};
const hasSameMapPointData = (left: MapFeature | undefined, right: MapFeature | undefined): boolean =>
  left === right ||
  (left !== undefined &&
    right !== undefined &&
    left.longitude === right.longitude &&
    left.latitude === right.latitude &&
    left.huntStatus === right.huntStatus);

export const createCachedMapFeaturesReader = () => {
  let previousCache = createEagleViewCache();
  let previousIds: readonly string[] | undefined;
  let members = new Set<string>();
  let points = new Map<string, MapFeature>();
  let features: readonly MapFeature[] = [];
  return (eagleIds: readonly string[], cache: EagleViewCache): readonly MapFeature[] => {
    if (previousCache === cache && previousIds === eagleIds) {
      return features;
    }
    const reset = previousIds !== eagleIds;
    if (reset) {
      members = new Set(eagleIds);
      points = new Map();
    }
    let pointsChanged = reset;
    const changed = reset ? eagleIds : changedCachedEagleIds(previousCache, cache);
    for (const id of changed) {
      if (!members.has(id)) {
        continue;
      }
      const point = getCachedMapPoint(id, cache);
      if (!hasSameMapPointData(points.get(id), point)) {
        pointsChanged = true;
        if (point) {
          points.set(id, point);
        } else {
          points.delete(id);
        }
      }
    }
    if (pointsChanged) {
      const next: MapFeature[] = [];
      for (const id of eagleIds) {
        const point = points.get(id);
        if (point) {
          next.push(point);
        }
      }
      if (
        next.length !== features.length ||
        next.some(
          (point, index) =>
            point.eagleId !== features[index].eagleId || !hasSameMapPointData(point, features[index]),
        )
      ) {
        features = next;
      }
    }
    previousCache = cache;
    previousIds = eagleIds;
    return features;
  };
};
