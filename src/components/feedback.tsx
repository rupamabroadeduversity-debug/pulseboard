"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertTriangle, CheckCircle2, Info, Trash2, X, XCircle, type LucideIcon } from "lucide-react";
import type { ActionState } from "@/lib/actions";
import { Button, cx } from "./ui";

// ---------- Types ----------

export type Tone = "success" | "warning" | "error" | "info";

export type ToastInput = { tone: Tone; title: string; message?: ReactNode; durationMs?: number };
type ToastItem = ToastInput & { id: number };

export type ConfirmOptions = {
  title: string;
  description?: ReactNode;
  /** Short list shown in a box (e.g. the projects a bulk deploy includes). */
  items?: ReactNode[];
  confirmLabel?: string;
  cancelLabel?: string;
  /** danger = destructive (red button, Cancel focused); warning = production-affecting; default = neutral. */
  tone?: "default" | "warning" | "danger";
  icon?: LucideIcon;
};

type Feedback = {
  toast: (t: ToastInput) => void;
  confirm: (o: ConfirmOptions) => Promise<boolean>;
};

const FeedbackContext = createContext<Feedback | null>(null);

export function useFeedback(): Feedback {
  const ctx = useContext(FeedbackContext);
  if (!ctx) throw new Error("useFeedback must be used inside <FeedbackProvider>");
  return ctx;
}

/** Shows a toast for a server action result. Returns true when it succeeded. */
export function useActionToast() {
  const { toast } = useFeedback();
  return useCallback(
    (state: ActionState | null | undefined, titles: { success: string; error: string; warning?: string }) => {
      if (!state) return false;
      if (state.error) {
        toast({ tone: "error", title: titles.error, message: state.error });
        return false;
      }
      if (state.tone === "warning") {
        toast({ tone: "warning", title: titles.warning ?? titles.success, message: state.message });
        return true;
      }
      toast({ tone: "success", title: titles.success, message: state.message });
      return true;
    },
    [toast],
  );
}

// ---------- Provider ----------

const TONES: Record<Tone, { icon: LucideIcon; iconClass: string; bar: string }> = {
  success: { icon: CheckCircle2, iconClass: "text-good-text", bar: "bg-good" },
  warning: { icon: AlertTriangle, iconClass: "text-warn-text", bar: "bg-warn" },
  error: { icon: XCircle, iconClass: "text-bad-text", bar: "bg-bad" },
  info: { icon: Info, iconClass: "text-accent-text", bar: "bg-accent" },
};

type PendingConfirm = ConfirmOptions & { resolve: (ok: boolean) => void };

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dialog, setDialog] = useState<PendingConfirm | null>(null);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const toast = useCallback((t: ToastInput) => {
    const id = nextId.current++;
    setToasts((ts) => [...ts.slice(-3), { ...t, id }]); // at most 4 on screen
  }, []);
  const confirm = useCallback(
    (o: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setDialog((prev) => {
          prev?.resolve(false);
          return { ...o, resolve };
        });
      }),
    [],
  );
  const close = useCallback((ok: boolean) => {
    setDialog((d) => {
      d?.resolve(ok);
      return null;
    });
  }, []);

  const value = useMemo(() => ({ toast, confirm }), [toast, confirm]);

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      {dialog ? <ConfirmDialog options={dialog} onClose={close} /> : null}
      <section
        aria-label="Notifications"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-4 sm:inset-x-auto sm:right-0 sm:items-end sm:p-6"
      >
        {toasts.map((t) => (
          <Toast key={t.id} toast={t} onDismiss={() => dismiss(t.id)} />
        ))}
      </section>
    </FeedbackContext.Provider>
  );
}

// ---------- Toast ----------

function Toast({ toast, onDismiss }: { toast: ToastItem; onDismiss: () => void }) {
  const { icon: Icon, iconClass, bar } = TONES[toast.tone];
  const duration = toast.durationMs ?? (toast.tone === "error" ? 10_000 : toast.tone === "warning" ? 8_000 : 5_000);
  const [paused, setPaused] = useState(false);
  const remaining = useRef(duration);
  const startedAt = useRef(0);

  useEffect(() => {
    if (paused) return;
    startedAt.current = Date.now();
    const t = setTimeout(onDismiss, remaining.current);
    return () => {
      clearTimeout(t);
      remaining.current -= Date.now() - startedAt.current;
    };
  }, [paused, onDismiss]);

  return (
    <div
      role={toast.tone === "error" ? "alert" : "status"}
      aria-live={toast.tone === "error" ? "assertive" : "polite"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="toast-in pointer-events-auto relative w-full max-w-sm overflow-hidden rounded-xl border border-border-strong bg-surface shadow-[0_12px_32px_-8px_rgb(0_0_0/0.45)]"
    >
      <div className="flex items-start gap-3 px-4 py-3.5">
        <Icon className={cx("mt-0.5 size-[18px] shrink-0", iconClass)} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-fg">{toast.title}</p>
          {toast.message ? <div className="mt-0.5 text-[13px] leading-snug break-words text-muted">{toast.message}</div> : null}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="-mr-1 -mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-subtle hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
          aria-label="Dismiss notification"
        >
          <X className="size-4" />
        </button>
      </div>
      <div
        className={cx("toast-timer absolute bottom-0 left-0 h-0.5 w-full origin-left opacity-70", bar)}
        style={{ animationDuration: `${duration}ms`, animationPlayState: paused ? "paused" : "running" }}
        aria-hidden
      />
    </div>
  );
}

// ---------- Confirm dialog ----------

const DIALOG_TONES = {
  default: { icon: Info, wrap: "bg-accent-soft text-accent-text", button: "primary" as const },
  warning: { icon: AlertTriangle, wrap: "bg-warn-soft text-warn-text", button: "primary" as const },
  danger: { icon: Trash2, wrap: "bg-bad-soft text-bad-text", button: "destructive" as const },
};

function ConfirmDialog({ options, onClose }: { options: PendingConfirm; onClose: (ok: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const tone = DIALOG_TONES[options.tone ?? "default"];
  const Icon = options.icon ?? tone.icon;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const opener = document.activeElement as HTMLElement | null;
    d.showModal();
    return () => opener?.focus?.();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-title"
      aria-describedby={options.description ? "confirm-desc" : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose(false);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(false); // backdrop click
      }}
      className="dialog-in m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-border-strong bg-surface p-0 text-fg shadow-[0_24px_64px_-12px_rgb(0_0_0/0.6)] backdrop:bg-black/60 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex gap-4 p-6">
        <span className={cx("inline-flex size-10 shrink-0 items-center justify-center rounded-full", tone.wrap)}>
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="confirm-title" className="text-base font-semibold text-fg">
            {options.title}
          </h2>
          {options.description ? (
            <div id="confirm-desc" className="mt-1.5 text-sm leading-relaxed text-muted">
              {options.description}
            </div>
          ) : null}
          {options.items?.length ? (
            <ul className="mt-3 max-h-48 space-y-1 overflow-y-auto rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-fg">
              {options.items.map((it, i) => (
                <li key={i} className="flex min-w-0 items-center gap-2">
                  <span className="size-1.5 shrink-0 rounded-full bg-subtle" aria-hidden />
                  <span className="min-w-0 truncate">{it}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
      <div className="flex flex-col-reverse gap-2 border-t border-border bg-surface-2/50 px-6 py-4 sm:flex-row sm:justify-end">
        <Button autoFocus={options.tone === "danger"} onClick={() => onClose(false)}>
          {options.cancelLabel ?? "Cancel"}
        </Button>
        <Button
          autoFocus={options.tone !== "danger"}
          variant={tone.button}
          onClick={() => onClose(true)}
        >
          {options.confirmLabel ?? "Confirm"}
        </Button>
      </div>
    </dialog>
  );
}
