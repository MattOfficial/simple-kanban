"use client";

import React, { useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Kanban, Lock, Mail, ArrowRight } from "lucide-react";
import { loginWithEmail } from "@/app/actions/auth-actions";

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
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg)]">
      <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8 shadow-xl space-y-6">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center">
            <Kanban className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold">Simple Kanban</h1>
            <p className="text-xs text-[var(--muted)]">
              YouTube &amp; Instagram Studio Workflow
            </p>
          </div>
        </div>

        <form action={handleSubmit} className="space-y-4">
          <input type="hidden" name="next" value={nextPath} />

          <div className="space-y-1.5">
            <label htmlFor="email" className="text-xs font-medium text-[var(--muted)] block">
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
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] pl-9 pr-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="password" className="text-xs font-medium text-[var(--muted)] block">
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
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] pl-9 pr-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-2 text-xs text-[var(--danger)]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] py-2.5 px-4 text-sm font-semibold flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-60 transition"
          >
            {pending ? "Signing in..." : "Sign In"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <p className="text-xs text-[var(--muted)] text-center">
          Private workspace. Accounts are provisioned by your studio admin.
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--bg)]" />}>
      <LoginForm />
    </Suspense>
  );
}
