import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  isDevMode,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Store } from '@ngrx/store';
import type { Feature, FeatureCollection, LineString, Point, Position } from 'geojson';
import {
  type ExpressionSpecification,
  type GeoJSONSource,
  LngLatBounds,
  Map as MapLibreMap,
  type StyleSpecification,
} from 'maplibre-gl';
import { EagleViewsActions } from '@herd/client';
import {
  MapActions,
  selectMapCandidates,
  selectMapEagleIds,
  selectMapFeatures,
  releaseCachedMapData,
} from './map-visibility.state';
import type { MapFeature } from './map-data.types';

import type { MapSelectionIntent } from './map-selection.types';

const SOURCE = 'eagles';
/** Colours of the hunt statuses seen in the data; any other value is grey. */
const HUNT_COLOR: ExpressionSpecification = [
  'match',
  ['get', 'huntStatus'],
  'NOT',
  '#2f6fdb',
  'FULL',
  '#1a9850',
  '#7a8590',
];

/**
 * The map of the open boards: every listed eagle whose eye is open, drawn from its MAP view. It is the `map`
 * viewport, so the tab fetches and watches exactly the MAP views it draws.
 *
 * The default style draws no base map and makes no network request; `?mapStyle=<style url>` sets one.
 */
@Component({
  selector: 'herd-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './map.component.html',
  styleUrl: './map.component.css',
})
export class MapComponent {
  readonly selectedIds = input<readonly string[]>([]);
  readonly selectionChanged = output<MapSelectionIntent>();

  private readonly store = inject(Store);
  protected readonly features = this.store.selectSignal(selectMapFeatures);
  private readonly mapEagleIds = this.store.selectSignal(selectMapEagleIds);
  private readonly listed = this.store.selectSignal(selectMapCandidates);
  private readonly canvas = viewChild.required<ElementRef<HTMLDivElement>>('canvas');
  private readonly ready = signal(false);
  /** A style, source or rendering failure, shown instead of a silently blank map. */
  protected readonly failed = signal<string | null>(null);
  private map: MapLibreMap | undefined;

  constructor() {
    afterNextRender(() => this.createMap());

    effect(() => {
      const eagleIds = [...this.mapEagleIds()];
      untracked(() =>
        this.store.dispatch(EagleViewsActions.viewportChanged({ consumerId: 'map', view: 'MAP', eagleIds })),
      );
    });
    effect(() => {
      const selected = this.selectedIds();
      if (!this.ready()) {
        return;
      }
      this.map?.setPaintProperty(SOURCE, 'circle-stroke-color', [
        'case',
        ['in', ['get', 'eagleId'], ['literal', [...selected]]],
        '#e3a008',
        '#ffffff',
      ]);
      this.map?.setPaintProperty(SOURCE, 'circle-stroke-width', [
        'case',
        ['in', ['get', 'eagleId'], ['literal', [...selected]]],
        3,
        1,
      ]);
    });

    effect(() => {
      const features = this.features();
      if (!this.ready()) {
        return;
      }
      untracked(() =>
        (this.map?.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(mapFeaturesToGeoJson(features)),
      );
    });

    inject(DestroyRef).onDestroy(() => {
      this.store.dispatch(EagleViewsActions.viewportClosed({ consumerId: 'map' }));
      this.map?.remove();
      releaseCachedMapData();
    });
  }

  protected showAll(): void {
    this.store.dispatch(MapActions.allShown({ eagleIds: [...this.listed()] }));
  }

  protected hideAll(): void {
    this.store.dispatch(MapActions.allHidden());
  }

  protected fit(): void {
    const features = this.features();
    if (!this.map || features.length === 0) {
      return;
    }
    const bounds = new LngLatBounds();
    for (const { longitude, latitude } of features) bounds.extend([longitude, latitude]);
    this.map.fitBounds(bounds, { padding: 40, maxZoom: 12, duration: 300 });
  }

  private createMap(): void {
    const map = new MapLibreMap({
      container: this.canvas().nativeElement,
      style: resolveMapStyle(),
      center: [35, 31.5],
      zoom: 6,
      attributionControl: false,
    });
    this.map = map;
    map.on('error', (event) => {
      this.failed.set(event.error?.message ?? 'map error');
    });
    map.on('load', () => {
      map.addSource(SOURCE, { type: 'geojson', data: mapFeaturesToGeoJson(this.features()) });
      map.addLayer({
        id: SOURCE,
        type: 'circle',
        source: SOURCE,
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 3, 12, 7],
          'circle-color': HUNT_COLOR,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1,
        },
      });
      map.on('click', (event) => {
        const eagleId = map.queryRenderedFeatures(event.point, { layers: [SOURCE] })[0]?.properties?.[
          'eagleId'
        ];
        this.selectionChanged.emit({
          eagleId: typeof eagleId === 'string' ? eagleId : null,
          toggle: event.originalEvent.ctrlKey || event.originalEvent.metaKey,
        });
      });
      map.on('mouseenter', SOURCE, () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', SOURCE, () => (map.getCanvas().style.cursor = ''));
      this.ready.set(true);
    });
  }
}

function mapFeaturesToGeoJson(features: readonly MapFeature[]): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: features.map(({ eagleId, longitude, latitude, huntStatus }) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [longitude, latitude] },
      properties: { eagleId, huntStatus },
    })),
  };
}

/** A configured style, or a self-contained one: a plain background with a one-degree graticule. */
function resolveMapStyle(): string | StyleSpecification {
  // A base-map style URL makes the browser fetch tiles from that host: honoured in development only.
  const configured = isDevMode() ? new URLSearchParams(location.search).get('mapStyle') : null;
  if (configured && /^https?:\/\//.test(configured)) {
    return configured;
  }
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const lines: Feature<LineString>[] = [];
  for (let longitude = -180; longitude <= 180; longitude += 1) {
    lines.push(
      graticuleLineFeature([
        [longitude, -85],
        [longitude, 85],
      ]),
    );
  }
  for (let latitude = -85; latitude <= 85; latitude += 1) {
    lines.push(
      graticuleLineFeature([
        [-180, latitude],
        [180, latitude],
      ]),
    );
  }
  return {
    version: 8,
    sources: { graticule: { type: 'geojson', data: { type: 'FeatureCollection', features: lines } } },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': dark ? '#1b2126' : '#e8edf0' } },
      {
        id: 'graticule',
        type: 'line',
        source: 'graticule',
        paint: { 'line-color': dark ? '#2c353c' : '#d0d8dd', 'line-width': 1 },
      },
    ],
  };
}

function graticuleLineFeature(coordinates: Position[]): Feature<LineString> {
  return { type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: {} };
}
