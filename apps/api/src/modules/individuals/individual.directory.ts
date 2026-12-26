import { type DirectoryDefinition } from '../directory/directory.definition.js';

export const INDIVIDUAL_DIRECTORY: DirectoryDefinition = {
  subject: 'Individual', batchSubject: 'IndividualImportBatch', feature: 'individuals-import',
  readPermissions: ['individuals:read', 'individuals:read_all'], auditPrefix: 'individual',
  nameKey: 'fullName', detailKey: 'service', idKey: 'individualId', matchKey: 'matchIndividualId', viewKey: 'individual',
  auditNamesKey: 'individualNames', countryRequired: false,
  missingContact: 'يلزم رقم واتساب أو بريد إلكتروني',
  // Different people often share a name, so a name never marks a row as a duplicate.
  matchByNameAndCountry: false,
  fields: [
    { key: 'fullName', label: 'الاسم', max: 160, missing: 'الاسم مفقود' },
    { key: 'whatsapp', label: 'واتساب', max: 50 },
    { key: 'email', label: 'البريد', max: 254 },
    { key: 'country', label: 'الدولة', max: 100 },
    { key: 'service', label: 'الخدمة المطلوبة', max: 120 },
    { key: 'notes', label: 'الملاحظات', max: 1000 }
  ],
  text: {
    disabled: 'ميزة الأفراد غير مفعلة لهذا المستخدم',
    bulkLimit: 'الحد الأقصى 5000 فرد في العملية الواحدة؛ ضيّق نطاق التصفية',
    selectionMissing: 'بعض الأفراد المحددين غير موجودين أو غير متاحين',
    listChanged: 'تغيّرت قائمة الأفراد، ولم يُحذف شيء. راجع القائمة ثم حدد من جديد.',
    ambiguous: 'يوجد أكثر من فرد مطابق؛ اختر سجلًا للمراجعة أو تجاهل الصف',
    duplicate: 'الفرد موجود مسبقًا؛ راجع الفروق قبل التحديث',
    ownerNotAllowed: 'يجب أن يكون الموظف نشطًا ومخولًا برؤية سجلات الأفراد على رقم واتساب المحدد',
    repeatedMatch: 'لا يمكن تحديث الفرد نفسه من أكثر من صف في الدفعة؛ تجاهل الصف الزائد'
  }
};
