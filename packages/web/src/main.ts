import { bootstrapApplication } from '@angular/platform-browser';
import { AppComponent } from './app/app.component';
import { createAppConfig } from './app/app.config';

try {
  bootstrapApplication(AppComponent, createAppConfig()).catch((error) => console.error(error));
} catch (error) {
  document.body.textContent = error instanceof Error ? error.message : String(error);
}
