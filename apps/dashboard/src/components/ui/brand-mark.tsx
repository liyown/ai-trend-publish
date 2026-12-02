import type { SVGProps } from "react";
import { cn } from "#lib/utils.ts";

/** TrendPublish 品牌图形标识，与 public/favicon.svg 保持完全一致。 */
export function BrandMark({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      aria-hidden="true"
      className={cn("size-8 shrink-0", className)}
      {...props}
    >
      <rect width="64" height="64" rx="16" fill="#101114" />
      <path fill="#fff" d="M16 19h32v8H36v21h-8V27H16z" />
      <path fill="#e85f35" d="M41 33h7a10 10 0 0 1-10 10h-2v-7h2a3 3 0 0 0 3-3z" />
    </svg>
  );
}
