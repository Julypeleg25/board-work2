import { Module } from '@nestjs/common';
import { SERVICE_SHUTDOWN_CONTROLLER, SERVICE_SHUTDOWN_SIGNAL } from '../common/shutdown.tokens';

@Module({
  providers: [
    {
      provide: SERVICE_SHUTDOWN_CONTROLLER,
      useFactory: () => new AbortController(),
    },
    {
      provide: SERVICE_SHUTDOWN_SIGNAL,
      inject: [SERVICE_SHUTDOWN_CONTROLLER],
      useFactory: (serviceShutdownController: AbortController) => serviceShutdownController.signal,
    },
  ],
  exports: [SERVICE_SHUTDOWN_CONTROLLER, SERVICE_SHUTDOWN_SIGNAL],
})
export class ShutdownModule {}
