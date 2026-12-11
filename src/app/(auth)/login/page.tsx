"use client";

import React, { useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Kanban, Lock, Mail, ArrowRight } from "lucide-react";
import { loginWithEmail } from "@/app/actions/auth-actions";
import { DayNightToggleButton, ThemeHeaderMenu } from "@/components/theme/theme-switcher";

function LoginForm() {
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next") || "/";
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(formData: FormData) {
    setPending(true);
    setError(null);
    const res = await loginWithEmail(formData);
    if (res?.error) {
      setError(res.error);
      setPending(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 nb-canvas relative">
      <div className="fixed top-4 right-4 flex items-center gap-2 z-20">
        <DayNightToggleButton />
        <ThemeHeaderMenu />
      </div>

      <div className="nb-panel w-full max-w-md overflow-hidden">
        <div className="px-6 py-5 border-b-2 border-[var(--border)] bg-[var(--surface-2)] flex items-center gap-3.5">
          <div className="h-11 w-11 rounded-[var(--radius-base)] border-2 border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)] flex items-center justify-center shrink-0">
            <Kanban className="h-5 w-5 stroke-[2.4]" />
          </div>
          <div>
            <h1 className="font-display text-xl font-extrabold tracking-tight">Simple Kanban</h1>
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
              YouTube &amp; Instagram Studio
            </p>
          </div>
        </div>

        <div className="p-6 sm:p-7 space-y-5">
          <form action={handleSubmit} className="space-y-4">
            <input type="hidden" name="next" value={nextPath} />

            <div className="space-y-1.5">
              <label
                htmlFor="email"
                className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--muted)] block"
              >
                Email Address
              </label>
              <div className="relative">
                <Mail className="h-4 w-4 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  className="nb-input w-full pl-9 pr-3 py-2.5 text-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="password"
                className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--muted)] block"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="h-4 w-4 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="password"
                  name="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder="••••••••"
                  className="nb-input w-full pl-9 pr-3 py-2.5 text-sm"
                />
              </div>
            </div>

            {error && (
              <div className="rounded-[var(--radius-base)] border-2 border-[var(--border)] bg-[var(--danger)] text-black px-3 py-2 text-xs font-bold">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={pending}
              className="nb-btn w-full bg-[var(--primary)] text-[var(--primary-fg)] py-2.5 px-4 text-sm flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {pending ? "Signing in..." : "Sign In"}
              <ArrowRight className="h-4 w-4 stroke-[2.5]" />
            </button>
          </form>

          <p className="text-xs font-medium text-[var(--muted)] text-center pt-1 border-t-2 border-[var(--border-subtle)]">
            Private workspace. Accounts are provisioned by your studio admin.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen nb-canvas" />}>
      <LoginForm />
    </Suspense>
  );
}
