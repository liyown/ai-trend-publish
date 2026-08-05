import { useState } from "react";

import { notifications } from "#components/product/notifications.ts";
import { Button } from "#components/ui/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "#components/ui/popover.tsx";

export function DeleteConfirmationPopover({
  name,
  description,
  onConfirm,
}: {
  name: string;
  description?: string;
  onConfirm(): unknown;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  const changeOpen = (nextOpen: boolean) => {
    if (pending) return;
    setOpen(nextOpen);
  };

  const remove = async () => {
    if (pending) return;
    setPending(true);
    try {
      await onConfirm();
      setOpen(false);
      notifications.success("删除成功", `“${name}”已删除。`);
    } catch (nextError) {
      notifications.error("删除失败", nextError);
    } finally {
      setPending(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost">删除</Button>
      </PopoverTrigger>
      <PopoverContent align="end" side="top" collisionPadding={12}>
        <div className="grid gap-3">
          <div className="grid min-w-0 gap-1">
            <p className="break-words text-sm font-semibold">删除“{name}”？</p>
            <p className="break-words text-xs leading-5 text-[var(--muted-strong)]">
              {description ?? "删除后无法恢复。"}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button size="sm" disabled={pending} onClick={() => changeOpen(false)}>
              取消
            </Button>
            <Button size="sm" variant="destructive" loading={pending} onClick={() => void remove()}>
              确认删除
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
