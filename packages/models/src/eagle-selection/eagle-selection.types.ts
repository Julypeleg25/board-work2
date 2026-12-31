import type { z } from 'zod';
import type { eagleSelectionQuerySchema, eagleSelectionSchema } from './eagle-selection.schemas';

export type EagleSelection = z.output<typeof eagleSelectionSchema>;

export type EagleSelectionQuery = z.output<typeof eagleSelectionQuerySchema>;
