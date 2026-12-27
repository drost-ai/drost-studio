import type { SVGProps } from "react";
import type { Mode } from "./api";

export function DrostRedMark({
  size = 14,
  className,
  ...props
}: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        d="M32 5 L55.38 18.5 L55.38 45.5 L32 59 L8.62 45.5 L8.62 18.5 Z"
        stroke="var(--drost-red, #f2643a)"
        strokeWidth="4.6"
        strokeLinejoin="miter"
      />
      <rect
        x="24"
        y="24"
        width="16"
        height="16"
        fill="var(--drost-red, #f2643a)"
      />
    </svg>
  );
}

export function DrostBlueMark({
  size = 14,
  className,
  ...props
}: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        d="M32 5 L55.38 18.5 L55.38 45.5 L32 59 L8.62 45.5 L8.62 18.5 Z"
        stroke="var(--drost-cyan, #00c6cd)"
        strokeWidth="4.6"
        strokeLinejoin="miter"
      />
      <rect
        x="35"
        y="18.5"
        width="6.5"
        height="27"
        fill="var(--drost-cyan, #00c6cd)"
      />
      <rect
        x="21"
        y="28"
        width="8"
        height="8"
        fill="var(--drost-red, #f2643a)"
      />
    </svg>
  );
}

export function DrostCodingMark({
  size = 14,
  className,
  ...props
}: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        d="M32 5 L55.38 18.5 L55.38 45.5 L32 59 L8.62 45.5 L8.62 18.5 Z"
        stroke="var(--drost-cyan, #00c6cd)"
        strokeWidth="4.6"
        strokeLinejoin="miter"
      />
      <path
        d="M32 18 L44.12 25 L44.12 39 L32 46 L19.88 39 L19.88 25 Z"
        stroke="var(--drost-cyan, #00c6cd)"
        strokeWidth="3.6"
        strokeLinejoin="miter"
      />
    </svg>
  );
}

export function DrostModeMark({
  mode,
  size = 13,
  className,
}: {
  mode: Mode;
  size?: number;
  className?: string;
}) {
  if (mode === "Red") return <DrostRedMark size={size} className={className} />;
  if (mode === "Blue")
    return <DrostBlueMark size={size} className={className} />;
  return <DrostCodingMark size={size} className={className} />;
}
