export type GaugeCollector<LabelName extends string> = (
  setValue: (
    labels: Record<LabelName, string>,
    value: number,
  ) => void,
) => void;
