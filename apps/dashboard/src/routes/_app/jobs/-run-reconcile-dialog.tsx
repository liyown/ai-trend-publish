import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import type { RunSession } from "#platform/api/types.ts";
import {
  buildReconcileResolution,
  type ReconcileDestinationResolution,
} from "#platform/api/runs.ts";
import { AppDialog, AppDialogFooter } from "#components/product/app-dialog.tsx";
import { FormError } from "#components/product/form-error.tsx";
import { FormField } from "#components/product/form-field.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { NativeSelect } from "#components/ui/select.tsx";

export function RunReconcileDialog({
  session,
  pending,
  error,
  onOpenChange,
  onSubmit,
}: {
  session: RunSession | null;
  pending: boolean;
  error: unknown;
  onOpenChange(open: boolean): void;
  onSubmit(resolution: ReconcileDestinationResolution): void;
}) {
  const [outcome, setOutcome] = useState<"not_created" | "created">("not_created");
  const [externalId, setExternalId] = useState("");
  const [url, setUrl] = useState("");
  const [localError, setLocalError] = useState<unknown>(null);

  useEffect(() => {
    setOutcome("not_created");
    setExternalId("");
    setUrl("");
    setLocalError(null);
  }, [session?.id]);

  const destination = session?.destination;
  const accountName = destination?.accountName ?? "发布目的地";
  const handleSubmit = () => {
    try {
      setLocalError(null);
      onSubmit(buildReconcileResolution({ outcome, externalId, url }));
    } catch (submitError) {
      setLocalError(submitError);
    }
  };

  return (
    <AppDialog
      open={Boolean(session)}
      onOpenChange={(open) => {
        if (!pending) onOpenChange(open);
      }}
      title="核销发布结果"
      description={`${accountName} · 需要人工确认渠道侧副作用`}
      size="medium"
    >
      <div className="grid gap-4">
        <p className="text-sm leading-6 text-[var(--muted-strong)]">
          系统无法确认这次发布的外部副作用是否已经发生。请先到渠道后台核对：若渠道侧已产生草稿或文章，选择「已创建」并填写外部
          ID（可选填链接），运行将核销为成功；若确认未产生，选择「未创建」以结束本次目的地并可按需重试。
        </p>
        <FormField label="渠道侧结果" required>
          <NativeSelect
            value={outcome}
            aria-label="渠道侧结果"
            onChange={(event) => setOutcome(event.target.value as "not_created" | "created")}
          >
            <option value="not_created">确认未创建（未产生外部副作用）</option>
            <option value="created">确认已创建（回填渠道侧记录）</option>
          </NativeSelect>
        </FormField>
        {outcome === "created" ? (
          <>
            <FormField
              label="渠道侧外部 ID"
              required
              helper="例如微信 msgId / 草稿 media_id 或平台文章 ID"
            >
              <Input
                value={externalId}
                onChange={(event) => setExternalId(event.target.value)}
                placeholder="填写渠道侧返回的 ID"
              />
            </FormField>
            <FormField label="渠道侧链接（可选）" helper="仅支持 http:// 或 https:// 地址">
              <Input
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://..."
              />
            </FormField>
          </>
        ) : null}
        <FormError error={localError ?? error} />
      </div>
      <AppDialogFooter className="flex justify-end gap-2">
        <Button disabled={pending} onClick={() => onOpenChange(false)}>
          取消
        </Button>
        <Button
          variant="primary"
          loading={pending}
          disabled={outcome === "created" && !externalId.trim()}
          onClick={handleSubmit}
        >
          <ShieldCheck className="size-4" />
          确认核销
        </Button>
      </AppDialogFooter>
    </AppDialog>
  );
}
