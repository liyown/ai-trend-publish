import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Plus, Sparkles, Trash2 } from "lucide-react";
import {
  createWritingStyle,
  deleteWritingStyle,
  extractWritingStyle,
  listWritingStyles,
  updateWritingStyle,
} from "#platform/api/writing-styles.ts";
import { useWorkspaceSnapshot } from "#platform/api/use-workspace-snapshot.ts";
import type {
  SaveWritingStylePayload,
  WritingStyle,
  WritingStyleRules,
  WritingStyleSample,
} from "#platform/api/types.ts";
import { AppDialog, AppDialogFooter } from "#components/product/app-dialog.tsx";
import { EntityList, EntityRow } from "#components/product/entity-list.tsx";
import { FormError } from "#components/product/form-error.tsx";
import { FormField } from "#components/product/form-field.tsx";
import { notifications } from "#components/product/notifications.ts";
import { PageGrid } from "#components/product/page-grid.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { Textarea } from "#components/ui/textarea.tsx";
import { Pagination } from "#components/ui/pagination.tsx";
import { NativeSelect } from "#components/ui/select.tsx";

const PAGE_SIZE = 20;

export const Route = createFileRoute("/_app/publishing_/styles")({
  validateSearch: (search: Record<string, unknown>) => ({
    page: Math.max(1, Number(search["page"] ?? 1) || 1),
    channel: typeof search["channel"] === "string" ? search["channel"] : undefined,
  }),
  component: WritingStylesPage,
});

const REGISTER_LABELS: Record<WritingStyleRules["register"], string> = {
  formal: "正式严谨",
  editorial: "媒体编辑",
  conversational: "口语自然",
  sharp: "锐利精炼",
};

const RHYTHM_LABELS: Record<WritingStyleRules["sentenceRhythm"], string> = {
  short: "短句明快",
  balanced: "长短结合",
  long: "长句深论",
};

const STRUCTURE_LABELS: Record<WritingStyleRules["structure"], string> = {
  narrative: "叙事分段",
  "scannable-sections": "结论先行 + 小节",
  "bullet-cards": "卡片式要点",
  "step-by-step": "步骤清单",
};

const EMOJI_LABELS: Record<WritingStyleRules["emojiDensity"], string> = {
  none: "无 Emoji",
  light: "少量点缀",
  moderate: "适度使用",
};

const LENGTH_LABELS: Record<WritingStyleRules["lengthTarget"], string> = {
  short: "短篇 (400-800字)",
  medium: "中篇 (900-1600字)",
  long: "长篇 (1600-2800字)",
};

function defaultStylePayload(channel?: string): SaveWritingStylePayload {
  return {
    name: "",
    description: "",
    enabled: true,
    ...(channel ? { channel } : {}),
    rules: {
      register: "editorial",
      sentenceRhythm: "balanced",
      structure: "scannable-sections",
      emojiDensity: "none",
      lengthTarget: "medium",
      titlePattern: "直击核心变化与读者影响，克制不夸大",
      guidance: "",
    },
  };
}

function WritingStylesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const queryClient = useQueryClient();
  const { data: workspace } = useWorkspaceSnapshot({ live: false });
  const styles = useQuery({
    queryKey: ["writing-styles", search.channel, search.page],
    queryFn: () => listWritingStyles(search.page, PAGE_SIZE, search.channel),
  });
  const [editor, setEditor] = useState<{
    mode: "create" | "edit";
    id?: string;
    initial: SaveWritingStylePayload;
  } | null>(null);

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["writing-styles"] });
    await queryClient.invalidateQueries({ queryKey: ["workspace"] });
  };

  const save = useMutation({
    mutationFn: ({ id, body }: { id?: string; body: SaveWritingStylePayload }) =>
      id ? updateWritingStyle(id, body) : createWritingStyle(body),
    onSuccess: async () => {
      setEditor(null);
      await invalidate();
      notifications.success("写作风格已保存", "可在发布账号默认配置或内容方案目的地中选择。");
    },
    onError: (error) => notifications.error("保存写作风格失败", error),
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteWritingStyle(id),
    onSuccess: async () => {
      await invalidate();
      notifications.success("写作风格已删除");
    },
    onError: (error) => notifications.error("删除写作风格失败", error),
  });

  const openEdit = (style: WritingStyle) => {
    setEditor({
      mode: "edit",
      id: style.id,
      initial: {
        revision: style.revision,
        name: style.name,
        description: style.description ?? "",
        enabled: style.enabled,
        ...(style.channel ? { channel: style.channel } : {}),
        rules: { ...style.rules },
        samples: style.samples ? style.samples.map((sample) => ({ ...sample })) : [],
      },
    });
  };

  const openDuplicate = (style: WritingStyle) => {
    setEditor({
      mode: "create",
      initial: {
        name: `${style.name}（自定义）`,
        description: style.description ?? "",
        enabled: true,
        ...(style.channel ? { channel: style.channel } : {}),
        rules: { ...style.rules },
        samples: style.samples ? style.samples.map((sample) => ({ ...sample })) : [],
      },
    });
  };

  const items = styles.data?.items ?? [];

  return (
    <PageGrid>
      <EntityList
        title="写作风格"
        description="按目标平台定义表达形式（语域、句长节奏、段落结构、Emoji 与篇幅）；改写时严格保留内容身份与冻结证据引用。"
        compact
        summary={`共 ${styles.data?.total ?? 0} 个风格`}
        action={
          <Button
            variant="primary"
            onClick={() =>
              setEditor({
                mode: "create",
                initial: defaultStylePayload(search.channel),
              })
            }
          >
            <Plus className="size-4" />
            新建风格
          </Button>
        }
        empty={!items.length}
        emptyTitle="还没有写作风格"
        emptyDescription="新建风格或直接选用内置预设。"
        pagination={
          <Pagination
            page={search.page}
            pageSize={PAGE_SIZE}
            total={styles.data?.total}
            onChange={(page) => void navigate({ search: (previous) => ({ ...previous, page }) })}
          />
        }
      >
        {items.map((style) => {
          const channelName = workspace?.channelDefinitions.find(
            (channel) => channel.id === style.channel,
          )?.name;
          const summary = [
            REGISTER_LABELS[style.rules.register],
            RHYTHM_LABELS[style.rules.sentenceRhythm],
            STRUCTURE_LABELS[style.rules.structure],
            EMOJI_LABELS[style.rules.emojiDensity],
            LENGTH_LABELS[style.rules.lengthTarget],
          ].join(" · ");
          return (
            <EntityRow
              key={style.id}
              title={style.name}
              description={style.description ? `${style.description} · ${summary}` : summary}
              status={style.enabled ? "ready" : "disabled"}
              meta={
                <div className="flex flex-wrap items-center gap-1">
                  {style.builtIn ? <Badge tone="info">内置预设</Badge> : <Badge>自定义</Badge>}
                  <Badge>{channelName ?? "通用"}</Badge>
                </div>
              }
              onEdit={style.builtIn ? undefined : () => openEdit(style)}
              onDelete={style.builtIn ? undefined : () => remove.mutateAsync(style.id)}
              deleteDescription="正在被发布账号或内容方案使用的风格无法删除。"
            >
              <Button variant="ghost" size="sm" onClick={() => openDuplicate(style)}>
                <Copy className="size-3.5" />
                复制定制
              </Button>
            </EntityRow>
          );
        })}
      </EntityList>
      {editor ? (
        <WritingStyleDialog
          mode={editor.mode}
          initial={editor.initial}
          channels={workspace?.channelDefinitions ?? []}
          saving={save.isPending}
          error={save.error}
          onOpenChange={(open) => {
            if (!open) {
              save.reset();
              setEditor(null);
            }
          }}
          onSave={(body) => save.mutate({ id: editor.id, body })}
        />
      ) : null}
    </PageGrid>
  );
}

function WritingStyleDialog({
  mode,
  initial,
  channels,
  saving,
  error,
  onOpenChange,
  onSave,
}: {
  mode: "create" | "edit";
  initial: SaveWritingStylePayload;
  channels: Array<{ id: string; name: string }>;
  saving: boolean;
  error: unknown;
  onOpenChange(open: boolean): void;
  onSave(body: SaveWritingStylePayload): void;
}) {
  const [form, setForm] = useState<SaveWritingStylePayload>(initial);
  const updateRules = (patch: Partial<WritingStyleRules>) =>
    setForm((current) => ({ ...current, rules: { ...current.rules, ...patch } }));
  const samples = form.samples ?? [];
  const setSamples = (next: WritingStyleSample[]) =>
    setForm((current) => ({ ...current, samples: next }));
  const hasSamples = samples.some((sample) => sample.text.trim());
  const extract = useMutation({
    mutationFn: () =>
      extractWritingStyle({
        samples: samples.filter((sample) => sample.text.trim()),
        ...(form.channel ? { channel: form.channel } : {}),
      }),
    onSuccess: ({ writingStyle }) => {
      setForm((current) => ({
        ...current,
        name: writingStyle.name,
        description: writingStyle.description,
        rules: { ...writingStyle.rules },
        samples: writingStyle.samples.map((sample) => ({ ...sample })),
      }));
      notifications.success("文风已提炼", "已根据样文填充规则与代表样本，可继续微调后保存。");
    },
    onError: (error) => notifications.error("提炼文风失败", error),
  });
  const valid = Boolean(form.name.trim() && form.rules.titlePattern.trim());
  return (
    <AppDialog
      open
      onOpenChange={onOpenChange}
      title={mode === "edit" ? "编辑写作风格" : "新建写作风格"}
      description="配置目标平台的表达形式规则；内容事实与引用将由编译器自动重校验。"
      size="medium"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="风格名称" required>
          <Input
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
            placeholder="例如：公众号技术深评"
          />
        </FormField>
        <FormField label="推荐渠道">
          <NativeSelect
            value={form.channel ?? ""}
            onChange={(event) =>
              setForm({
                ...form,
                channel: event.target.value || undefined,
              })
            }
          >
            <option value="">通用（所有渠道可用）</option>
            {channels.map((channel) => (
              <option key={channel.id} value={channel.id}>
                {channel.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="简短说明" className="sm:col-span-2">
          <Input
            value={form.description ?? ""}
            onChange={(event) => setForm({ ...form, description: event.target.value })}
            placeholder="说明该风格适合哪类发布场景"
          />
        </FormField>
        <FormField label="语域">
          <NativeSelect
            value={form.rules.register}
            onChange={(event) =>
              updateRules({ register: event.target.value as WritingStyleRules["register"] })
            }
          >
            {Object.entries(REGISTER_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="句长节奏">
          <NativeSelect
            value={form.rules.sentenceRhythm}
            onChange={(event) =>
              updateRules({
                sentenceRhythm: event.target.value as WritingStyleRules["sentenceRhythm"],
              })
            }
          >
            {Object.entries(RHYTHM_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="段落结构">
          <NativeSelect
            value={form.rules.structure}
            onChange={(event) =>
              updateRules({ structure: event.target.value as WritingStyleRules["structure"] })
            }
          >
            {Object.entries(STRUCTURE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Emoji 密度">
          <NativeSelect
            value={form.rules.emojiDensity}
            onChange={(event) =>
              updateRules({
                emojiDensity: event.target.value as WritingStyleRules["emojiDensity"],
              })
            }
          >
            {Object.entries(EMOJI_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="篇幅目标" className="sm:col-span-2">
          <NativeSelect
            value={form.rules.lengthTarget}
            onChange={(event) =>
              updateRules({
                lengthTarget: event.target.value as WritingStyleRules["lengthTarget"],
              })
            }
          >
            {Object.entries(LENGTH_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="标题策略" required className="sm:col-span-2">
          <Input
            value={form.rules.titlePattern}
            onChange={(event) => updateRules({ titlePattern: event.target.value })}
            placeholder="例如：直击核心变化，不超过 24 字"
          />
        </FormField>
        <FormField label="补充指导" className="sm:col-span-2">
          <Textarea
            rows={3}
            value={form.rules.guidance ?? ""}
            onChange={(event) => updateRules({ guidance: event.target.value || undefined })}
            placeholder="可选：补充开头写法、小标题风格或段落长度要求"
          />
        </FormField>
        <FormField label="参考样文（few-shot 锚点）" className="sm:col-span-2">
          <div className="grid gap-2">
            {samples.map((sample, index) => (
              <div key={index} className="grid gap-1 rounded-md border border-border p-2">
                <Textarea
                  rows={4}
                  value={sample.text}
                  onChange={(event) =>
                    setSamples(
                      samples.map((item, i) =>
                        i === index ? { ...item, text: event.target.value } : item,
                      ),
                    )
                  }
                  placeholder="粘贴一篇你写过的文章，或喜欢的作者原文（只学表达，不搬事实）"
                />
                <div className="flex justify-end">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setSamples(samples.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="size-3.5" />
                    移除
                  </Button>
                </div>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={samples.length >= 5}
                onClick={() => setSamples([...samples, { text: "" }])}
              >
                <Plus className="size-3.5" />
                添加样文
              </Button>
              <Button
                variant="ghost"
                size="sm"
                loading={extract.isPending}
                disabled={!hasSamples}
                onClick={() => extract.mutate()}
              >
                <Sparkles className="size-3.5" />
                从样文提炼文风
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              粘贴 2-3
              篇代表文章后点「提炼文风」，系统会归纳语域/句长/结构等规则并挑选代表原段；改写时作为
              few-shot 锚点，比抽象提示词更能消除 AI 味。
            </p>
          </div>
        </FormField>
      </div>
      <FormError error={error} />
      <AppDialogFooter className="flex justify-end gap-2">
        <Button onClick={() => onOpenChange(false)}>取消</Button>
        <Button
          variant="primary"
          loading={saving}
          disabled={!valid}
          onClick={() =>
            onSave({
              ...form,
              name: form.name.trim(),
              // Explicit empty values clear description; omitted channel clears via full-save PATCH.
              description: form.description?.trim() ?? "",
              rules: {
                ...form.rules,
                titlePattern: form.rules.titlePattern.trim(),
                guidance: form.rules.guidance?.trim() || undefined,
              },
              samples: samples
                .filter((sample) => sample.text.trim())
                .map((sample) => ({
                  ...(sample.title?.trim() ? { title: sample.title.trim() } : {}),
                  text: sample.text.trim(),
                })),
            })
          }
        >
          保存风格
        </Button>
      </AppDialogFooter>
    </AppDialog>
  );
}
