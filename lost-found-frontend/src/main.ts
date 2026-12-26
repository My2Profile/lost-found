import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { isAuthReturnFrame } from './app/core/auth/sign-in-error';

if (isAuthReturnFrame()) {
  // A sign-in frame or popup: pass Microsoft's answer to the app and don't start a second one.
  import('@azure/msal-browser/redirect-bridge')
    .then((bridge) => bridge.broadcastResponseToMainFrame())
    .catch((err) => console.error(err));
} else {
  bootstrapApplication(App, appConfig).catch((err) => console.error(err));
}
