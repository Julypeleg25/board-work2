/** Demo map/board interaction; production map integration keeps its own agreed adapter contract. */
export interface MapSelectionIntent {
  eagleId: string | null;
  toggle: boolean;
}
