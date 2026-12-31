import { Shapes } from 'lucide-react';
import { domainImageUrl, type Domain } from '../../core/api/domains.api';

export function DomainImage({ domain, size }: { domain?: Pick<Domain, 'image_url'> | null; size: number }) {
  const url = domainImageUrl(domain);
  return (
    <span className="domain-image" style={{ width: size, height: size }} aria-hidden="true">
      {url ? <img src={url} alt="" /> : <Shapes size={Math.round(size * 0.55)} strokeWidth={1.85} />}
    </span>
  );
}
