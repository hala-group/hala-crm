import { useEffect, useRef, useState } from 'react';
import { Mic, Paperclip, Send, Trash2 } from 'lucide-react';
import { VoiceNoteRecorder } from '../../../core/utils/team-chat';

const MAX_BYTES = 50 * 1024 * 1024;

/** Attaches a file or records a voice note. */
export function ComposerFiles({
  disabled,
  onFile,
  onProblem,
}: {
  disabled: boolean;
  onFile: (file: File) => void;
  onProblem: (message: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const recorder = useRef<VoiceNoteRecorder | null>(null);
  const [seconds, setSeconds] = useState<number | null>(null);
  const isRecording = seconds !== null;

  useEffect(() => {
    if (!isRecording) return;
    const timer = window.setInterval(() => setSeconds((value) => (value === null ? null : value + 1)), 1000);
    return () => window.clearInterval(timer);
  }, [isRecording]);
  useEffect(() => () => recorder.current?.cancel(), []);

  const choose = (file?: File) => {
    if (!file) return;
    if (file.size > MAX_BYTES) onProblem('حجم الملف أكبر من 50 ميجابايت');
    else if (file.size === 0) onProblem('الملف فارغ');
    else onFile(file);
  };

  const start = async () => {
    try {
      recorder.current = new VoiceNoteRecorder();
      await recorder.current.start();
      setSeconds(0);
    } catch {
      recorder.current?.cancel();
      onProblem('تعذر الوصول إلى الميكروفون، يرجى السماح به من المتصفح');
    }
  };
  const cancel = () => {
    recorder.current?.cancel();
    setSeconds(null);
  };
  const finish = async () => {
    setSeconds(null);
    try {
      const { blob, mime } = await recorder.current!.stop();
      const extension = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
      choose(new File([blob], `voice.${extension}`, { type: mime }));
    } catch {
      onProblem('تعذر حفظ التسجيل، حاول مرة أخرى');
    }
  };

  if (isRecording)
    return (
      <div className="inbox-recording" role="status">
        <button type="button" className="stripe-btn stripe-btn-ghost inbox-icon-btn" onClick={cancel} aria-label="إلغاء التسجيل">
          <Trash2 size={18} />
        </button>
        <span className="inbox-recording-dot" />
        <span className="tabular-nums">{`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</span>
        <button
          type="button"
          className="stripe-btn stripe-btn-ghost inbox-icon-btn"
          onClick={() => void finish()}
          disabled={seconds < 1}
          aria-label="إرسال التسجيل"
        >
          <Send size={18} className="inbox-send-icon-rtl" />
        </button>
      </div>
    );
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        onChange={(event) => {
          choose(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <button
        type="button"
        className="stripe-btn stripe-btn-ghost inbox-icon-btn"
        disabled={disabled}
        onClick={() => input.current?.click()}
        aria-label="إرفاق ملف"
        title="إرفاق ملف"
      >
        <Paperclip size={19} strokeWidth={1.85} />
      </button>
      <button
        type="button"
        className="stripe-btn stripe-btn-ghost inbox-icon-btn"
        disabled={disabled}
        onClick={() => void start()}
        aria-label="تسجيل صوتي"
        title="تسجيل صوتي"
      >
        <Mic size={19} strokeWidth={1.85} />
      </button>
    </>
  );
}
