import React from "react";

interface BrandLogoProps {
  className?: string;
}

/**
 * Crisp Neobrutalist 3-column Kanban mark matching the browser favicon & app icons.
 */
export function BrandLogo({ className = "h-9 w-9" }: BrandLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect x="6" y="6" width="54" height="54" rx="6" fill="#000000" />
      <rect
        x="2"
        y="2"
        width="54"
        height="54"
        rx="6"
        fill="var(--primary)"
        stroke="#000000"
        strokeWidth="4"
      />
      <rect
        x="10"
        y="11"
        width="10"
        height="36"
        rx="2"
        fill="#ffffff"
        stroke="#000000"
        strokeWidth="2.5"
      />
      <rect
        x="24"
        y="11"
        width="10"
        height="24"
        rx="2"
        fill="#ffdc58"
        stroke="#000000"
        strokeWidth="2.5"
      />
      <rect
        x="38"
        y="11"
        width="10"
        height="30"
        rx="2"
        fill="#ffffff"
        stroke="#000000"
        strokeWidth="2.5"
      />
    </svg>
  );
}
