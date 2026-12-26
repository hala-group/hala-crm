import { ChangeDetectionStrategy, Component, inject, input, model } from '@angular/core';
import { type CompanyAssigneeView } from '@hala/shared';
import { DIRECTORY } from './directory';

@Component({
  selector: 'hala-owner-picker',
  template: `
    <div class="owners" role="group" [attr.aria-label]="label()">
      @for (owner of owners(); track owner._id) {
        <label [class.on]="selected().includes(owner._id)">
          <input type="checkbox" [checked]="selected().includes(owner._id)" (change)="toggle(owner._id)" />{{ owner.name }}
        </label>
      } @empty { <p>{{ directory.text.noOwners }}</p> }
    </div>
  `,
  styles: [`
    .owners { display: flex; flex-wrap: wrap; gap: .5rem; max-height: 9rem; overflow-y: auto; }
    label { display: inline-flex; align-items: center; gap: .45rem; min-height: 2.5rem; box-sizing: border-box; padding: .3rem .8rem; border: 1px solid #d3dfda; border-radius: .6rem; background: #fff; color: #28564a; font-size: .9rem; cursor: pointer; }
    label.on { border-color: #0d7664; background: #e3f1eb; color: #005c4b; font-weight: 600; }
    input { width: 1.05rem; height: 1.05rem; margin: 0; }
    p { margin: 0; color: #60736c; font-size: .88rem; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class OwnerPickerComponent {
  readonly directory = inject(DIRECTORY);
  readonly owners = input.required<CompanyAssigneeView[]>();
  readonly label = input.required<string>();
  readonly selected = model.required<string[]>();

  /** Keeps the displayed order, because records are shared out in that order. */
  toggle(id: string): void {
    const chosen = this.selected();
    this.selected.set(this.owners().map(owner => owner._id)
      .filter(owner => owner === id ? !chosen.includes(id) : chosen.includes(owner)));
  }
}
