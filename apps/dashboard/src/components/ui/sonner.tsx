import type { CSSProperties } from "react";
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="light"
      position="top-right"
      closeButton
      gap={8}
      visibleToasts={4}
      duration={4_500}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4 text-[var(--success)]" />,
        info: <InfoIcon className="size-4 text-[var(--info)]" />,
        warning: <TriangleAlertIcon className="size-4 text-[var(--warning)]" />,
        error: <OctagonXIcon className="size-4 text-[var(--danger)]" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "rgba(255, 255, 255, 0.94)",
          "--normal-text": "var(--ink)",
          "--normal-border": "rgba(17, 24, 39, 0.09)",
          "--border-radius": "12px",
        } as CSSProperties
      }
      toastOptions={{
        classNames: {
          toast:
            "font-sans backdrop-blur-xl shadow-[0_12px_32px_-4px_rgba(17,24,39,0.15),0_2px_6px_rgba(17,24,39,0.06)]",
          title: "text-sm font-semibold tracking-[-0.01em]",
          description: "text-xs leading-5 text-[var(--muted-strong)]",
        },
      }}
      {...props}
    />
  );
}
