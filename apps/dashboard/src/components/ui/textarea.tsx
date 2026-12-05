import * as React from "react";

import { cn } from "#lib/utils.ts";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-[var(--radius-sm)] border border-[rgba(17,24,39,0.12)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--ink)] shadow-[0_1px_1.5px_rgba(17,24,39,0.025)] outline-none transition-[border-color,box-shadow,background-color] duration-150 ease-[var(--ease-standard)] hover:border-[rgba(17,24,39,0.22)] placeholder:text-[var(--muted)] focus-visible:border-[rgba(17,24,39,0.42)] focus-visible:ring-[3px] focus-visible:ring-[rgba(17,24,39,0.08)] disabled:cursor-not-allowed disabled:bg-[var(--surface-2)] disabled:text-[var(--muted)] disabled:opacity-70 aria-invalid:border-[var(--danger)] aria-invalid:ring-[3px] aria-invalid:ring-[color-mix(in_srgb,var(--danger)_18%,transparent)] md:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
