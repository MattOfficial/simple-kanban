"use client";

import React, { createContext, useCallback, useContext, useState } from "react";
import { AlertCircle, Check, Info, X } from "lucide-react";

interface ToastMessage {
  id: string;
  text: string;
  tone: "success" | "error" | "info";
}

interface ToastContextValue {
  showToast: (text: string, tone?: "success" | "error" | "info") => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const showToast = useCallback((text: string, tone: "success" | "error" | "info" = "success") => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev, { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2600);
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div className="fixed bottom-20 md:bottom-5 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="nb-card pointer-events-auto flex items-center gap-2.5 px-3 py-2.5 text-xs font-bold"
          >
            <span
              className={`h-6 w-6 rounded-[4px] border-2 border-[var(--border)] flex items-center justify-center shrink-0 text-black ${
                t.tone === "error"
                  ? "bg-[var(--danger)]"
                  : t.tone === "info"
                    ? "bg-[var(--primary)]"
                    : "bg-[var(--success)]"
              }`}
            >
              {t.tone === "error" ? (
                <AlertCircle className="h-3.5 w-3.5" />
              ) : t.tone === "info" ? (
                <Info className="h-3.5 w-3.5" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
            </span>
            <span className="flex-1 leading-snug">{t.text}</span>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="p-1 rounded-[4px] border border-transparent hover:border-[var(--border)] text-[var(--muted)] hover:text-[var(--fg)]"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
