import { useId } from "react";
import { BRAND } from "@/lib/brand";

/**
 * Pulseboard mark: a rounded tile with a pulse line that ends in a "live" dot —
 * a heartbeat for every automation. Shared by the sidebar, login page and icons.
 */
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} role="img" aria-label={BRAND.name}>
      <defs>
        <linearGradient id={`pb-${id}`} x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor={BRAND.colors.from} />
          <stop offset="1" stopColor={BRAND.colors.to} />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill={`url(#pb-${id})`} />
      <path
        d="M5.5 17.5h4.5l2.75-6.5 4 12 3-8.5H23"
        fill="none"
        stroke="#fff"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="25.5" cy="14.5" r="2.4" fill="#fff" />
    </svg>
  );
}

export function Logo({ subtitle = true }: { subtitle?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark size={32} className="shrink-0" />
      <span className="leading-tight">
        <span className="block text-sm font-semibold tracking-tight text-fg">{BRAND.name}</span>
        {subtitle ? <span className="block text-[11px] text-muted">{BRAND.tagline}</span> : null}
      </span>
    </span>
  );
}
