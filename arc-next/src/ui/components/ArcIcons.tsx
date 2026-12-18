import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

export function ArcLogo(props: IconProps) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" {...props}>
      <rect width="32" height="32" rx="9" fill="currentColor" fillOpacity="0.1" />
      <path
        d="M8.5 22.5C9.4 14.8 13.6 9.5 19.5 9.5C21.5 9.5 23.1 10.1 24.2 11.1"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M12.2 22.5C13.3 17.5 16.4 14.2 20.6 14.2C21.8 14.2 22.8 14.5 23.6 15"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeOpacity="0.58"
      />
      <circle cx="23.5" cy="21.5" r="2.2" fill="currentColor" />
    </svg>
  );
}

export function ProposalIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" {...props}>
      <path d="M4.5 4.5h11a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14V6a1.5 1.5 0 0 1 1.5-1.5Z" />
      <path d="m7 10.2 2 2 4-4.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function TruthIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" {...props}>
      <path d="M4.5 3.5h8.5a2 2 0 0 1 2 2v11l-5.25-2.6L4.5 16.5v-13Z" strokeLinejoin="round" />
    </svg>
  );
}

export function ChapterIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" {...props}>
      <path d="M4 4.5h9.5A2.5 2.5 0 0 1 16 7v9.5H6.5A2.5 2.5 0 0 1 4 14V4.5Z" strokeLinejoin="round" />
      <path d="M7.5 8h5M7.5 11.2h5" strokeLinecap="round" />
    </svg>
  );
}

export function PreferenceIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" {...props}>
      <path d="M4 6h12M4 10h12M4 14h12" strokeLinecap="round" />
      <circle cx="7.5" cy="6" r="1.6" fill="currentColor" />
      <circle cx="13" cy="10" r="1.6" fill="currentColor" />
      <circle cx="9.5" cy="14" r="1.6" fill="currentColor" />
    </svg>
  );
}

export function ShieldIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" {...props}>
      <path d="M10 2.5 16 5v4.8c0 3.7-2.5 6.4-6 7.7-3.5-1.3-6-4-6-7.7V5l6-2.5Z" strokeLinejoin="round" />
      <path d="m7.5 10 1.7 1.7 3.5-3.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SunIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" {...props}>
      <circle cx="10" cy="10" r="3.5" />
      <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4" strokeLinecap="round" />
    </svg>
  );
}

export function MoonIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" {...props}>
      <path d="M15.6 12.6A6.5 6.5 0 0 1 7.4 4.4a6.5 6.5 0 1 0 8.2 8.2Z" strokeLinejoin="round" />
    </svg>
  );
}

export function MenuIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" {...props}>
      <path d="M3.5 6h13M3.5 10h13M3.5 14h13" strokeLinecap="round" />
    </svg>
  );
}

export function UndoIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" {...props}>
      <path d="M6.5 7.5H3.5v-3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3.8 7.5A6.5 6.5 0 1 1 5.4 14.6" strokeLinecap="round" />
    </svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" {...props}>
      <path d="M10 4.5v11M4.5 10h11" strokeLinecap="round" />
    </svg>
  );
}

export function EvalIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" {...props}>
      <path d="M4 15.5V9.5M8.5 15.5V5.5M13 15.5V8M16.5 15.5V4" strokeLinecap="round" />
    </svg>
  );
}

export function JudgeIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" {...props}>
      <path d="M10 3v14M4 6.5h12" strokeLinecap="round" />
      <path d="m4.5 6.5-1.8 4.5h3.6L4.5 6.5ZM15.5 6.5l-1.8 4.5h3.6l-1.8-4.5Z" strokeLinejoin="round" />
    </svg>
  );
}

export function TraceIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" {...props}>
      <circle cx="5" cy="5.5" r="1.8" />
      <circle cx="15" cy="10" r="1.8" />
      <circle cx="5" cy="14.5" r="1.8" />
      <path d="M6.8 6.2 13.2 9.3M13.2 10.7 6.8 13.8" strokeLinecap="round" />
    </svg>
  );
}

export function RadarIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" {...props}>
      <circle cx="10" cy="10" r="7" />
      <circle cx="10" cy="10" r="3.5" strokeOpacity="0.6" />
      <path d="M10 10 15 5" strokeLinecap="round" />
      <circle cx="13.2" cy="12.6" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function QuillIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" {...props}>
      <path d="M16.5 3.5c-5 .5-9 4.5-10 10l-1.5 3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8 11.5h4.5M10 8.5h4" strokeLinecap="round" strokeOpacity="0.6" />
    </svg>
  );
}
