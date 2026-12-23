import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, Ref } from "react";
import type { Difficulty } from "../../lib/types";
import "./primitives.css";

/* ──────────────────────────────────────────────────────────────────────────
   The vocabulary of the interface. Everything else is assembled from these.
   ────────────────────────────────────────────────────────────────────────── */

/** The uppercase tracked mono label used for all UI chrome. */
export function Label({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`label ${className}`}>{children}</span>;
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "default" | "ghost" | "danger";
  size?: "sm" | "md";
  loading?: boolean;
  /* React 19 passes `ref` as an ordinary prop, but it still has to be
     declared -- the same reason Input below declares one. */
  ref?: Ref<HTMLButtonElement>;
};

export function Button({
  variant = "default",
  size = "md",
  loading = false,
  children,
  className = "",
  disabled,
  ref,
  ...rest
}: ButtonProps) {
  return (
    <button
      className={`btn btn--${variant} btn--${size} ${className}`}
      disabled={disabled || loading}
      data-loading={loading || undefined}
      ref={ref}
      {...rest}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

/** A square keycap-style button for icon actions. */
export function IconButton({
  label,
  children,
  active,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      className={`iconbtn ${className}`}
      data-active={active || undefined}
      aria-label={label}
      title={label}
      {...rest}
    >
      {children}
    </button>
  );
}

/** Difficulty rendered as a bracketed mono tag rather than a coloured pill. */
export function DifficultyTag({ difficulty, className = "" }: { difficulty: Difficulty; className?: string }) {
  return (
    <span className={`difftag difftag--${difficulty.toLowerCase()} ${className}`}>
      <span aria-hidden="true">[</span>
      {difficulty.toUpperCase()}
      <span aria-hidden="true">]</span>
    </span>
  );
}

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "accent" }) {
  return <span className={`tag tag--${tone}`}>{children}</span>;
}

/** A room code shown as individual bordered character cells — the signature
 *  element of the interface, borrowed from vault codes and boarding passes. */
export function CodeCells({
  code,
  size = "md",
  onClick,
  title,
}: {
  code: string;
  size?: "sm" | "md" | "lg";
  onClick?: () => void;
  title?: string;
}) {
  const content = (
    <span className={`codecells codecells--${size}`} aria-label={`Room code ${code.split("").join(" ")}`}>
      {code.split("").map((char, index) => (
        <span className="codecells__cell" key={`${char}-${index}`} aria-hidden="true">
          {char}
        </span>
      ))}
    </span>
  );

  if (!onClick) return content;
  return (
    <button className="codecells__button" onClick={onClick} title={title} type="button">
      {content}
    </button>
  );
}

/* React 19 passes `ref` as an ordinary prop, so no forwardRef wrapper is
   needed — it just has to be declared. */
export function Input({
  className = "",
  ref,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return <input className={`input ${className}`} ref={ref} {...rest} />;
}

/** A labelled form row. `hint` doubles as the error slot when `invalid`. */
export function Field({
  label,
  hint,
  invalid,
  children,
}: {
  label: string;
  hint?: string;
  invalid?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="field" data-invalid={invalid || undefined}>
      <Label>{label}</Label>
      {children}
      {hint && <span className="field__hint">{hint}</span>}
    </label>
  );
}

/** A framed region with a header bar — the window chrome of the workspace. */
export function Panel({
  title,
  actions,
  children,
  className = "",
  bodyClassName = "",
  flush = false,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Skip body padding, for panels whose child manages its own insets. */
  flush?: boolean;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <header className="panel__head">
          <div className="panel__title">{typeof title === "string" ? <Label>{title}</Label> : title}</div>
          {actions && <div className="panel__actions">{actions}</div>}
        </header>
      )}
      <div className={`panel__body ${flush ? "panel__body--flush" : ""} ${bodyClassName}`}>{children}</div>
    </section>
  );
}

/** Tabs with a 2px accent underline — no pills, no filled backgrounds. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: T; label: string; badge?: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          role="tab"
          type="button"
          aria-selected={tab.id === value}
          className="tabs__tab"
          data-active={tab.id === value || undefined}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
          {tab.badge != null && <span className="tabs__badge">{tab.badge}</span>}
        </button>
      ))}
    </div>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return <span className={`spinner ${className}`} aria-hidden="true" />;
}

/** Empty states sit on the dot grid so they read as "nothing here yet"
 *  rather than "something failed". */
export function EmptyState({
  title,
  body,
  action,
  compact = false,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`empty dotgrid ${compact ? "empty--compact" : ""}`}>
      <div className="empty__inner">
        <p className="empty__title">{title}</p>
        {body && <p className="empty__body">{body}</p>}
        {action && <div className="empty__action">{action}</div>}
      </div>
    </div>
  );
}

/** A square avatar with initials — not a circle, and colour is derived from
 *  the participant id so the same person keeps the same hue. */
export function Seat({
  name,
  participantId,
  self,
  size = "md",
  voice = "off",
}: {
  name: string;
  participantId: string;
  self?: boolean;
  size?: "sm" | "md";
  /** "off" = not in the call, "idle" = in it and quiet, "speaking" = talking. */
  voice?: "off" | "idle" | "speaking";
}) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <span
      className={`seat seat--${size}`}
      data-self={self || undefined}
      data-voice={voice === "off" ? undefined : voice}
      style={{ "--seat-hue": `${hueFor(participantId)}deg` } as React.CSSProperties}
      title={
        (self ? `${name} (you)` : name) +
        (voice === "speaking" ? " — speaking" : voice === "idle" ? " — in voice" : "")
      }
    >
      {initials || "?"}
    </span>
  );
}

/** Stable hue from an id. Avoids the 40–80° band so nothing competes with
 *  the lime accent. */
export function hueFor(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) % 100_000;
  const hue = hash % 300;
  return hue >= 40 && hue <= 80 ? hue + 60 : hue;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}
