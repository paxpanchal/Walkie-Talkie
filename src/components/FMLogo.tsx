import React from 'react';

interface FMLogoProps {
  className?: string;
}

export const FMLogo: React.FC<FMLogoProps> = ({ className = 'h-9 w-9' }) => (
  <div
    className={`relative flex shrink-0 items-center justify-center rounded-lg bg-[#E30613] shadow-sm ${className}`}
    aria-hidden="true"
  >
    <svg viewBox="0 0 40 40" className="h-[78%] w-[78%]" fill="none">
      {/* Crisp geometric FM Logistics stylized emblem */}
      <path
        d="M6 27L20 9L34 27H26.8L20 17.8L13.2 27H6Z"
        fill="#FFFFFF"
      />
      <rect x="13" y="29.5" width="14" height="3.2" rx="1.6" fill="#FFFFFF" opacity="0.92" />
    </svg>
  </div>
);
