import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Store } from '@ngrx/store';
import { type GroupOption, HerdEnvironment, SortDirection, SortOption } from '@herd/contract';
import {
  boardLabel,
  BoardsActions,
  buildBoardQuery,
  SELECTION_LABELS,
  SELECTION_KINDS,
  SelectionKind,
} from '@herd/client';
import { GROUP_OPTION_LABELS, GROUP_OPTIONS, HERD_ENVIRONMENTS, SORT_OPTION_LABELS, SORT_OPTIONS } from '../query-options';

/** Opens a board from a selection, grouping and sort. */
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
    const query = buildBoardQuery(value);
    if (!query) {
      this.form.controls.ids.markAsTouched();
      return;
    }
    this.store.dispatch(
      BoardsActions.boardOpened({ boardId: crypto.randomUUID(), rootLabel: boardLabel(value), query }),
    );
  }
}
