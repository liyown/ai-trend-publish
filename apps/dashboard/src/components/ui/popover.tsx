import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";

import { cn } from "#lib/utils.ts";

function Popover(props: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

function PopoverTrigger(props: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 6,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "dropdown-content-motion z-[var(--z-popover)] w-72 origin-[var(--radix-popover-content-transform-origin)] rounded-[12px] border border-[rgba(17,24,39,0.09)] bg-[rgba(255,255,255,0.96)] p-3 text-[var(--ink)] shadow-[0_14px_36px_-6px_rgba(17,24,39,0.16),0_2px_6px_rgba(17,24,39,0.06)] backdrop-blur-xl outline-none",
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

export { Popover, PopoverContent, PopoverTrigger };
