import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Store } from '@ngrx/store';
import { type GroupOption, HerdEnvironment, SortDirection, SortOption } from '@herd/models';
import {
  type BoardForm,
  boardLabel,
  BoardsActions,
  buildBoardQuery,
  SELECTION_LABELS,
  SELECTION_KINDS,
  SelectionKind,
} from '@herd/client';
import { EXAMPLE_BOARDS, type ExampleBoard } from './example-boards';
import {
  GROUP_OPTION_LABELS,
  GROUP_OPTIONS,
  HERD_ENVIRONMENTS,
  SORT_OPTION_LABELS,
  SORT_OPTIONS,
} from '../query-options';

@Component({
  selector: 'herd-launcher',
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './launcher.component.html',
  styleUrl: './launcher.component.css',
})
export class LauncherComponent {
  protected readonly groupLabels = GROUP_OPTION_LABELS;
  protected readonly sortLabels = SORT_OPTION_LABELS;
  protected readonly selectionLabels = SELECTION_LABELS;
  protected readonly herdEnvironments = HERD_ENVIRONMENTS;
  protected readonly kinds = SELECTION_KINDS;
  protected readonly groupOptions = GROUP_OPTIONS;
  protected readonly sortOptions = SORT_OPTIONS;
  protected readonly examples = EXAMPLE_BOARDS;
  private readonly store = inject(Store);
  private readonly formBuilder = inject(NonNullableFormBuilder);

  protected readonly form = this.formBuilder.group({
    herdEnvironment: this.formBuilder.control<HerdEnvironment>('LOCAL'),
    kind: this.formBuilder.control<SelectionKind>('wolfIds'),
    ids: ['', [Validators.required, Validators.pattern(/\S/)]],
    groupBy: this.formBuilder.control<GroupOption | ''>(''),
    sort: this.formBuilder.control<SortOption>('EAGLE_ID'),
    direction: this.formBuilder.control<SortDirection>('ASC'),
  });

  protected open(): void {
    const value = this.form.getRawValue();
    if (!this.openBoard(value, boardLabel(value))) this.form.controls.ids.markAsTouched();
  }

  protected openExample(example: ExampleBoard): void {
    this.openBoard(example.form, example.name);
  }

  private openBoard(form: BoardForm, rootLabel: string): boolean {
    const query = buildBoardQuery(form);
    if (!query) return false;

    this.store.dispatch(BoardsActions.boardOpened({ boardId: crypto.randomUUID(), rootLabel, query }));

    return true;
  }
}
