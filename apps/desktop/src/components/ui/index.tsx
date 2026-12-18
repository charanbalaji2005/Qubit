import clsx from "clsx";
import * as Dialog from "@radix-ui/react-dialog";
import { Loader2, X } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md"; loading?: boolean; icon?: ReactNode }>(
  function Button({ variant = "secondary", size = "md", loading, icon, className, children, disabled, type = "button", ...rest }, ref) {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        className={clsx(
          "inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[3px] border font-normal",
          "disabled:pointer-events-none disabled:opacity-45",
          size === "sm" ? "h-[22px] px-2 text-[11.5px]" : "h-[26px] min-w-[72px] px-3 text-[12px]",
          variant === "primary" && "border-accent bg-accent text-white hover:border-accent-hover hover:bg-accent-hover",
          variant === "secondary" && "border-border-strong bg-raised text-fg hover:bg-hover",
          variant === "ghost" && "min-w-0 border-transparent text-fg-2 hover:border-border hover:bg-raised",
          variant === "danger" && "border-bad bg-bad text-white hover:brightness-110",
          className,
        )}
        {...rest}
      >
        {loading ? <Loader2 size={13} className="anim-spin" /> : icon}
        {children}
      </button>
    );
  },
);

export function IconButton({ label, className, children, active, type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={clsx(
        "inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[3px] text-fg-2 hover:bg-hover hover:text-fg disabled:opacity-35 disabled:hover:bg-transparent",
        active && "bg-select text-fg",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

const fieldBase = "w-full rounded-[2px] border border-border-strong bg-[#1b1b1c] text-[12px] text-fg outline-none placeholder:text-faint focus:border-accent disabled:opacity-50";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} spellCheck={false} autoCorrect="off" autoCapitalize="off" className={clsx(fieldBase, "h-[24px] px-1.5", className)} {...rest} />;
});

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={clsx(fieldBase, "h-[24px] px-1", className)} {...rest}>
      {children}
    </select>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={clsx("flex flex-col gap-1", className)}>
      <span className="text-[12px] text-fg-2">{label}</span>
      {children}
      {hint && <span className="text-[11px] leading-snug text-muted">{hint}</span>}
    </label>
  );
}

/** A labelled checkbox, the desktop way. */
export function Check({ checked, onChange, label, ariaLabel, className, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; ariaLabel?: string; className?: string; disabled?: boolean }) {
  return (
    <label className={clsx("inline-flex items-center gap-2 text-[12px] text-fg-2", disabled && "opacity-50", className)}>
      <input type="checkbox" aria-label={ariaLabel} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5" />
      {label}
    </label>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={clsx("relative h-4 w-8 shrink-0 rounded-full border transition-colors", checked ? "border-accent bg-accent" : "border-border-strong bg-[#1b1b1c]")}
    >
      <span className={clsx("absolute top-[1px] h-3 w-3 rounded-full transition-transform", checked ? "left-[1px] translate-x-4 bg-white" : "left-[1px] bg-muted")} />
    </button>
  );
}

export function Badge({ children, tone = "neutral", className }: { children: ReactNode; tone?: "neutral" | "ok" | "warn" | "bad" | "info" | "dark"; className?: string }) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1 rounded-[2px] border px-1 text-[10.5px] font-medium leading-[15px]",
        tone === "neutral" && "border-border-strong text-fg-2",
        tone === "ok" && "border-ok/50 text-ok",
        tone === "warn" && "border-warn/50 text-warn",
        tone === "bad" && "border-bad/50 text-bad",
        tone === "info" && "border-info/50 text-info",
        tone === "dark" && "border-transparent bg-hover text-fg",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Modal({ open, onOpenChange, title, description, children, width = 520, footer, icon }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/45" />
        <Dialog.Content
          className="anim-pop fixed left-1/2 top-[10vh] z-50 flex max-h-[80vh] max-w-[calc(100vw-32px)] -translate-x-1/2 flex-col overflow-hidden rounded-[4px] border border-border-strong bg-panel shadow-pop outline-none"
          style={{ width }}
        >
          <div className="flex h-[30px] shrink-0 items-center gap-2 border-b border-border bg-chrome pl-3 pr-1">
            {icon}
            <Dialog.Title className="min-w-0 flex-1 truncate text-[12px] font-semibold">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <button aria-label="Close" className="flex h-[24px] w-[30px] items-center justify-center rounded-[2px] text-fg-2 hover:bg-bad hover:text-white">
                <X size={14} />
              </button>
            </Dialog.Close>
          </div>
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-3">
            {description && <Dialog.Description className="mb-3 text-[12px] text-muted">{description}</Dialog.Description>}
            {children}
          </div>
          {footer && <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-chrome px-3 py-2">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Plain monogram used in place of third-party logos (which carry trademark terms). */
export function Monogram({ text, color, size = 24, className }: { text: string; color: string; size?: number; className?: string }) {
  return (
    <span
      className={clsx("inline-flex shrink-0 items-center justify-center rounded-[3px] font-semibold text-white", className)}
      style={{ width: size, height: size, background: color, fontSize: size * 0.42 }}
    >
      {text.slice(0, 2)}
    </span>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-8 text-center">
      <div className="text-faint">{icon}</div>
      <div className="text-[12.5px] font-semibold text-fg-2">{title}</div>
      {children && <div className="max-w-sm text-[12px] text-muted">{children}</div>}
    </div>
  );
}

/** A titled group box (fieldset with legend), as in classic configuration dialogs. */
export function Section({ title, actions, children, className }: { title: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <fieldset className={clsx("min-w-0 rounded-[3px] border border-border px-3 pb-3 pt-1", className)}>
      <legend className="px-1 text-[12px] font-semibold text-fg-2">{title}</legend>
      {actions && <div className="-mt-1 mb-2 flex items-center justify-end gap-1.5">{actions}</div>}
      {children}
    </fieldset>
  );
}

/** Horizontal tab strip used inside dialogs and pages. */
export function Tabs<T extends string>({ value, onChange, items, className }: { value: T; onChange: (v: T) => void; items: { id: T; label: string; icon?: ReactNode }[]; className?: string }) {
  return (
    <div role="tablist" className={clsx("flex items-end gap-0.5 border-b border-border", className)}>
      {items.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={clsx(
            "-mb-px flex h-[26px] items-center gap-1.5 rounded-t-[3px] border px-3 text-[12px]",
            value === t.id ? "border-border border-b-panel bg-panel text-fg" : "border-transparent text-muted hover:bg-raised hover:text-fg",
          )}
        >
          {t.icon}
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Shared classes for Radix dropdown menus. */
export const menuContent = "anim-pop z-50 min-w-[200px] rounded-[3px] border border-border-strong bg-panel py-1 shadow-pop";
export const menuItem =
  "relative flex h-[24px] cursor-default select-none items-center gap-2 pl-7 pr-3 text-[12px] text-fg outline-none data-[disabled]:text-faint data-[highlighted]:bg-select";
export const menuIcon = "absolute left-2 top-1/2 -translate-y-1/2";
export const menuSep = "my-1 h-px bg-border";
export const menuLabel = "px-3 pb-0.5 pt-1 text-[11px] font-semibold text-muted";
export const menuShortcut = "ml-auto pl-6 text-[11px] text-muted";
