import { ChangeDetectionStrategy, Component } from '@angular/core';
import { DIRECTORY } from '../directory/directory';
import { DirectoryComponent } from '../directory/directory.component';
import { DirectoryStore } from '../directory/directory.store';
import { COMPANIES_DIRECTORY } from './companies.directory';

@Component({
  selector: 'hala-companies',
  imports: [DirectoryComponent],
  template: '<hala-directory />',
  providers: [{ provide: DIRECTORY, useValue: COMPANIES_DIRECTORY }, DirectoryStore],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CompaniesComponent {}
