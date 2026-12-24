import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { CachedEagleView } from '@herd/client';

@Component({
  selector: 'herd-board-item',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.card]': "mode() === 'cards'", '[attr.data-eagle-id]': 'eagleId()', role: 'gridcell' },
  template: `
    <button
      type="button"
      class="eye"
      [class.open]="shown()"
      (click)="eyeToggled.emit()"
      [attr.aria-pressed]="shown()"
      [attr.aria-label]="'Show ' + eagleId() + ' on the map'"
    >
      ◉
    </button>
    <button
      type="button"
      class="item"
      data-primary
      [class.selected]="selected()"
      [class.stale]="data()?.stale"
      [attr.aria-pressed]="selected()"
      (click)="picked.emit($event)"
      (dblclick)="opened.emit()"
      (contextmenu)="context($event)"
    >
      <strong>{{ mode() === 'table' ? text('mooseCode') || eagleId() : eagleId() }}</strong>
      @if (missing()) {
        <span role="status">Not found</span>
      } @else if (data()?.failed) {
        <span role="status">Refresh failed</span>
      } @else if (!data()) {
        <span class="muted">Loading…</span>
      } @else if (mode() === 'cards') {
        <span><em>Fox</em>{{ text('foxName') || '—' }}</span>
        <span><em>Otter</em>{{ text('otterName') || '—' }}</span>
        <span><em>Essence</em>{{ text('mooseEssence') || '—' }}</span>
        <span class="step"
          >Step {{ text('trailStepNumber') || '—' }}{{ data()?.stale ? ' · updating…' : '' }}</span
        >
      } @else {
        <span>{{ text('huntStatus') }}</span><span>{{ text('groveRank') }}</span
        ><span>{{ text('foxName') }}</span>
      }
    </button>
    <button
      type="button"
      class="detail"
      (click)="opened.emit()"
      [attr.aria-label]="'Open details for ' + eagleId()"
    >
      ↗
    </button>
  `,
  styles: `
    :host {
      display: flex;
      min-width: 0;
      height: 100%;
      box-sizing: border-box;
      position: relative;
    }
    :host.card {
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--bg);
      overflow: hidden;
      transition: border-color 0.12s;
    }
    :host.card:hover {
      border-color: var(--accent);
    }
    em {
      display: inline-block;
      width: 4.2em;
      font-style: normal;
      color: var(--muted);
      font-size: 12px;
    }
    .step {
      align-self: flex-start;
      padding: 1px 9px;
      border-radius: 999px;
      background: var(--chip);
      color: var(--muted);
      font-size: 12px;
    }
    button {
      color: inherit;
      font: inherit;
      cursor: pointer;
      border: 0;
      border-radius: 0;
      background: none;
    }
    .item {
      display: flex;
      flex: 1;
      min-width: 0;
      align-items: center;
      gap: 10px;
      text-align: left;
      padding: 4px 8px;
    }
    .item > * {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .item strong {
      flex: 2;
    }
    .item span {
      flex: 1;
    }
    .item span:last-child {
      flex: 2;
    }
    :host.card .item {
      flex-direction: column;
      align-items: stretch;
      gap: 4px;
      padding: 12px 28px 12px 6px;
      overflow: auto;
    }
    :host.card .item > * {
      flex: none;
    }
    .selected {
      background: var(--selected);
      box-shadow: inset 0 0 0 2px var(--accent);
    }
    .stale {
      opacity: 0.65;
    }
    .muted {
      color: var(--muted);
      font-size: 12px;
    }
    .eye {
      color: var(--muted);
      padding: 0 7px;
      opacity: 0.4;
    }
    .eye.open {
      color: var(--accent);
      opacity: 1;
    }
    .detail {
      color: var(--muted);
      padding: 4px 8px;
    }
    :host.card .detail {
      position: absolute;
      right: 0;
      top: 0;
    }
    button:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: -2px;
    }
  `,
})
export class BoardItemComponent {
  readonly eagleId = input.required<string>();
  readonly mode = input<'cards' | 'table'>('cards');
  readonly data = input<CachedEagleView>();
  readonly selected = input(false);
  readonly shown = input(false);
  readonly missing = input(false);
  readonly picked = output<MouseEvent>();
  readonly opened = output<void>();
  readonly eyeToggled = output<void>();
  readonly contextRequested = output<void>();
  protected text(key: string): string {
    const value = this.data()?.data[key];
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  }
  protected context(event: MouseEvent): void {
    event.preventDefault();
    this.contextRequested.emit();
  }
}
