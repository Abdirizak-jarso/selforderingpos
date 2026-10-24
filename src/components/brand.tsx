/* eslint-disable @next/next/no-img-element */
import { CupSoda, Star as StarIcon } from "lucide-react";
import { MenuPhoto } from "./MenuPhoto";

// The serif typeface is used here and ONLY here (Logo fallback + Wordmark). All other text is Geist.

export function Logo({ src, name, size = 96 }: { src?: string | null; name: string; size?: number }) {
  if (src) return <img src={src} alt={name} width={size} height={size} className="rounded-full" />;
  return (
    <div
      style={{ width: size, height: size }}
      className="flex items-center justify-center rounded-full bg-brand font-serif text-2xl tracking-[0.2em] text-blush"
    >
      {name}
    </div>
  );
}

export function Wordmark({ name, className = "" }: { name: string; className?: string }) {
  return <span className={`font-serif font-semibold tracking-[0.25em] ${className}`}>{name}</span>;
}

/** Stand-in for a product photo: a blush-tinted tile with a cup icon. */
export function DrinkImage({ src, name, className = "", width }: { src?: string | null; name: string; className?: string; width?: number }) {
  if (src) return <MenuPhoto src={src} alt={name} width={width} className={`object-cover object-[center_35%] ${className}`} />;
  return (
    <div className={`flex items-center justify-center bg-blush/30 ${className}`} aria-hidden>
      <CupSoda className="h-[38%] w-[38%] text-brand/70" strokeWidth={1.5} />
    </div>
  );
}

/** Rating star. Gold is used for stars and nothing else. */
export function Star({ filled, className = "h-6 w-6" }: { filled: boolean; className?: string }) {
  return <StarIcon className={className} aria-hidden strokeWidth={1.5} stroke="#C9A24B" fill={filled ? "#C9A24B" : "none"} />;
}
