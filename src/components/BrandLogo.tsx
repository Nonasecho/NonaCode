import { useState } from 'react';

export type BrandLogoSize = 'xs' | 'sm' | 'md' | 'lg';

const SIZE_CLASSES: Record<BrandLogoSize, string> = {
  xs: 'h-7 w-7 rounded-[7px]',
  sm: 'h-7 w-7 rounded-[7px]',
  md: 'h-9 w-9 rounded-[9px]',
  lg: 'h-16 w-16 rounded-[16px]',
};

export function BrandLogo({
  size = 'sm',
  className = '',
}: {
  size?: BrandLogoSize;
  className?: string;
}) {
  const [fallback, setFallback] = useState(false);
  const sizeClass = SIZE_CLASSES[size];

  if (fallback) {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center border border-line-200 bg-surface shadow-xs ${sizeClass} ${className}`.trim()}
      >
        <svg viewBox="0 0 32 32" className="h-[72%] w-[72%]" fill="none">
          <path
            d="M8 23.5V9.2L11.8 7l12.2 15.8V8.5L20.2 10.7v7.1L11.8 7"
            stroke="#2563eb"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M8 23.5L11.8 25.5V13.8L20.2 25L24 22.8V8.5"
            stroke="#60a5fa"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    );
  }

  return (
    <img
      src="/app-icon.png"
      alt=""
      aria-hidden="true"
      draggable={false}
      onError={() => setFallback(true)}
      className={`inline-block shrink-0 select-none object-contain drop-shadow-xs ${sizeClass} ${className}`.trim()}
    />
  );
}
