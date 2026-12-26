import { type DirectoryDefinition } from '../directory/directory.definition.js';

export const COMPANY_DIRECTORY: DirectoryDefinition = {
  subject: 'Company', batchSubject: 'CompanyImportBatch', feature: 'companies-import',
  readPermissions: ['companies:read', 'companies:read_all'], auditPrefix: 'company',
  nameKey: 'companyName', detailKey: 'sector', idKey: 'companyId', matchKey: 'matchCompanyId', viewKey: 'company',
  auditNamesKey: 'companyNames', countryRequired: true, matchByNameAndCountry: true,
  fields: [
    { key: 'companyName', label: 'اسم الشركة', max: 160, missing: 'اسم الشركة مفقود' },
    { key: 'country', label: 'الدولة', max: 100, missing: 'الدولة مفقودة' },
    { key: 'sector', label: 'القطاع', max: 120 },
    { key: 'whatsapp', label: 'واتساب', max: 50 },
    { key: 'email', label: 'البريد', max: 254 },
    { key: 'notes', label: 'الملاحظات', max: 1000 }
  ],
  text: {
    disabled: 'ميزة الشركات غير مفعلة لهذا المستخدم',
    bulkLimit: 'الحد الأقصى 5000 شركة في العملية الواحدة؛ ضيّق نطاق التصفية',
    selectionMissing: 'بعض الشركات المحددة غير موجودة أو غير متاحة',
    listChanged: 'تغيّرت قائمة الشركات، ولم يُحذف شيء. راجع القائمة ثم حدد من جديد.',
    ambiguous: 'توجد أكثر من شركة مطابقة؛ اختر سجلًا للمراجعة أو تجاهل الصف',
    duplicate: 'الشركة موجودة مسبقًا؛ راجع الفروق قبل التحديث',
    ownerNotAllowed: 'يجب أن يكون الموظف نشطًا ومخولًا برؤية سجلات الشركات على رقم واتساب المحدد',
    repeatedMatch: 'لا يمكن تحديث الشركة نفسها من أكثر من صف في الدفعة؛ تجاهل الصف الزائد'
  }
};
