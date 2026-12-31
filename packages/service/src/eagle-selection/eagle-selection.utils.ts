import type { EagleSelection } from '@herd/models';

export const hasSelectedIds = (selection: EagleSelection): boolean =>
  Boolean(
    selection.foxIds?.length ||
    selection.owlIds?.length ||
    selection.boarIds?.length ||
    selection.presetIds?.length ||
    selection.wolfIds?.length ||
    selection.hawkIds?.length ||
    selection.eagleIds?.length ||
    selection.elephantIds?.length,
  );
