import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, AlertTriangle } from 'lucide-react';

export type AlertTone = 'info' | 'warning' | 'critical' | 'positive';

export interface AlertProps {
  tone?: AlertTone;
  title?: string;
  children: ReactNode;
}

const iconMap: Record<AlertTone, ReactNode> = {
  info: <Info size={16} />,
  warning: <AlertTriangle size={16} />,
  critical: <AlertCircle size={16} />,
  positive: <CheckCircle2 size={16} />,
};

export function Alert({ tone = 'info', title, children }: AlertProps) {
  return (
    <div className={`stripe-alert stripe-alert-${tone}`} role="alert">
      <span className="stripe-alert-icon">{iconMap[tone]}</span>
      <div className="stripe-alert-content">
        {title && <div className="stripe-alert-title">{title}</div>}
        <div className="stripe-alert-body">{children}</div>
      </div>
    </div>
  );
}
