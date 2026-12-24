import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  untracked,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Store } from '@ngrx/store';
import { switchMap } from 'rxjs';
import {
  CachedEagleView,
  EagleViewsActions,
  eagleViewsFeature,
  selectIsEagleMissing,
  getCachedEagleView,
} from '@herd/client';

const toFieldLabel = (key: string): string => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();

  return words.charAt(0).toUpperCase() + words.slice(1);
};

const toFieldText = (value: unknown): string => {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.length ? value.map(toFieldText).join(', ') : 'None';
  if (typeof value === 'object') return JSON.stringify(value);

  return String(value);
};

@Component({
  selector: 'herd-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './card.component.html',
  styleUrl: './card.component.css',
})
export class CardComponent {
  readonly eagleId = input.required<string>();
  readonly closed = output<void>();
  private readonly store = inject(Store);
  private readonly cards = this.store.selectSignal(eagleViewsFeature.selectCARD);
  protected readonly card = computed((): CachedEagleView | undefined =>
    getCachedEagleView(this.cards(), this.eagleId()),
  );
  protected readonly fields = computed(() =>
    Object.entries(this.card()?.data ?? {})
      .filter(([, value]) => value !== null && value !== undefined && value !== '')
      .map(([key, value]) => ({ label: toFieldLabel(key), value: toFieldText(value) })),
  );
  protected readonly missing = toSignal(
    toObservable(this.eagleId).pipe(switchMap((id) => this.store.select(selectIsEagleMissing('CARD', id)))),
    { initialValue: false },
  );

  constructor() {
    effect(() => {
      const eagleIds = [this.eagleId()];
      untracked(() =>
        this.store.dispatch(
          EagleViewsActions.viewportChanged({ consumerId: 'card', view: 'CARD', eagleIds }),
        ),
      );
    });
    inject(DestroyRef).onDestroy(() =>
      this.store.dispatch(EagleViewsActions.viewportClosed({ consumerId: 'card' })),
    );
  }
}
