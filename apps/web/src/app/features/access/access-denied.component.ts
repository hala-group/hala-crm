import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'hala-access-denied',
  imports: [RouterLink],
  template: `
    <section class="access-denied" dir="rtl" aria-labelledby="access-title">
      <div class="icon" aria-hidden="true">🔒</div>
      <h1 id="access-title">لا تملك صلاحية فتح هذه الصفحة</h1>
      <p>هذه الصفحة غير متاحة لدورك أو لم تُفعّل لحسابك بعد. تواصل مع مدير النظام إذا كنت تحتاجها. يمكنك متابعة محادثات الأرقام المعيّنة لك من صندوق المحادثات.</p>
      <div class="actions">
        <a routerLink="/inbox">فتح المحادثات</a>
        <a routerLink="/dashboard">العودة إلى لوحة البداية</a>
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; padding: clamp(1rem, 4vw, 3rem); }
    .access-denied { max-width: 42rem; margin: 4vh auto; padding: clamp(1.5rem, 4vw, 2.5rem); border: 1px solid #d7e5df; border-radius: 1.25rem; background: #fff; color: #19342e; text-align: center; box-shadow: 0 10px 32px #123e3510; }
    .icon { display: grid; place-items: center; width: 3.5rem; height: 3.5rem; margin: 0 auto 1rem; border-radius: 1rem; background: #edf6f2; font-size: 1.5rem; }
    h1 { margin: 0 0 .75rem; font-size: clamp(1.35rem, 4vw, 1.8rem); }
    p { margin: 0; color: #557069; line-height: 1.7; }
    .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: .75rem; margin-block-start: 1.5rem; }
    a { padding: .7rem 1rem; border: 1px solid #c9ddd5; border-radius: .7rem; color: #125c4a; text-decoration: none; font-weight: 600; }
    a:first-child { border-color: #087f68; background: #087f68; color: #fff; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AccessDeniedComponent {}
