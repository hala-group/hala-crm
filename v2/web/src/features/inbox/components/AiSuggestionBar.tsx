import { Edit3, Send, Sparkles, X } from 'lucide-react';
import { Button } from '../../../ui';

export interface AiSuggestionBarProps {
  suggestionText: string;
  onInsertAndSend: () => void;
  onEdit: () => void;
  onDismiss: () => void;
}

export function AiSuggestionBar({
  suggestionText,
  onInsertAndSend,
  onEdit,
  onDismiss,
}: AiSuggestionBarProps) {
  if (!suggestionText.trim()) return null;

  return (
    <div className="inbox-ai-bar" role="region" aria-label="اقتراح رد ذكي">
      <div className="inbox-ai-bar-content">
        <span className="inbox-ai-badge">
          <Sparkles size={12} aria-hidden="true" />
          <span>مساعد ذكي</span>
        </span>
        <button
          type="button"
          className="inbox-ai-preview-btn"
          title={suggestionText}
          onClick={onEdit}
        >
          <span className="inbox-ai-preview-prefix">اقتراح رد:</span> «{suggestionText}»
        </button>
      </div>

      <div className="inbox-ai-bar-actions">
        <Button
          variant="primary"
          size="sm"
          icon={<Send size={13} />}
          onClick={onInsertAndSend}
          style={{ height: 28, fontSize: 11.5, paddingInline: 10 }}
        >
          إدراج وإرسال
        </Button>
        <Button
          variant="secondary"
          size="sm"
          icon={<Edit3 size={13} />}
          onClick={onEdit}
          style={{ height: 28, fontSize: 11.5, paddingInline: 8 }}
        >
          تعديل
        </Button>
        <button
          type="button"
          className="inbox-ai-dismiss-btn"
          onClick={onDismiss}
          aria-label="إخفاء الاقتراح"
          title="إخفاء الاقتراح"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
