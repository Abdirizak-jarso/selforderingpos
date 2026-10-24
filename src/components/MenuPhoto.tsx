"use client";

import { useState } from "react";

const GENERATED = "/api/menu-image/";

/**
 * A menu photo. AI-generated pictures can be large, so those are loaded through Next's image resizer at the size
 * they are shown at (a phone downloads tens of KB, not a megabyte). If the resizer is unavailable, the original is used.
 */
export function MenuPhoto({ src, alt, className, width = 256 }: { src: string; alt: string; className: string; width?: number }) {
  const [original, setOriginal] = useState(false);
  const resized = src.startsWith(GENERATED) && !original;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={resized ? `/_next/image?url=${encodeURIComponent(src)}&w=${width}&q=75` : src}
      alt={alt}
      className={className}
      loading="lazy"
      decoding="async"
      onError={() => setOriginal(true)}
    />
  );
}
