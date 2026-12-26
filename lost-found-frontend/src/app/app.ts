import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Overlays } from './shared/ui/overlays';

/** Root component. Everything visible lives in routes (see app.routes.ts). */
@Component({
  selector: 'app-root',
  imports: [RouterOutlet, Overlays],
  template: '<router-outlet /><app-overlays />',
})
export class App {}
