import { useEffect, useRef, useState, type ReactNode } from "react";
import { CircleHelp } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function Panel({ title, children, right }: { title?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="rounded-sm border border-border bg-surface">
      {title ? (
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
          <h2 className="font-display text-[11px] font-bold tracking-[0.18em] text-foreground uppercase">{title}</h2>
          {right}
        </header>
      ) : null}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Field({ label, hint, explanation, children }: { label: string; hint?: string; explanation?: ReactNode; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="inline-flex items-center gap-1.5 font-semibold">
        {label}
        {explanation ? <FieldExplanation label={label}>{explanation}</FieldExplanation> : null}
      </span>
      {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
      <div className="mt-1">{children}</div>
    </label>
  );
}

function FieldExplanation({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = () => { if (closeTimer.current) clearTimeout(closeTimer.current); closeTimer.current = null; };
  const show = () => { cancelClose(); setOpen(true); };
  const hideAfterHover = () => { cancelClose(); closeTimer.current = setTimeout(() => setOpen(false), 150); };
  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);

  return (
    <Popover open={open} onOpenChange={(next) => { cancelClose(); setOpen(next); }}>
      <span onMouseEnter={show} onMouseLeave={hideAfterHover}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Explain ${label}`}
            onClick={(e) => { e.preventDefault(); show(); }}
            className="rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <CircleHelp className="size-3.5" aria-hidden />
          </button>
        </PopoverTrigger>
      </span>
      <PopoverContent
        side="top"
        align="start"
        role="dialog"
        aria-label={label}
        onMouseEnter={show}
        onMouseLeave={hideAfterHover}
        className="w-80 max-w-[calc(100vw-2rem)] space-y-2 text-xs leading-relaxed"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

export const inputCls = "num h-9 w-full rounded-sm border border-input bg-background px-2.5 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring";

export function Chip({ on, onClick, children, disabled, small }: { on: boolean; onClick: () => void; children: ReactNode; disabled?: boolean; small?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      className={`rounded-sm border font-semibold uppercase transition-colors disabled:opacity-40 ${
        small ? "px-1.5 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs"
      } ${
        on ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:border-primary hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

export const tone = (n: number) => (n >= 0 ? "text-bid" : "text-ask");
