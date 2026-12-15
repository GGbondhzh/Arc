// Arc 品牌徽标：克制的几何弧线（故事弧 / Story Arc）与锚点。
// 同时导出 InkosLogo 作为兼容别名，避免破坏尚未迁移的引用。
export function ArcLogo({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} role="img" aria-label="Arc">
      <defs>
        <linearGradient id="arc-logo-bg" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.12" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.04" />
        </linearGradient>
        <linearGradient id="arc-logo-stroke" x1="14" y1="46" x2="50" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.55" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="1" />
        </linearGradient>
      </defs>

      <rect
        x="4"
        y="4"
        width="56"
        height="56"
        rx="16"
        fill="url(#arc-logo-bg)"
        stroke="currentColor"
        strokeOpacity="0.18"
        strokeWidth="1.5"
      />

      {/* Primary story arc curve */}
      <path
        d="M16 45C20.5 28 31.5 19 47.5 19"
        stroke="url(#arc-logo-stroke)"
        strokeWidth="4.25"
        strokeLinecap="round"
      />
      {/* Secondary subtle trajectory */}
      <path
        d="M18 45H46"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray="3 4"
      />
      {/* Decision anchor node */}
      <circle cx="47.5" cy="19" r="4" fill="var(--primary)" />
      <circle cx="16" cy="45" r="2.75" fill="currentColor" fillOpacity="0.6" />
    </svg>
  );
}

export const InkosLogo = ArcLogo;
