import { useEffect, useState } from 'react';
import { getTeamAttachment, type TeamMessageItem } from '../../../core/api/team-chat.api';

/** An image of a team message. It needs the session of the user, so it is fetched and not linked to. */
export function TeamMessageImage({ message, onOpen }: { message: TeamMessageItem; onOpen: (url: string) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    let created: string | null = null;
    setHasFailed(false);
    getTeamAttachment(message.id)
      .then((blob) => {
        if (isCurrent) setUrl((created = URL.createObjectURL(blob)));
      })
      .catch(() => {
        if (isCurrent) setHasFailed(true);
      });
    return () => {
      isCurrent = false;
      if (created) URL.revokeObjectURL(created);
      setUrl(null);
    };
  }, [message.id, attempt]);

  if (hasFailed) {
    return (
      <button type="button" className="inbox-media-note is-link" onClick={() => setAttempt((count) => count + 1)}>
        تعذر فتح الصورة، اضغط للمحاولة مرة أخرى
      </button>
    );
  }
  if (!url) return <div className="inbox-media-note">جاري تحميل الصورة...</div>;
  return (
    <button type="button" className="team-msg-image-btn" onClick={() => onOpen(url)} aria-label="معاينة الصورة المرفقة">
      <img src={url} alt={message.attachmentName || 'صورة مرفقة'} className="team-msg-image" />
    </button>
  );
}
