import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from 'react';

export function Table({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`stripe-table-wrap ${className}`}>
      <table className="stripe-table">{children}</table>
    </div>
  );
}

export function TableHead({ children }: { children: ReactNode }) {
  return <thead>{children}</thead>;
}

export function TableBody({ children }: { children: ReactNode }) {
  return <tbody>{children}</tbody>;
}

export function TableRow({
  children,
  clickable = false,
  className = '',
  ...rest
}: HTMLAttributes<HTMLTableRowElement> & { clickable?: boolean }) {
  return (
    <tr className={`${clickable ? 'stripe-row-clickable' : ''} ${className}`} {...rest}>
      {children}
    </tr>
  );
}

export function TableHeaderCell({
  children,
  align = 'start',
  className = '',
  ...rest
}: Omit<ThHTMLAttributes<HTMLTableCellElement>, 'align'> & { align?: 'start' | 'end' | 'center' }) {
  return (
    <th style={{ textAlign: align }} className={className} {...rest}>
      {children}
    </th>
  );
}

export function TableCell({
  children,
  align = 'start',
  className = '',
  ...rest
}: Omit<TdHTMLAttributes<HTMLTableCellElement>, 'align'> & { align?: 'start' | 'end' | 'center' }) {
  return (
    <td style={{ textAlign: align }} className={className} {...rest}>
      {children}
    </td>
  );
}
