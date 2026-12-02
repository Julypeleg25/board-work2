import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideStore, Store } from '@ngrx/store';
import { eagleAbsenceFeature, EagleViewsActions, eagleViewsFeature } from '@herd/client';
import { CardComponent } from './card.component';

async function render() {
  TestBed.configureTestingModule({
    imports: [CardComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideStore({
        [eagleViewsFeature.name]: eagleViewsFeature.reducer,
        [eagleAbsenceFeature.name]: eagleAbsenceFeature.reducer,
      }),
    ],
  });
  const store = TestBed.inject(Store);
  const fixture = TestBed.createComponent(CardComponent);
  fixture.componentRef.setInput('eagleId', 'e1');
  await fixture.whenStable();
  return { fixture, store, element: fixture.nativeElement as HTMLElement };
}

describe('CardComponent', () => {
  it('shows the card data once it arrives', async () => {
    const { fixture, store, element } = await render();
    expect(element.textContent).toContain('Loading');
    store.dispatch(
      EagleViewsActions.viewsReceived({
        views: [{ eagleId: 'e1', view: 'CARD', token: 't', data: { foxName: 'Den' } }],
      }),
    );
    await fixture.whenStable();
    expect(element.textContent).toContain('Den');
  });

  it('says so when the eagle does not exist, instead of loading forever (WEB-05)', async () => {
    const { fixture, store, element } = await render();
    store.dispatch(EagleViewsActions.viewsMissing({ view: 'CARD', eagleIds: ['e1'] }));
    await fixture.whenStable();
    expect(element.textContent).toContain('no longer exists');
  });
});
