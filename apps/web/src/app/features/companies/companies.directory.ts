import { type Directory } from '../directory/directory';

export const COMPANIES_DIRECTORY: Directory = {
  api: '/api/v1/companies',
  feature: 'companies-import',
  permissions: { import: 'companies:import', assign: 'companies:assign', update: 'companies:update', delete: 'companies:delete' },
  keys: { name: 'companyName', detail: 'sector', ids: 'companyIds', matchId: 'matchCompanyId', record: 'company' },
  fields: [
    { key: 'companyName', label: 'اسم الشركة', required: true, names: ['اسم الشركة', 'الشركة', 'company name', 'company', 'name', 'الاسم'] },
    { key: 'country', label: 'الدولة', required: true, names: ['الدولة', 'البلد', 'country'] },
    { key: 'sector', label: 'القطاع', required: false, names: ['القطاع', 'النشاط', 'المجال', 'sector', 'industry'] },
    { key: 'whatsapp', label: 'واتساب', required: false, names: ['واتساب', 'رقم واتساب', 'whatsapp', 'الجوال', 'الهاتف', 'رقم الهاتف', 'mobile', 'phone'] },
    { key: 'email', label: 'البريد الإلكتروني', required: false, names: ['البريد الإلكتروني', 'البريد', 'الإيميل', 'email', 'e-mail'] },
    { key: 'notes', label: 'ملاحظات', required: false, names: ['ملاحظات', 'ملاحظة', 'notes', 'note'] }
  ],
  columnsProblem: mapping => mapping['companyName'] === undefined || mapping['country'] === undefined ? 'اختر عمود اسم الشركة وعمود الدولة.' : '',
  text: {
    title: 'الشركات', subtitle: 'شركات تنوي التواصل معها', unit: 'شركة', listLabel: 'قائمة الشركات', pagesLabel: 'صفحات الشركات',
    bulkLabel: 'إجراءات الشركات المحددة', mine: 'مسندة لي', unassigned: 'غير مسندة', noOwner: 'غير مسندة',
    none: 'لا توجد شركات بعد', noneFiltered: 'لا توجد شركات بهذه التصفية', noneAvailable: 'ستظهر هنا الشركات المتاحة لك.',
    loading: 'جارٍ تحميل الشركات…', disabled: 'ميزة الشركات غير مفعّلة لحسابك. تواصل مع مسؤول النظام.',
    noAccounts: 'لا تملك صلاحية عرض أرقام واتساب المطلوبة لفتح الشركات.', openFailed: 'تعذر فتح الشركات. تحقق من الاتصال ثم أعد تحميل الصفحة.',
    loadFailed: 'تعذر تحميل الشركات؛ تحقق من صلاحية رقم واتساب ثم أعد المحاولة.', listFailed: 'تعذر تحميل الشركات. تحقق من الاتصال ثم أعد المحاولة.',
    deleteChanged: 'تغيّرت قائمة الشركات، ولم يُحذف شيء. راجع القائمة ثم حدد من جديد.', deleteDenied: 'ليس لديك صلاحية حذف الشركات على هذا الرقم.',
    deletedNotRefreshed: 'حُذفت الشركات، لكن تعذر تحديث القائمة. اضغط تحديث.', deleteOne: name => `ستُحذف «${name}» نهائيًا`, deletedOne: name => `حُذفت «${name}».`,
    deleteQuestion: count => `سيُحذف نهائيًا عدد ${count} من الشركات`,
    previewFailed: 'تعذرت معاينة الملف. تأكد من تعيين عمود اسم الشركة والدولة وعدم تكرار الأعمدة.',
    noOwners: 'لا يوجد موظف يملك صلاحية الشركات على هذا الرقم.', importTitle: 'استيراد شركات من ملف', importOwners: 'من سيتابع هذه الشركات؟',
    importShared: 'ستوزّع الشركات عليهم بالتناوب.', importCountry: 'إسناد شركات دولة محددة فقط',
    importReview: 'تشبه شركات محفوظة أو صفوفًا أخرى في الملف. لن تُستورد ما لم تغيّر القرار.',
    importNeeds: 'يجب أن يحتوي على اسم الشركة والدولة.', createSeparate: 'إضافة كشركة منفصلة', imported: 'أُسندت'
  }
};
