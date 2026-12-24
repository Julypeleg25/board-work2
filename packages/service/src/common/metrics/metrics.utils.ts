import { Gauge } from 'prom-client';
import { metricsRegistry } from './metrics.registry';

export const registerGaugeWithCollector = <LabelName extends string>(
  name: string,
  help: string,
  labelNames: readonly LabelName[],
  collectGaugeValues: (setGaugeValue: (labels: Record<LabelName, string>, value: number) => void) => void,
): void => {
  new Gauge({
    name,
    help,
    labelNames,
    registers: [metricsRegistry],
    collect() {
      this.reset();

      collectGaugeValues((labels, value) => {
        this.set(labels, value);
      });
    },
  });
};
