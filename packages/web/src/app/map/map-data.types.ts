export interface MapLocationData extends Record<string, unknown> {
  longitude: number;
  latitude: number;
}

export interface MapFeature {
  eagleId: string;
  longitude: number;
  latitude: number;
  huntStatus: string | null;
}
