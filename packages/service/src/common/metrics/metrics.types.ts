type GaugeValueSetter<LabelName extends string> = (labels: Record<LabelName, string>, value: number) => void;

export type GaugeCollectCallback<LabelName extends string> = (
  setGaugeValue: GaugeValueSetter<LabelName>,
) => void;
