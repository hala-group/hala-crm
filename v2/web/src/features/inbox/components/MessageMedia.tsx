import { useEffect, useRef, useState } from 'react';
import { Download, FileText, Film } from 'lucide-react';
import { getMessageFile, type MessageItem } from '../../../core/api/inbox.api';

/** The file of a message. It needs the session of the user, so it is fetched and not linked to. */
export function MessageMedia({ message, onResize }: { message: MessageItem; onResize: () => void }) {
  const { id, contentType, mediaState, mediaName, file } = message;
  const isInline = contentType === 'image' || contentType === 'audio';
  const [url, setUrl] = useState<string | null>(null);
  const [isWanted, setIsWanted] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const holder = useRef<HTMLDivElement>(null);

  // Images and recordings load once they come into view.
  useEffect(() => {
    if (!isInline || !holder.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) setIsWanted(true);
    }, { rootMargin: '300px' });
    observer.observe(holder.current);
    return () => observer.disconnect();
  }, [isInline]);

  useEffect(() => {
    if (!isWanted || (!file && mediaState !== 'ready')) return;
    let isCurrent = true;
    let created: string | null = null;
    setHasFailed(false);
    (file ? Promise.resolve<Blob>(file) : getMessageFile(id))
      .then((blob) => {
        if (isCurrent) setUrl((created = URL.createObjectURL(blob)));
      })
      .catch(() => {
        if (!isCurrent) return;
        setHasFailed(true);
        setIsWanted(false);
      });
    return () => {
      isCurrent = false;
      if (created) URL.revokeObjectURL(created);
      setUrl(null);
    };
  }, [isWanted, mediaState, id, file]);

  const download = async () => {
    setHasFailed(false);
    try {
      const created = URL.createObjectURL(file ?? (await getMessageFile(id)));
      const link = document.createElement('a');
      link.href = created;
      link.download = mediaName || 'whatsapp-file';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(created), 60_000);
    } catch {
      setHasFailed(true);
    }
  };

  if (mediaState === 'failed') return <div className="inbox-media-note">تعذر تحميل الملف من واتساب. افتحه من الهاتف.</div>;
  if (mediaState === 'pending') return <div className="inbox-media-note">جاري تحميل الملف...</div>;

  const retry = hasFailed && (
    <button type="button" className="inbox-media-note is-link" onClick={() => (contentType === 'document' ? void download() : setIsWanted(true))}>
      تعذر فتح الملف، اضغط للمحاولة مرة أخرى
    </button>
  );
  return (
    <div ref={holder} className={`inbox-media is-${contentType}`}>
      {contentType === 'image' && url && (
        <a href={url} target="_blank" rel="noreferrer" title="فتح الصورة">
          <img src={url} alt="صورة مرسلة في المحادثة" onLoad={onResize} />
        </a>
      )}
      {contentType === 'audio' && <audio controls src={url ?? undefined} aria-label="تسجيل صوتي" />}
      {contentType === 'video' &&
        (url ? (
          <video controls autoPlay src={url} />
        ) : (
          <button type="button" className="inbox-media-file" onClick={() => setIsWanted(true)}>
            <Film size={18} /> <span>{isWanted ? 'جاري التحميل...' : 'تشغيل الفيديو'}</span>
          </button>
        ))}
      {contentType === 'document' && (
        <button type="button" className="inbox-media-file" onClick={() => void download()}>
          <FileText size={18} /> <span dir="auto">{mediaName || 'ملف'}</span> <Download size={15} />
        </button>
      )}
      {retry}
    </div>
  );
}
