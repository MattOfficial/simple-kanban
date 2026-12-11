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
        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
      ) : (
        <LogOut className="h-3.5 w-3.5 shrink-0" />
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
  className = "nb-btn-sm inline-flex items-center gap-1.5 bg-[var(--surface-2)] px-2.5 py-1.5 text-xs text-[var(--fg)] disabled:opacity-60",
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
