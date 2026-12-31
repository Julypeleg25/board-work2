import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Action, provideStore, Store } from '@ngrx/store';
import { BoardsActions, HERD_BOARD_CONFIG } from '@herd/client';
import { CharacterType } from '@herd/models';
import { LauncherComponent } from './launcher.component';

async function render() {
  TestBed.configureTestingModule({
    imports: [LauncherComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideStore(),
      {
        provide: HERD_BOARD_CONFIG,
        useValue: { url: 'ws://test/graphql', characterType: CharacterType.EMPLOYMENT },
      },
    ],
  });
  const store = TestBed.inject(Store);
  const dispatched: Action[] = [];
  const original = store.dispatch.bind(store);
  store.dispatch = ((action: Action) => {
    dispatched.push(action);
    return original(action);
  }) as typeof store.dispatch;
  const fixture = TestBed.createComponent(LauncherComponent);
  await fixture.whenStable();
  return { fixture, dispatched, element: fixture.nativeElement as HTMLElement };
}

describe('LauncherComponent', () => {
  it('cannot open a board without ids (WEB-10)', async () => {
    const { element } = await render();
    const submit = element.querySelector<HTMLButtonElement>('button[type=submit]')!;
    expect(submit.disabled).toBe(true);
  });

  it('opens a board with distinct ids and a numeric limit (WEB-09)', async () => {
    const { fixture, element, dispatched } = await render();
    const ids = element.querySelector<HTMLInputElement>('input')!;
    ids.value = 'w1, w2 w1';
    ids.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    element.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    const opened = dispatched.find((a) => a.type === BoardsActions.boardOpened.type) as ReturnType<
      typeof BoardsActions.boardOpened
    >;
    expect(opened.query.selection).toEqual({ wolfIds: ['w1', 'w2'] });
    expect(opened.query.characterType).toBe(CharacterType.EMPLOYMENT);
    expect(opened.query.limit).toBe(10000);
    expect(opened.rootLabel).toBe('Wolves: w1, w2');
    element.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    const idsOpened = dispatched
      .filter((action) => action.type === BoardsActions.boardOpened.type)
      .map((action) => (action as ReturnType<typeof BoardsActions.boardOpened>).boardId);
    expect(new Set(idsOpened).size).toBe(2);
  });
});
