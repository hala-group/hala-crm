import { useState } from 'react';
import { User } from 'lucide-react';

export interface AvatarProps {
  name: string;
  src?: string | null;
  size?: 'xs' | 'sm' | 'md';
  title?: string;
  colorful?: boolean;
}

const sizeMap = {
  xs: { box: 20, font: 9.5, icon: 11 },
  sm: { box: 28, font: 11.5, icon: 14 },
  md: { box: 36, font: 13, icon: 16 },
};

const AVATAR_PALETTE: { bg: string; fg: string; bd: string }[] = [
  { bg: '#e8f1ff', fg: '#004182', bd: '#c7ddff' }, // Blue
  { bg: '#eef0ff', fg: '#3932b8', bd: '#d5d8ff' }, // Indigo
  { bg: '#e6f7ed', fg: '#0d5e41', bd: '#bde5ce' }, // Emerald
  { bg: '#fdf3df', fg: '#7c4106', bd: '#f5d495' }, // Amber
  { bg: '#fdeceb', fg: '#9c1b1a', bd: '#f7c1be' }, // Rose
  { bg: '#e6f6f7', fg: '#0c5961', bd: '#bae2e5' }, // Teal
  { bg: '#f4ecff', fg: '#5b218e', bd: '#e0cbfc' }, // Violet
  { bg: '#eaf1f8', fg: '#003157', bd: '#c8d7e6' }, // Navy
];

function hashName(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function getLetterInitials(name: string): string | null {
  const cleaned = (name || '').trim();
  if (!cleaned || cleaned === 'غير معروف' || cleaned.toLowerCase() === 'unknown') {
    return null;
  }
  const letterWords = cleaned
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}]/gu, ''))
    .filter((word) => word.length > 0);

  if (letterWords.length === 0) return null;
  if (letterWords.length >= 2) {
    return `${letterWords[0][0]}${letterWords[1][0]}`.toUpperCase();
  }
  return letterWords[0].slice(0, 2).toUpperCase();
}

export function Avatar({ name, src, size = 'sm', title, colorful = false }: AvatarProps) {
  const [imgError, setImgError] = useState(false);
  const dim = sizeMap[size];
  const initials = getLetterInitials(name);
  const showImage = Boolean(src && !imgError);
  const palette =
    colorful && initials && !showImage
      ? AVATAR_PALETTE[hashName((name || '').trim()) % AVATAR_PALETTE.length]
      : null;

  return (
    <span
      className="stripe-avatar"
      title={title}
      style={{
        width: dim.box,
        height: dim.box,
        fontSize: dim.font,
        overflow: 'hidden',
        ...(palette
          ? {
              backgroundColor: palette.bg,
              color: palette.fg,
              borderColor: palette.bd,
            }
          : {}),
      }}
      aria-hidden={!title}
    >
      {showImage ? (
        <img
          src={src || ''}
          alt={name}
          onError={() => setImgError(true)}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      ) : (
        initials ?? <User size={dim.icon} strokeWidth={1.85} />
      )}
    </span>
  );
}
