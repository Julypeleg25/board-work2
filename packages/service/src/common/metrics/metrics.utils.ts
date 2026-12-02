import { Gauge } from 'prom-client';
import { metricsRegistry } from './metrics.registry';
import type { GaugeCollector } from './metrics.types';

export const registerCollectedGauge = <LabelName extends string>(
  name: string,
  help: string,
  labelNames: readonly LabelName[],
  collectValues: GaugeCollector<LabelName>,
): void => {
  new Gauge({
    name,
    help,
    labelNames,
    registers: [metricsRegistry],
    collect() {
      if (labelNames.length === 0) {
        this.set(Number.NaN);
      } else {
        this.reset();
      }

      collectValues((labels, value) => {
        this.set(labels, value);
      });
    },
  });
};
