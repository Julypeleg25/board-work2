import { Gauge } from 'prom-client';
import { metricsRegistry } from './metrics.registry';
import type { GaugeCollectCallback } from './metrics.types';

export const registerGaugeWithCollector = <LabelName extends string>(
  name: string,
  help: string,
  labelNames: readonly LabelName[],
  collectGaugeValues: GaugeCollectCallback<LabelName>,
): void => {
  new Gauge({
    name,
    help,
    labelNames,
    registers: [metricsRegistry],
    collect() {
      if (!labelNames.length) {
        this.set(Number.NaN);
      } else {
        this.reset();
      }

      collectGaugeValues((labels, value) => {
        this.set(labels, value);
      });
    },
  });
};
