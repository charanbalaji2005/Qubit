import clsx from "clsx";
import * as Dialog from "@radix-ui/react-dialog";
import { Loader2, X } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md"; loading?: boolean; icon?: ReactNode }>(
  function Button({ variant = "secondary", size = "md", loading, icon, className, children, disabled, ...rest }, ref) {
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={clsx(
          "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors select-none whitespace-nowrap",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink/40 disabled:opacity-45 disabled:pointer-events-none",
          size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-8.5 px-3.5 text-[13px]",
          variant === "primary" && "bg-ink text-white hover:bg-ink-2 shadow-sm",
          variant === "secondary" && "bg-white text-ink border border-line-2 hover:bg-black/[0.03] shadow-[0_1px_1px_rgba(0,0,0,0.04)]",
          variant === "ghost" && "text-ink-2 hover:bg-black/[0.05]",
          variant === "danger" && "bg-bad text-white hover:bg-red-700",
          className,
        )}
        {...rest}
      >
        {loading ? <Loader2 size={14} className="anim-spin" /> : icon}
        {children}
      </button>
    );
  },
);

export function IconButton({ label, className, children, active, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={clsx(
        "inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-black/[0.06] disabled:opacity-40",
        active && "bg-black/[0.07] text-ink",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return (
    <input
      ref={ref}
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
      className={clsx(
        "h-8.5 w-full rounded-lg border border-line-2 bg-white px-2.5 text-[13px] text-ink placeholder:text-faint",
        "outline-none focus:border-ink/40 focus:ring-3 focus:ring-ink/[0.06] disabled:bg-black/[0.03]",
        className,
      )}
      {...rest}
    />
  );
});

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={clsx("h-8.5 w-full rounded-lg border border-line-2 bg-white px-2 text-[13px] outline-none focus:border-ink/40", className)}
      {...rest}
    >
      {children}
    </select>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={clsx("flex flex-col gap-1", className)}>
      <span className="text-[11.5px] font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-mute">{hint}</span>}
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
      className={clsx("relative h-5 w-9 shrink-0 rounded-full transition-colors", checked ? "bg-ink" : "bg-black/15")}
    >
      <span className={clsx("absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform", checked ? "translate-x-4" : "translate-x-0")} />
    </button>
  );
}

export function Badge({ children, tone = "neutral", className }: { children: ReactNode; tone?: "neutral" | "ok" | "warn" | "bad" | "info" | "dark"; className?: string }) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide",
        tone === "neutral" && "bg-black/[0.05] text-ink-2",
        tone === "ok" && "bg-green-500/10 text-green-700",
        tone === "warn" && "bg-amber-500/12 text-amber-700",
        tone === "bad" && "bg-red-500/10 text-red-700",
        tone === "info" && "bg-blue-500/10 text-blue-700",
        tone === "dark" && "bg-ink text-white",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Dot({ tone }: { tone: "ok" | "warn" | "bad" | "idle" | "busy" }) {
  return (
    <span
      className={clsx(
        "inline-block h-2 w-2 shrink-0 rounded-full",
        tone === "ok" && "bg-ok shadow-[0_0_0_3px_rgba(22,163,74,0.14)]",
        tone === "warn" && "bg-warn",
        tone === "bad" && "bg-bad",
        tone === "idle" && "bg-black/25",
        tone === "busy" && "bg-info anim-pulse",
      )}
    />
  );
}

export function Modal({ open, onOpenChange, title, description, children, width = 520, footer }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/20 backdrop-blur-[2px]" />
        <Dialog.Content
          className="anim-pop fixed left-1/2 top-[12vh] z-50 max-h-[78vh] -translate-x-1/2 overflow-hidden rounded-2xl border border-line bg-white shadow-pop outline-none flex flex-col"
          style={{ width }}
        >
          <div className="flex items-start justify-between gap-4 px-5 pt-4 pb-3">
            <div>
              <Dialog.Title className="text-[15px] font-semibold">{title}</Dialog.Title>
              {description && <Dialog.Description className="mt-0.5 text-[12.5px] text-mute">{description}</Dialog.Description>}
            </div>
            <Dialog.Close asChild>
              <IconButton label="Close"><X size={15} /></IconButton>
            </Dialog.Close>
          </div>
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-line bg-black/[0.015] px-5 py-3">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Colored monogram used in place of third-party logos (which carry trademark terms). */
export function Monogram({ text, color, size = 28, className }: { text: string; color: string; size?: number; className?: string }) {
  return (
    <span
      className={clsx("inline-flex shrink-0 items-center justify-center rounded-lg font-semibold text-white", className)}
      style={{ width: size, height: size, background: `linear-gradient(145deg, ${color}, ${color}cc)`, fontSize: size * 0.42, boxShadow: `0 4px 10px -4px ${color}88` }}
    >
      {text.slice(0, 2)}
    </span>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-black/[0.04] text-mute">{icon}</div>
      <div className="text-[13.5px] font-medium">{title}</div>
      {children && <div className="max-w-sm text-[12.5px] text-mute">{children}</div>}
    </div>
  );
}

export function Section({ title, actions, children, className }: { title: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={clsx("glass rounded-xl2 p-4", className)}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold">{title}</h3>
        <div className="flex items-center gap-1.5">{actions}</div>
      </div>
      {children}
    </section>
  );
}
