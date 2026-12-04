export interface IncrementalBoardOptions {
  /** Also runs the full board statement in every fetch's snapshot and compares the two results. */
  readonly isShadowCheckEnabled: boolean;
}
