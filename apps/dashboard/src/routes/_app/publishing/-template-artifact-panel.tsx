import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Braces,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Eye,
  FileText,
  History,
  ImagePlus,
  Layers3,
  Loader2,
  MessageSquareText,
  Plus,
  Save,
} from "lucide-react";
import type {
  ChannelPublicationTemplate,
  ChatArtifact,
  ChatArtifactPreview,
  ChatSession,
} from "#platform/api/types.ts";
import {
  uploadChannelTemplateAsset,
  type UploadedChannelTemplateAsset,
} from "#platform/api/channel-templates.ts";
import { confirmChatArtifact, previewChatArtifact } from "#platform/api/chatbots.ts";
import { listContentPackages } from "#platform/api/articles.ts";
import { ArtifactWorkspace } from "#components/product/chatbot/chatbot-surface.tsx";
import { mergeChatArtifacts } from "#components/product/chatbot/use-chat-session-controller.ts";
import { AppDialog, AppDialogFooter } from "#components/product/app-dialog.tsx";
import { FormField } from "#components/product/form-field.tsx";
import { notifications } from "#components/product/notifications.ts";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "#components/ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu.tsx";
import { Input } from "#components/ui/input.tsx";
import { NativeSelect } from "#components/ui/select.tsx";

export function TemplateAuthoringMenu({
  disabled,
  onSelect,
}: {
  disabled?: boolean;
  onSelect(method: "history" | "consultation"): void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="primary" disabled={disabled}>
          <Plus className="size-4" />
          制作模板
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>选择制作方式</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="items-start py-2.5" onSelect={() => onSelect("history")}>
          <History className="mt-0.5 size-4" />
          <span className="min-w-0">
            <strong className="block text-sm font-medium">参考公众号</strong>
            <span className="mt-0.5 block text-xs leading-5 text-[var(--muted-strong)]">
              研究公众号和代表文章的历史排版。
            </span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem className="items-start py-2.5" onSelect={() => onSelect("consultation")}>
          <MessageSquareText className="mt-0.5 size-4" />
          <span className="min-w-0">
            <strong className="block text-sm font-medium">咨询排版风格</strong>
            <span className="mt-0.5 block text-xs leading-5 text-[var(--muted-strong)]">
              通过自由对话逐步确定视觉方向。
            </span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TemplateCandidateEmptyState() {
  return (
    <div className="grid h-full min-h-0 place-items-center bg-[var(--surface-2)] p-6 text-center">
      <div className="max-w-[38ch]">
        <Layers3 className="mx-auto size-5 text-[var(--muted)]" />
        <p className="mt-3 text-sm font-medium text-[var(--ink)]">候选与预览会显示在这里</p>
        <p className="mt-1 text-xs leading-5 text-[var(--muted-strong)]">
          在左侧说明排版方向。Agent 提交首个候选后，右侧可以切换版本、生成手机预览并保存模板。
        </p>
      </div>
    </div>
  );
}

export function TemplateAssetUpload({
  channel,
  publicationType,
  disabled,
  onUploaded,
}: {
  channel: string;
  publicationType: string;
  disabled?: boolean;
  onUploaded(asset: UploadedChannelTemplateAsset): Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: (file: File) =>
      uploadChannelTemplateAsset(file, {
        channel,
        publicationType,
        alt: file.name.replace(/\.[^.]+$/, "").trim() || "模板固定素材",
      }),
    onSuccess: ({ asset }) => {
      notifications.success("固定素材已上传", "资源信息已发送给模板 Agent。");
      void onUploaded(asset);
    },
    onError: (error) => notifications.error("上传固定素材失败", error),
  });

  return (
    <div className="flex min-w-0 items-center gap-2">
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) upload.mutate(file);
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        loading={upload.isPending}
        disabled={disabled}
        title="上传背景、纹理或装饰图片，最大 10MB"
        onClick={() => inputRef.current?.click()}
      >
        {!upload.isPending ? <ImagePlus className="size-3.5" /> : null}
        上传固定素材
      </Button>
      <span className="hidden truncate text-[11px] text-[var(--muted-strong)] sm:inline">
        PNG / JPEG / GIF / WebP，最大 10MB
      </span>
    </div>
  );
}

export function TemplateArtifactPanel({
  session,
  template,
  artifacts,
  artifact,
  onSelect,
  onChanged,
  onArtifactUpdated,
  onSaved,
}: {
  session: ChatSession;
  template?: ChannelPublicationTemplate;
  artifacts: ChatArtifact[];
  artifact: ChatArtifact;
  onSelect(id: string): void;
  onChanged(): Promise<void>;
  onArtifactUpdated(artifact: ChatArtifact): void;
  onSaved(): Promise<void>;
}) {
  const [previewDialogOpen, setPreviewDialogOpen] = useState(false);
  const [previewViewerOpen, setPreviewViewerOpen] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [contentPackageId, setContentPackageId] = useState("");
  const [previewStageLabel, setPreviewStageLabel] = useState("正在启动微信排版 Agent");
  const [name, setName] = useState(template?.name ?? "");
  const [description, setDescription] = useState(template?.description ?? "");
  const [selectedPreviewId, setSelectedPreviewId] = useState(
    () => previewKey(artifactPreviewHistory(artifact).at(-1)) ?? "",
  );
  const packages = useQuery({
    queryKey: ["content-packages", "chat-template-preview"],
    queryFn: () => listContentPackages(1, 100),
  });
  const preview = useMutation({
    mutationFn: (packageId: string) =>
      previewChatArtifact(session.id, artifact.id, packageId, {
        onProgress: (progress) => setPreviewStageLabel(progress.label),
      }),
    onMutate: (packageId) => {
      setPreviewDialogOpen(false);
      setSelectedPreviewId(`pending:${packageId}`);
      setPreviewStageLabel("正在启动微信排版 Agent");
    },
    onSuccess: ({ artifact: updatedArtifact }) => {
      onArtifactUpdated(updatedArtifact);
      const latest = artifactPreviewHistory(updatedArtifact).at(-1);
      if (latest) setSelectedPreviewId(previewKey(latest) ?? "");
      notifications.success("模板预览已生成", "可以在候选的预览结果中查看。");
      void onChanged().catch((error) => notifications.error("刷新预览列表失败", error));
    },
    onError: (error) => {
      setSelectedPreviewId(previewKey(artifactPreviewHistory(artifact).at(-1)) ?? "");
      notifications.error("模板预览失败", error);
    },
  });
  const returnedArtifact = preview.data?.artifact;
  const displayedArtifact = returnedArtifact
    ? (mergeChatArtifacts([artifact], returnedArtifact)[0] ?? artifact)
    : artifact;
  const previewRecords = artifactPreviewHistory(displayedArtifact);
  const selectedRecord =
    previewRecords.find((item) => previewKey(item) === selectedPreviewId) ?? previewRecords.at(-1);
  const selectedPreviewExpired = selectedRecord
    ? Date.parse(selectedRecord.expiresAt) <= Date.now()
    : true;

  useEffect(() => {
    if (preview.isPending) return;
    const latest = previewRecords.at(-1);
    if (latest && !previewRecords.some((item) => previewKey(item) === selectedPreviewId)) {
      setSelectedPreviewId(previewKey(latest) ?? "");
    }
  }, [preview.isPending, previewRecords, selectedPreviewId]);

  const confirm = useMutation({
    mutationFn: () =>
      confirmChatArtifact(session.id, artifact.id, {
        receipt: selectedRecord!.receipt,
        name: template?.name ?? name,
        description: description || undefined,
        templateId: template?.id,
        revision: template?.revision,
      }),
    onSuccess: async () => {
      setSaveDialogOpen(false);
      await onChanged();
      await onSaved();
      notifications.success("模板版本已保存", "保存不会自动激活，可以继续对话优化。");
    },
    onError: (error) => notifications.error("保存模板版本失败", error),
  });
  const result = selectedRecord?.result as
    | {
        content?: TemplatePreviewResult;
        prompt?: string;
        outputMode?: "prompt_only" | "prompt_with_dsl";
        dynamicExample?: boolean;
        layout?: {
          assets?: Array<{ id: string; alt?: string }>;
          assetSlots?: Array<{ id: string; description?: string; required?: boolean }>;
          components?: Record<string, { kind?: string }>;
        };
      }
    | undefined;
  const html = result?.content?.html;
  const outputMode =
    artifact.payload.outputMode === "prompt_with_dsl" ? "prompt_with_dsl" : "prompt_only";

  return (
    <ArtifactWorkspace artifacts={artifacts} currentArtifactId={artifact.id} onSelect={onSelect}>
      <div className="min-w-0">
        <section className="border-b border-[var(--border)]">
          <div className="flex min-w-0 items-start justify-between gap-4 px-5 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-semibold text-[var(--ink)]">候选定义</h4>
                <Badge tone={outputMode === "prompt_with_dsl" ? "accent" : "info"}>
                  {outputMode === "prompt_with_dsl" ? "固定 DSL" : "动态 HTML"}
                </Badge>
              </div>
              <p className="mt-1 line-clamp-2 max-w-[90ch] text-xs leading-5 text-[var(--muted-strong)]">
                {typeof artifact.payload.designSummary === "string"
                  ? artifact.payload.designSummary
                  : ""}
              </p>
            </div>
          </div>
          <div
            className={
              outputMode === "prompt_with_dsl"
                ? "grid border-t border-[var(--border)] lg:grid-cols-2 lg:divide-x lg:divide-[var(--border)]"
                : "border-t border-[var(--border)]"
            }
          >
            <section className="min-w-0 px-5 py-3">
              <h5 className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
                <FileText className="size-3.5 text-[var(--muted-strong)]" />
                排版提示词
              </h5>
              <pre className="mt-2 h-64 max-w-full overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words text-xs leading-5 text-[var(--muted-strong)] [overflow-wrap:anywhere]">
                {typeof artifact.payload.prompt === "string" ? artifact.payload.prompt : ""}
              </pre>
            </section>
            {outputMode === "prompt_with_dsl" ? (
              <section className="min-w-0 border-t border-[var(--border)] px-5 py-3 lg:border-t-0">
                <h5 className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
                  <Braces className="size-3.5 text-[var(--accent)]" />
                  微信布局 DSL
                </h5>
                <pre className="mt-2 max-h-44 max-w-full overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-5 text-[var(--muted-strong)]">
                  {JSON.stringify(artifact.payload.dsl ?? {}, null, 2)}
                </pre>
              </section>
            ) : null}
          </div>
        </section>
        <section>
          <div className="flex min-w-0 items-center justify-between gap-4 border-b border-[var(--border)] px-5 py-2.5">
            <div className="flex min-w-0 items-baseline gap-2">
              <h4 className="text-sm font-semibold text-[var(--ink)]">预览结果</h4>
              <p className="truncate text-xs text-[var(--muted-strong)]">
                {previewRecords.length} 条已完成记录
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {artifact.status !== "confirmed" && selectedRecord ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={selectedPreviewExpired}
                  title={selectedPreviewExpired ? "最新预览回执已过期，请重新生成预览" : undefined}
                  onClick={() => setSaveDialogOpen(true)}
                >
                  <Save className="size-3.5" />
                  保存模板
                </Button>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                loading={preview.isPending}
                disabled={preview.isPending}
                onClick={() => setPreviewDialogOpen(true)}
              >
                {!preview.isPending ? <Eye className="size-3.5" /> : null}
                {preview.isPending ? "生成中" : "生成预览"}
              </Button>
            </div>
          </div>
          <div className="border-b border-[var(--border)]">
            {preview.isPending ? (
              <div className="flex min-w-0 items-center gap-2.5 px-5 py-2.5 text-sm">
                <Loader2 className="size-4 shrink-0 animate-spin text-[var(--accent)]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-[var(--ink)]">
                    {contentPackageTitle(packages.data?.items, preview.variables)}
                  </p>
                  <p
                    className="mt-0.5 text-xs text-[var(--muted-strong)]"
                    role="status"
                    aria-live="polite"
                  >
                    {previewStageLabel}
                  </p>
                </div>
                <Badge tone="info">生成中</Badge>
              </div>
            ) : null}
            {[...previewRecords].reverse().map((item, index) => {
              const key = previewKey(item)!;
              const expired = Date.parse(item.expiresAt) <= Date.now();
              return (
                <button
                  key={key}
                  type="button"
                  className="flex min-w-0 w-full items-center gap-2.5 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 text-left transition-colors first:border-t-0 hover:bg-[var(--surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus)]"
                  onClick={() => {
                    setSelectedPreviewId(key);
                    setPreviewViewerOpen(true);
                  }}
                >
                  <Eye className="size-4 shrink-0 text-[var(--muted)]" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-[var(--ink)]">
                      {contentPackageTitle(packages.data?.items, item.contentPackageId)}
                    </span>
                    <span className="mt-0.5 block text-xs text-[var(--muted-strong)]">
                      {previewCreatedAt(item, displayedArtifact)} · 手机端文章预览
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-[var(--muted-strong)]">
                    {expired ? "回执过期" : index === 0 ? "最新" : "已完成"}
                  </span>
                  <ChevronRight className="size-3.5 shrink-0 text-[var(--muted)]" />
                </button>
              );
            })}
            {!preview.isPending && previewRecords.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <Eye className="mx-auto size-5 text-[var(--muted)]" />
                <p className="mt-2 text-sm font-medium text-[var(--ink)]">还没有预览结果</p>
                <p className="mt-1 text-xs text-[var(--muted-strong)]">
                  点击“生成预览”，选择一篇真实内容进行检查。
                </p>
              </div>
            ) : null}
          </div>
        </section>
        <Dialog open={previewViewerOpen} onOpenChange={setPreviewViewerOpen}>
          <DialogContent
            showCloseButton={false}
            className="grid h-[min(780px,calc(100dvh-32px))] w-[min(410px,calc(100vw-24px))] max-w-[410px] grid-rows-[44px_minmax(0,1fr)] gap-0 overflow-hidden rounded-[20px] border border-[var(--border-strong)] bg-white p-0 shadow-[0_18px_52px_rgba(20,20,24,0.20)] sm:max-w-[410px]"
          >
            <div className="grid grid-cols-[36px_minmax(0,1fr)_36px] items-center border-b border-[#e7e7e7] px-2 text-[#181818]">
              <DialogClose asChild>
                <button
                  type="button"
                  aria-label="关闭预览"
                  className="grid size-8 place-items-center rounded-[var(--radius-sm)] transition-colors hover:bg-[#f4f4f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
                >
                  <ChevronLeft className="size-5" />
                </button>
              </DialogClose>
              <DialogTitle className="truncate text-center text-sm font-semibold leading-5">
                公众号文章
              </DialogTitle>
              <Ellipsis className="size-5 justify-self-center" aria-hidden="true" />
              <DialogDescription className="sr-only">
                {selectedRecord
                  ? contentPackageTitle(packages.data?.items, selectedRecord.contentPackageId)
                  : "微信文章手机端预览"}
              </DialogDescription>
            </div>
            {selectedRecord && html ? (
              <iframe
                title="微信文章手机端预览"
                sandbox=""
                srcDoc={`<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: http: https:; style-src 'unsafe-inline'; font-src data: http: https:; base-uri 'none'; form-action 'none'"><style>*,*::before,*::after{box-sizing:border-box}body *{max-width:100%}img{max-width:100%;height:auto}table{max-width:100%;border-collapse:collapse}</style></head><body style="margin:16px;background:#fff">${html}</body></html>`}
                className="min-h-0 size-full bg-white"
              />
            ) : (
              <div className="grid min-h-0 place-items-center px-6 text-center text-sm text-[var(--muted-strong)]">
                当前预览没有可展示的 HTML
              </div>
            )}
          </DialogContent>
        </Dialog>
        <AppDialog
          open={saveDialogOpen}
          onOpenChange={setSaveDialogOpen}
          title="保存模板版本"
          description="保存当前候选，不会自动激活，也不会修改已经存在的模板版本。"
        >
          <div className="grid gap-4">
            {!template ? (
              <FormField label="模板名称" required>
                <Input value={name} onChange={(event) => setName(event.target.value)} />
              </FormField>
            ) : null}
            <FormField label="说明">
              <Input value={description} onChange={(event) => setDescription(event.target.value)} />
            </FormField>
          </div>
          <AppDialogFooter className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setSaveDialogOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={selectedPreviewExpired || (!template && !name.trim())}
              loading={confirm.isPending}
              onClick={() => confirm.mutate()}
            >
              保存为模板版本
            </Button>
          </AppDialogFooter>
        </AppDialog>
      </div>
      <AppDialog
        open={previewDialogOpen}
        onOpenChange={setPreviewDialogOpen}
        title="生成模板预览"
        description="选择一篇真实内容，生成微信手机端文章预览。"
      >
        <FormField label="真实内容包" required>
          <NativeSelect
            value={contentPackageId}
            onChange={(event) => setContentPackageId(event.target.value)}
          >
            <option value="">请选择内容包</option>
            {packages.data?.items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.contentPackage.document.title}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <AppDialogFooter className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setPreviewDialogOpen(false)}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={!contentPackageId}
            onClick={() => preview.mutate(contentPackageId)}
          >
            生成预览
          </Button>
        </AppDialogFooter>
      </AppDialog>
    </ArtifactWorkspace>
  );
}

function artifactPreviewHistory(artifact: ChatArtifact): ChatArtifactPreview[] {
  const previews = artifact.previews ?? [];
  if (!artifact.preview || previews.some((item) => item.receipt === artifact.preview?.receipt)) {
    return previews;
  }
  return [...previews, artifact.preview];
}

function previewKey(preview: ChatArtifactPreview | undefined): string | undefined {
  return preview?.id ?? (preview ? `legacy:${preview.receipt}` : undefined);
}

function previewCreatedAt(preview: ChatArtifactPreview, artifact: ChatArtifact): string {
  return new Date(preview.createdAt ?? artifact.updatedAt).toLocaleString("zh-CN");
}

function contentPackageTitle(
  packages: Awaited<ReturnType<typeof listContentPackages>>["items"] | undefined,
  contentPackageId: string | undefined,
): string {
  if (!contentPackageId) return "未知内容包";
  return (
    packages?.find((item) => item.id === contentPackageId)?.contentPackage.document.title ??
    contentPackageId
  );
}

interface TemplatePreviewResult {
  html?: string;
  layoutPlan?: { root?: unknown; assetBindings?: Record<string, string> } | null;
  componentUsage?: Record<string, number>;
  coverAssetId?: string;
  assets?: Array<{ id: string; source?: string | null; alt?: string; mimeType?: string }>;
}
