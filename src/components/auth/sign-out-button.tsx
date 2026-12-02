"use client";

import React from "react";
import { useFormStatus } from "react-dom";
import { Loader2, LogOut } from "lucide-react";
import { signOutAction } from "@/app/actions/auth-actions";

interface SignOutSubmitProps {
  label: string;
  showLabelOnMobile: boolean;
  iconOnly: boolean;
  className: string;
}

function SignOutSubmitButton({
  label,
  showLabelOnMobile,
  iconOnly,
  className,
}: SignOutSubmitProps) {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      title={pending ? "Logging out..." : label}
      aria-label={pending ? "Logging out..." : label}
      className={className}
    >
      {pending ? (
        <Loader2 className="h-4 w-4 animate-spin shrink-0" />
      ) : (
        <LogOut className="h-4 w-4 shrink-0" />
      )}
      {!iconOnly && (
        <span className={showLabelOnMobile ? "inline" : "hidden sm:inline"}>
          {pending ? "Logging out..." : label}
        </span>
      )}
    </button>
  );
}

interface SignOutButtonProps {
  label?: string;
  showLabelOnMobile?: boolean;
  iconOnly?: boolean;
  className?: string;
}

export function SignOutButton({
  label = "Log out",
  showLabelOnMobile = false,
  iconOnly = false,
  className = "inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2 text-xs font-medium text-[var(--muted)] hover:text-[var(--fg)] hover:border-[var(--primary)] transition disabled:opacity-60",
}: SignOutButtonProps) {
  return (
    <form action={signOutAction}>
      <SignOutSubmitButton
        label={label}
        showLabelOnMobile={showLabelOnMobile}
        iconOnly={iconOnly}
        className={className}
      />
    </form>
  );
}
