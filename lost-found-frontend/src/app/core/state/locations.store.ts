import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { ItemsApiService } from '../api/items-api.service';
import { AuthService } from '../auth/auth.service';
import { PLACES } from '../models/models';

/** The buildings to choose from: GET /api/locations, with the built-in list as fallback. */
@Injectable({ providedIn: 'root' })
export class LocationsStore {
  private readonly api = inject(ItemsApiService);
  private readonly auth = inject(AuthService);
  private loaded = false;

  private readonly list = signal<readonly string[]>(PLACES);
  readonly buildings = this.list.asReadonly();

  constructor() {
    effect(() => {
      if (!this.auth.currentUser()) return;
      untracked(() => {
        if (this.loaded) return;
        this.loaded = true;
        this.api.locations().subscribe({
          next: (res) => {
            if (res.buildings?.length) this.list.set(res.buildings);
          },
          error: () => (this.loaded = false),
        });
      });
    });
  }
}
