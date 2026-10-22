import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { UNDO_TOAST_MS } from '@shared/items.ts';

interface ToastSpec {
  text: string;
  /** Shows a "ביטול" button that calls this. */
  undo?: () => void | Promise<void>;
  ms?: number;
}
interface ToastEntry extends ToastSpec {
  id: number;
}

const ToastContext = createContext<(t: ToastSpec | string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const seq = useRef(0);

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);

  const show = useCallback(
    (spec: ToastSpec | string) => {
      const t: ToastEntry = { ...(typeof spec === 'string' ? { text: spec } : spec), id: ++seq.current };
      setToasts((ts) => [...ts.slice(-2), t]);
      setTimeout(() => dismiss(t.id), t.ms ?? UNDO_TOAST_MS);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div className="toast" key={t.id}>
            <span>{t.text}</span>
            {t.undo && (
              <button
                onClick={async () => {
                  dismiss(t.id);
                  await t.undo?.();
                }}
              >
                ביטול
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

/** Shows an error message from a thrown value. */
export function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return 'משהו השתבש';
}
