import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ApiError } from '../../core/api/api-error.interceptor';
import { FORM_FIELD_FROM_API } from '../../core/api/items-api.mapper';
import { AuthService } from '../../core/auth/auth.service';
import {
  CATEGORIES,
  Category,
  HELD_OPTIONS,
  Item,
  Place,
  ROOM_MAX_LENGTH,
  ROOM_PATTERN,
} from '../../core/models/models';
import { AlertsStore } from '../../core/state/alerts.store';
import { ItemsStore } from '../../core/state/items.store';
import { LocationsStore } from '../../core/state/locations.store';
import { ToastService } from '../../core/ui/toast.service';
import { resizeImage, toLocalInputValue } from '../../core/util/image';
import { Photo } from '../../shared/ui/photo';
import { SegmentOption, Segmented } from '../../shared/ui/segmented';
import { TagCard } from '../../shared/ui/tag-card';

/** The API stores one photo per item, so the form must not accept more. */
const MAX_PHOTOS = 1;

/** Same limits as the backend's CreateFoundItemRequest ([StringLength]). */
export const LIMITS = { title: 150, description: 1024, room: ROOM_MAX_LENGTH } as const;

/** Custom validator: a date-time in the future is invalid (the API rejects it too). */
export function notInFuture(control: AbstractControl<string>): ValidationErrors | null {
  const value = control.value ? new Date(control.value).getTime() : NaN;
  // The API allows the device clock to be 2 minutes off.
  return value > Date.now() + 2 * 60_000 ? { future: true } : null;
}

/**
 * Post a found item (D3 modal on desktop, M5 full screen on mobile).
 *
 * Typed reactive form: `fb.nonNullable.group` infers the value type from the
 * initial values, so `form.getRawValue().category` is typed `'' | Category`.
 */
@Component({
  selector: 'app-post-item',
  imports: [ReactiveFormsModule, TagCard, Segmented, Photo],
  templateUrl: './post-item.html',
  styleUrl: './post-item.scss',
  host: { '(document:keydown.escape)': 'close()' },
})
export class PostItem {
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly itemsStore = inject(ItemsStore);
  private readonly alerts = inject(AlertsStore);
  private readonly auth = inject(AuthService);

  protected readonly categories = CATEGORIES;
  protected readonly places = inject(LocationsStore).buildings;
  private readonly toasts = inject(ToastService);
  protected readonly limits = LIMITS;
  protected readonly heldOptions: readonly SegmentOption<string>[] = HELD_OPTIONS.map((h) => ({
    value: h,
    label: h === 'With finder' ? 'With me' : h,
  }));

  protected readonly form = this.fb.group({
    title: [
      '',
      // Spaces only is empty: the API trims the name.
      [Validators.required, Validators.pattern(/\S/), Validators.maxLength(LIMITS.title)],
    ],
    category: ['' as Category | '', Validators.required],
    foundAt: [toLocalInputValue(new Date()), [Validators.required, notInFuture]],
    place: ['' as Place | '', Validators.required],
    placeDetail: [
      '',
      [Validators.required, Validators.maxLength(LIMITS.room), Validators.pattern(ROOM_PATTERN)],
    ],
    description: ['', Validators.maxLength(LIMITS.description)],
    held: ['With finder'],
  });

  protected readonly photos = signal<string[]>([]);
  protected readonly maxPhotos = MAX_PHOTOS;
  protected readonly submitted = signal(false);
  protected readonly posting = signal(false);
  /** Error not tied to one field (network, 500, ...). */
  protected readonly formError = signal('');

  /** Form value as a signal, so the preview can be a plain computed(). */
  private readonly value = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });
  private readonly status = toSignal(this.form.statusChanges, { initialValue: this.form.status });
  protected readonly canPost = computed(() => this.status() === 'VALID' && !this.posting());

  protected readonly preview = computed<Item>(() => {
    const v = { ...this.form.getRawValue(), ...this.value() };
    return {
      no: this.itemsStore.nextNo(),
      title: v.title?.trim() ?? '',
      category: (v.category || 'Other') as Category,
      place: (v.place || 'Main building') as Place,
      placeDetail: v.placeDetail?.trim() || undefined,
      held: v.held ?? 'With finder',
      foundAt: new Date().toISOString(),
      description: v.description ?? '',
      photos: this.photos(),
      photoCaption: 'photo',
      finderId: this.auth.currentUser()?.id ?? '',
      status: 'open',
    };
  });

  /** "3 saved searches match. They'll be notified." Asked from the server as you type. */
  protected readonly matchCount = signal(0);

  private readonly countMatches = effect((onCleanup) => {
    const v = this.value();
    // Only ask once the category, building and room are all valid.
    if (!v.category || !v.place || !ROOM_PATTERN.test(v.placeDetail?.trim() ?? '')) {
      this.matchCount.set(0);
      return;
    }
    const draft = untracked(() => this.preview());
    let cancelled = false;
    const timer = setTimeout(async () => {
      const count = await this.alerts.countMatches(draft);
      if (!cancelled) this.matchCount.set(count);
    }, 400);
    onCleanup(() => {
      cancelled = true;
      clearTimeout(timer);
    });
  });

  protected pickCategory(category: Category): void {
    this.form.controls.category.setValue(category);
  }

  protected async addPhotos(input: HTMLInputElement): Promise<void> {
    const files = Array.from(input.files ?? []).slice(0, MAX_PHOTOS - this.photos().length);
    input.value = '';
    this.formError.set('');
    try {
      const urls = await Promise.all(files.map((f) => resizeImage(f)));
      this.photos.update((current) => [...current, ...urls].slice(0, MAX_PHOTOS));
    } catch {
      // e.g. a HEIC file in a browser that can't decode it
      this.formError.set("Couldn't read that photo. Use a JPEG or PNG.");
    }
  }

  protected removePhoto(index: number): void {
    this.photos.update((current) => current.filter((_, i) => i !== index));
  }

  protected showError(name: 'title' | 'category' | 'foundAt' | 'place' | 'placeDetail'): boolean {
    const control = this.form.controls[name];
    return control.invalid && (control.touched || this.submitted());
  }

  /** Message the API sent for this field (400 ValidationProblem), if any. */
  protected serverError(name: 'title' | 'category' | 'foundAt' | 'place' | 'description'): string {
    const errors = this.form.controls[name].errors;
    return typeof errors?.['server'] === 'string' ? errors['server'] : '';
  }

  protected async submit(): Promise<void> {
    this.submitted.set(true);
    this.formError.set('');
    if (this.form.invalid || this.posting()) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    this.posting.set(true);
    try {
      const { item, photoFailed } = await this.itemsStore.post({
        title: v.title.trim(),
        category: v.category as Category,
        place: v.place as Place,
        placeDetail: v.placeDetail.trim() || undefined,
        held: v.held,
        foundAt: new Date(v.foundAt).toISOString(),
        description: v.description.trim(),
        photos: this.photos(),
      });
      if (photoFailed) {
        this.toasts.error('Your post was published, but the photo could not be uploaded.');
      }
      // The item is saved. If the page can't open (e.g. the site was just updated
      // and old files are gone), load it fresh instead of showing "could not post".
      const opened = await this.router.navigate(['/item', item.no]).catch(() => false);
      if (!opened) window.location.assign(`/item/${item.no}`);
    } catch (error) {
      this.showServerErrors(error);
    } finally {
      this.posting.set(false);
    }
  }

  /** Put the API's validation messages next to the matching fields. */
  private showServerErrors(error: unknown): void {
    if (!(error instanceof ApiError)) {
      this.formError.set('Could not post the item. Please try again.');
      return;
    }
    let placed = false;
    for (const [apiField, messages] of Object.entries(error.fieldErrors)) {
      const name = FORM_FIELD_FROM_API[apiField.replace(/^\$\./, '').toLowerCase()];
      const control = name ? this.form.controls[name] : undefined;
      if (control && messages.length) {
        control.setErrors({ ...control.errors, server: messages[0] });
        control.markAsTouched();
        placed = true;
      }
    }
    if (!placed) this.formError.set(error.message);
  }

  protected close(): void {
    // Back to Browse, keeping its filters.
    this.router.navigate(['..'], { relativeTo: this.route, queryParamsHandling: 'preserve' });
  }
}
