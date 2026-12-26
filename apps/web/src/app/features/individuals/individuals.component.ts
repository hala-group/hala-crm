import { ChangeDetectionStrategy, Component } from '@angular/core';
import { DIRECTORY } from '../directory/directory';
import { DirectoryComponent } from '../directory/directory.component';
import { DirectoryStore } from '../directory/directory.store';
import { INDIVIDUALS_DIRECTORY } from './individuals.directory';

@Component({
  selector: 'hala-individuals',
  imports: [DirectoryComponent],
  template: '<hala-directory />',
  providers: [{ provide: DIRECTORY, useValue: INDIVIDUALS_DIRECTORY }, DirectoryStore],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class IndividualsComponent {}
