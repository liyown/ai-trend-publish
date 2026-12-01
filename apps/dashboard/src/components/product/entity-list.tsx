import type React from "react";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { EmptyState } from "#components/product/empty-state.tsx";
import { SetupObjectList } from "#components/product/setup-page-frame.tsx";
import { DeleteConfirmationPopover } from "#components/product/delete-confirmation-popover.tsx";

export function EntityList({
  title,
  description,
  action,
  compact,
  summary,
  empty,
  emptyTitle,
  emptyDescription,
  emptyAction,
  pagination,
  children,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  compact?: boolean;
  summary?: React.ReactNode;
  empty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  pagination?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <SetupObjectList
      title={title}
      description={description}
      action={action}
      compact={compact}
      summary={summary}
    >
      {empty ? (
        <EmptyState
          title={emptyTitle ?? "暂无内容"}
          description={emptyDescription ?? "创建第一个对象后会显示在这里。"}
          action={emptyAction}
        />
      ) : (
        children
      )}
      {pagination}
    </SetupObjectList>
  );
}

export function EntityRow({
  title,
  description,
  status,
  meta,
  onOpen,
  onEdit,
  onDelete,
  deleteDescription,
  children,
}: {
  title: string;
  description: string;
  status?: "ready" | "disabled" | "warning";
  meta?: React.ReactNode;
  onOpen?: () => void;
  onEdit?: () => void;
  onDelete?: () => unknown;
  deleteDescription?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="grid min-w-0 gap-3 px-4 py-3.5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center sm:px-5">
      {onOpen ? (
        <button
          type="button"
          className="min-w-0 rounded-[var(--radius-xs)] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
          onClick={onOpen}
        >
          <EntityRowSummary title={title} description={description} status={status} meta={meta} />
        </button>
      ) : (
        <div className="min-w-0">
          <EntityRowSummary title={title} description={description} status={status} meta={meta} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5 lg:justify-end [&_button]:min-h-8 [&_button]:px-2.5 [&_button]:text-xs">
        {children}
        {onEdit ? (
          <Button variant="ghost" onClick={onEdit}>
            编辑
          </Button>
        ) : null}
        {onDelete ? (
          <DeleteConfirmationPopover
            name={title}
            description={deleteDescription}
            onConfirm={onDelete}
          />
        ) : null}
      </div>
    </div>
  );
}

function EntityRowSummary({
  title,
  description,
  status,
  meta,
}: {
  title: string;
  description: string;
  status?: "ready" | "disabled" | "warning";
  meta?: React.ReactNode;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="truncate text-sm font-semibold text-[var(--ink)]">{title}</h3>
        {status && status !== "ready" ? (
          <Badge tone={status === "warning" ? "warning" : "neutral"}>
            {status === "warning" ? "需处理" : "已停用"}
          </Badge>
        ) : null}
        {meta}
      </div>
      <p className="mt-1 max-w-[90ch] text-xs leading-5 text-[var(--muted-strong)]">
        {description}
      </p>
    </>
  );
}
