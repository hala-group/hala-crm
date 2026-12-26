import { type Directory } from '../directory/directory';

export const INDIVIDUALS_DIRECTORY: Directory = {
  api: '/api/v1/individuals',
  feature: 'individuals-import',
  permissions: { import: 'individuals:import', assign: 'individuals:assign', update: 'individuals:update', delete: 'individuals:delete' },
  keys: { name: 'fullName', detail: 'service', ids: 'individualIds', matchId: 'matchIndividualId', record: 'individual' },
  fields: [
    { key: 'fullName', label: 'الاسم', required: true, names: ['الاسم', 'الاسم الكامل', 'اسم العميل', 'العميل', 'full name', 'name', 'customer', 'client'] },
    { key: 'whatsapp', label: 'واتساب', required: false, names: ['واتساب', 'رقم واتساب', 'whatsapp', 'الجوال', 'رقم الجوال', 'الهاتف', 'رقم الهاتف', 'mobile', 'phone'] },
    { key: 'email', label: 'البريد الإلكتروني', required: false, names: ['البريد الإلكتروني', 'البريد', 'الإيميل', 'email', 'e-mail'] },
    { key: 'country', label: 'الدولة', required: false, names: ['الدولة', 'البلد', 'country'] },
    { key: 'service', label: 'الخدمة المطلوبة', required: false, names: ['الخدمة المطلوبة', 'الخدمة', 'نوع الخدمة', 'نوع التأشيرة', 'التأشيرة', 'service', 'visa type', 'visa'] },
    { key: 'notes', label: 'ملاحظات', required: false, names: ['ملاحظات', 'ملاحظة', 'notes', 'note'] }
  ],
  columnsProblem: mapping => mapping['fullName'] === undefined || (mapping['whatsapp'] === undefined && mapping['email'] === undefined)
    ? 'اختر عمود الاسم، وعمود واتساب أو البريد الإلكتروني.' : '',
  text: {
    title: 'الأفراد', subtitle: 'أفراد تنوي التواصل معهم', unit: 'فرد', listLabel: 'قائمة الأفراد', pagesLabel: 'صفحات الأفراد',
    bulkLabel: 'إجراءات الأفراد المحددين', mine: 'مسندون لي', unassigned: 'غير مسندين', noOwner: 'غير مسند',
    none: 'لا يوجد أفراد بعد', noneFiltered: 'لا يوجد أفراد بهذه التصفية', noneAvailable: 'سيظهر هنا الأفراد المتاحون لك.',
    loading: 'جارٍ تحميل الأفراد…', disabled: 'ميزة الأفراد غير مفعّلة لحسابك. تواصل مع مسؤول النظام.',
    noAccounts: 'لا تملك صلاحية عرض أرقام واتساب المطلوبة لفتح الأفراد.', openFailed: 'تعذر فتح الأفراد. تحقق من الاتصال ثم أعد تحميل الصفحة.',
    loadFailed: 'تعذر تحميل الأفراد؛ تحقق من صلاحية رقم واتساب ثم أعد المحاولة.', listFailed: 'تعذر تحميل الأفراد. تحقق من الاتصال ثم أعد المحاولة.',
    deleteChanged: 'تغيّرت قائمة الأفراد، ولم يُحذف شيء. راجع القائمة ثم حدد من جديد.', deleteDenied: 'ليس لديك صلاحية حذف الأفراد على هذا الرقم.',
    deletedNotRefreshed: 'حُذف الأفراد، لكن تعذر تحديث القائمة. اضغط تحديث.', deleteOne: name => `سيُحذف «${name}» نهائيًا`, deletedOne: name => `حُذف «${name}».`,
    deleteQuestion: count => `سيُحذف نهائيًا عدد ${count} من الأفراد`,
    previewFailed: 'تعذرت معاينة الملف. تأكد من تعيين عمود الاسم وعمود واتساب أو البريد وعدم تكرار الأعمدة.',
    noOwners: 'لا يوجد موظف يملك صلاحية الأفراد على هذا الرقم.', importTitle: 'استيراد أفراد من ملف', importOwners: 'من سيتابع هؤلاء الأفراد؟',
    importShared: 'سيوزّع الأفراد عليهم بالتناوب.', importCountry: 'إسناد أفراد دولة محددة فقط',
    importReview: 'يتكرر رقمهم أو بريدهم في سجل محفوظ أو صف آخر. لن يُستوردوا ما لم تغيّر القرار.',
    importNeeds: 'يجب أن يحتوي على الاسم ورقم واتساب أو بريد إلكتروني.', createSeparate: 'إضافة كفرد منفصل', imported: 'أُسند'
  }
};
