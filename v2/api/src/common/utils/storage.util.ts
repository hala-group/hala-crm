import * as path from 'path';
import * as fs from 'fs';
import { Logger } from '@nestjs/common';

const logger = new Logger('StorageUtil');

/**
 * دالة مركزية لتحديد مسار حفظ واسترجاع الملفات المرفوعة.
 * تضمن عدم مسح الملفات عند إعادة الرفع (Deploy) على الاستضافة مثل Hostinger.
 *
 * الأولوية في المسارات:
 * 1. المتغير البيئي UPLOAD_DIR (مثال: /home/u123456789/hala_uploads أو مسار مخصص دائم)
 * 2. المجلد الخارجي الموازي لمجلد التطبيق (../hala_uploads) لحمايته من الاستبدال عند فك ضغط كود جديد
 * 3. المجلد الافتراضي داخل المشروع (process.cwd()/uploads) في بيئة التطوير المحلية
 */
export function getUploadsBaseDir(subFolder?: string): string {
  let baseDir: string;

  if (process.env.UPLOAD_DIR && process.env.UPLOAD_DIR.trim()) {
    baseDir = path.resolve(process.env.UPLOAD_DIR.trim());
  } else {
    // محاولة استخدام مجلد دائم موازٍ لمجلد التطبيق (خارج public_html في بيئة الإنتاج)
    const persistentSibling = path.resolve(process.cwd(), '..', 'hala_uploads');
    try {
      if (!fs.existsSync(persistentSibling)) {
        fs.mkdirSync(persistentSibling, { recursive: true });
      }
      baseDir = persistentSibling;
    } catch {
      // في حال تعذر إنشاء المجلد في المسار الأب، نستخدم المجلد المحلي
      baseDir = path.join(process.cwd(), 'uploads');
    }
  }

  const finalDir = subFolder ? path.join(baseDir, subFolder) : baseDir;
  try {
    if (!fs.existsSync(finalDir)) {
      fs.mkdirSync(finalDir, { recursive: true });
    }
  } catch (err: any) {
    logger.warn(`Failed to create directory ${finalDir}: ${err?.message}`);
  }

  return finalDir;
}

/**
 * البحث عن ملف مرفوع مسبقاً:
 * يفحص المجلد الدائم الجديد أولاً، ثم يفحص المجلد القديم للتوافق مع الملفات المرفوعة سابقاً.
 */
export function resolveUploadedFilePath(relativePath: string): string {
  if (!relativePath) return '';

  // 1. تنظيف المسار النسبي من بادئة 'uploads/' إذا كانت موجودة
  let cleanRel = relativePath.replace(/^uploads[\/\\]/, '');

  // 2. الفحص في المجلد الدائم الجديد
  const primaryPath = path.join(getUploadsBaseDir(), cleanRel);
  if (fs.existsSync(primaryPath)) {
    return primaryPath;
  }

  // 3. الفحص في المجلد القديم التابع لمسار التشغيل
  const legacyPath = path.join(process.cwd(), 'uploads', cleanRel);
  if (fs.existsSync(legacyPath)) {
    return legacyPath;
  }

  // 4. إذا لم يوجد الملف فعلياً بعد، نرجع المسار الأساسي في المجلد الدائم
  return primaryPath;
}
