export interface RealityConfig {
  readonly reality: string;
  readonly primaryUrl: string;
}

export interface EaglesDbConfig {
  readonly realities: readonly RealityConfig[];
  readonly drainIntervalMs: number;
  readonly port: number;
}
