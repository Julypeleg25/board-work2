import { z } from 'zod';
import { HerdEnvironment, HerdMode } from './herd-environment.constants';

export const herdEnvironmentSchema = z.union([z.enum(HerdEnvironment), z.enum(HerdMode)]);
