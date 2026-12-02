import { JsonPipe } from '@angular/common';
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

/** The CARD view of one eagle. It is the `card` viewport, so the tab fetches and watches that one card. */
@Component({
  selector: 'herd-card',
  imports: [JsonPipe],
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
  protected readonly missing = toSignal(
    toObservable(this.eagleId).pipe(switchMap((id) => this.store.select(selectIsEagleMissing('CARD', id)))),
    { initialValue: false },
  );

  constructor() {
    // Tells the store which card is shown, so the tab fetches and watches it.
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
