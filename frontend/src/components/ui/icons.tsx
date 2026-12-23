/* A small hand-drawn icon set on a 16px grid with a 1.5px stroke, matching the
   hairline weight of the rest of the interface. Kept inline so there is no
   icon-font dependency and so stroke weight stays consistent. */

type IconProps = { className?: string };

const base = {
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  xmlns: "http://www.w3.org/2000/svg",
};

export const PlayIcon = ({ className }: IconProps) => (
  <svg {...base} className={className} fill="currentColor" stroke="none">
    <path d="M4 2.8v10.4a.6.6 0 0 0 .92.5l8-5.2a.6.6 0 0 0 0-1l-8-5.2A.6.6 0 0 0 4 2.8Z" />
  </svg>
);

export const CheckIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M2.5 8.5 6 12l7.5-8" />
  </svg>
);

export const CrossIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
  </svg>
);

export const SearchIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <circle cx="7" cy="7" r="4.25" />
    <path d="M10.2 10.2 13.5 13.5" />
  </svg>
);

export const DiceIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
    <circle cx="5.75" cy="5.75" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="10.25" cy="10.25" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="8" cy="8" r="0.9" fill="currentColor" stroke="none" />
  </svg>
);

export const CopyIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <rect x="5.5" y="5.5" width="8" height="8" rx="1" />
    <path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" />
  </svg>
);

export const PenIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M11.3 2.7a1.7 1.7 0 0 1 2.4 2.4L5.5 13.3l-3.2.9.9-3.2 8.1-8.3Z" />
  </svg>
);

export const RectIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <rect x="2.5" y="4" width="11" height="8" rx="1" />
  </svg>
);

export const EllipseIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <ellipse cx="8" cy="8" rx="5.5" ry="4.25" />
  </svg>
);

export const ArrowIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M2.5 13.5 13.5 2.5M9 2.5h4.5V7" />
  </svg>
);

export const TextIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M3 3.5h10M8 3.5v9M6 12.5h4" />
  </svg>
);

export const EraserIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M6.5 13.5h7M2.9 10.2l4.9-4.9a1.5 1.5 0 0 1 2.1 0l2.8 2.8a1.5 1.5 0 0 1 0 2.1l-3.4 3.3H5.2l-2.3-2.3a1.5 1.5 0 0 1 0-1Z" />
  </svg>
);

export const TrashIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M2.5 4.5h11M6 4.5V3a.5.5 0 0 1 .5-.5h3a.5.5 0 0 1 .5.5v1.5M4 4.5l.6 8a1 1 0 0 0 1 .95h4.8a1 1 0 0 0 1-.95l.6-8" />
  </svg>
);

export const SunIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <circle cx="8" cy="8" r="3" />
    <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
  </svg>
);

export const MoonIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M13 9.8A5.6 5.6 0 0 1 6.2 3a5.6 5.6 0 1 0 6.8 6.8Z" />
  </svg>
);

export const UndoIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M3 7.5h7a3.5 3.5 0 0 1 0 7H6M3 7.5l3-3M3 7.5l3 3" />
  </svg>
);

/* Undo's mirror image, so the pair reads as one control at a glance. */
export const RedoIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M13 7.5H6a3.5 3.5 0 0 0 0 7h4M13 7.5l-3-3M13 7.5l-3 3" />
  </svg>
);

export const SendIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M14 2 2 7l4.5 1.5L8 13l6-11Z" />
  </svg>
);

export const ChevronIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M6 3.5 10.5 8 6 12.5" />
  </svg>
);

export const BoltIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M9 1.5 3.5 9h3.2l-.7 5.5L12 7H8.6l.4-5.5Z" />
  </svg>
);

export const PlusIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M8 3v10M3 8h10" />
  </svg>
);

/* ── Board: structured tools and playback ────────────────────────────────── */

export const CursorIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M3 2.5 12 7.6l-3.7 1.1L6.8 12.6Z" />
  </svg>
);

export const NodeIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <circle cx="8" cy="8" r="4.6" />
  </svg>
);

export const EdgeIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <circle cx="3.6" cy="12.4" r="2.1" />
    <circle cx="12.4" cy="3.6" r="2.1" />
    <path d="M5.2 10.8 10.8 5.2" />
  </svg>
);





export const FitIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M2 5.5v-3h3M14 5.5v-3h-3M2 10.5v3h3M14 10.5v3h-3" />
  </svg>
);

export const ZoomInIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <circle cx="7.2" cy="7.2" r="4.4" />
    <path d="M10.6 10.6 14 14M7.2 5.4v3.6M5.4 7.2h3.6" />
  </svg>
);

export const ZoomOutIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <circle cx="7.2" cy="7.2" r="4.4" />
    <path d="M10.6 10.6 14 14M5.4 7.2h3.6" />
  </svg>
);

export const ExpandIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M9.5 2.5H13.5V6.5M6.5 13.5H2.5V9.5M13.5 2.5 9 7M2.5 13.5 7 9" />
  </svg>
);

export const CollapseIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M13 3 9 7V3.5M9 7h3.5M3 13l4-4v3.5M7 9H3.5" />
  </svg>
);

export const PointerIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M8 2v7" />
    <path d="m5 9 3 4 3-4Z" fill="currentColor" />
  </svg>
);

export const MarkIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <rect x="1.5" y="1.5" width="6" height="6" rx="0.5" fill="currentColor" stroke="none" />
    <rect x="8.5" y="1.5" width="6" height="6" rx="0.5" />
    <rect x="1.5" y="8.5" width="6" height="6" rx="0.5" />
    <rect x="8.5" y="8.5" width="6" height="6" rx="0.5" fill="currentColor" stroke="none" />
  </svg>
);

export const ProblemIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M3 2h7l3 3v9H3Z" />
    <path d="M5.5 7.5h5M5.5 10.5h3" />
  </svg>
);

export const CodeIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="m5.5 5-3 3 3 3M10.5 5l3 3-3 3" />
  </svg>
);

export const BoardIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <rect x="1.5" y="2.5" width="13" height="9" rx="0.5" />
    <path d="M8 11.5v2M5.5 13.5h5" />
  </svg>
);

export const MicIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <rect x="6" y="1.75" width="4" height="7.5" rx="2" />
    <path d="M3.5 7.25a4.5 4.5 0 0 0 9 0M8 11.75V14.25" />
  </svg>
);

export const MicOffIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M10 3.6a2 2 0 0 0-4-.1v4.2M6 9.1a2 2 0 0 0 3.5.5" />
    <path d="M3.5 7.25a4.5 4.5 0 0 0 6.6 3.98M12.5 7.25a4.5 4.5 0 0 1-.3 1.6" />
    <path d="M8 11.75V14.25M2 2l12 12" />
  </svg>
);

export const NoteIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M2.5 2.5h11v7l-4 4h-7Z" />
    <path d="M13.5 9.5h-4v4" />
  </svg>
);

export const ClockIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <circle cx="8" cy="8" r="5.75" />
    <path d="M8 4.75V8l2.25 1.75" />
  </svg>
);

/* Three strokes radiating from a point: the mark for "work this out for me",
   without borrowing anyone's sparkle. */
export const WandIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M9.5 2.5 2.5 9.5l4 4 7-7z" />
    <path d="M11 1v2.5M14.5 4.5H13M13.6 1.9l-1.1 1.1" />
  </svg>
);
