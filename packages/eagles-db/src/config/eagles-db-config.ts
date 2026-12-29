import { eaglesDbEnvironmentSchema } from './eagles-db-config.schema';
import type { EaglesDbConfig } from './eagles-db-config.types';

export const loadEaglesDbConfig = (): EaglesDbConfig => {
  const parsedEnvironment = eaglesDbEnvironmentSchema.safeParse(process.env);

  if (!parsedEnvironment.success) {
    throw new Error(
      `Invalid configuration:\n- ${parsedEnvironment.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('\n- ')}`,
    );
  }

  return { port: parsedEnvironment.data.HERD_EAGLES_DB_PORT };
};
