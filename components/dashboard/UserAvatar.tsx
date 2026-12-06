"use client";

import React, { useEffect, useState } from "react";

interface UserAvatarProps {
  src?: string | null;
  alt: string;
  initials: string;
  sizeClass?: string;
  textSizeClass?: string;
  className?: string;
}

/**
 * Personal user avatar with automatic fallback to crisp initials when no photo
 * is configured or when the image fails to load.
 */
export default function UserAvatar({
  src,
  alt,
  initials,
  sizeClass = "w-8 h-8",
  textSizeClass = "text-xs",
  className = "",
}: UserAvatarProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (src && !hasError) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={src}
        alt={alt}
        onError={() => setHasError(true)}
        className={`${sizeClass} rounded-full object-cover bg-slate-100 ${className}`}
      />
    );
  }

  return (
    <span
      role="img"
      aria-label={alt}
      className={`${sizeClass} rounded-full bg-brand-100 text-brand-700 font-bold ${textSizeClass} inline-flex items-center justify-center select-none ${className}`}
    >
      {initials}
    </span>
  );
}
