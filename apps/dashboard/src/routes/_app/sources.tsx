import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listSourceCollections,
  createSourceCollection,
  updateSourceCollection,
  deleteSourceCollection,
} from "#platform/api/source-collections.ts";
import type {
  SaveSourceCollectionPayload,
  SourceCollection,
  SourceFeedType,
  SourceItem,
  SourceTimeRange,
} from "#platform/api/types.ts";
import { useEffect, useState } from "react";
import { Plus, Sparkles, Trash2 } from "lucide-react";
import { Button, IconButton } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { NativeSelect } from "#components/ui/select.tsx";
import { AppDialog, AppDialogFooter } from "#components/product/app-dialog.tsx";
import { FormField } from "#components/product/form-field.tsx";
import { EntityList, EntityRow } from "#components/product/entity-list.tsx";
import { Pagination } from "#components/ui/pagination.tsx";
import { FormError } from "#components/product/form-error.tsx";
import { notifications } from "#components/product/notifications.ts";
import { PageGrid } from "#components/product/page-grid.tsx";

const PAGE_SIZE = 20;

export const sourceCollectionsKey = () => ["source-collections"] as const;

export function useSourceCollections(page = 1) {
  return useQuery({
    queryKey: [...sourceCollectionsKey(), page] as const,
    queryFn: () => listSourceCollections(page, PAGE_SIZE),
  });
}

export function useDeleteSourceCollection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteSourceCollection(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: sourceCollectionsKey() }),
  });
}

export function useSaveSourceCollection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: SaveSourceCollectionPayload }) =>
      id ? updateSourceCollection(id, body) : createSourceCollection(body),
    onSuccess: () => qc.invalidateQueries({ queryKey: sourceCollectionsKey() }),
  });
}

export const Route = createFileRoute("/_app/sources")({
  validateSearch: (search: Record<string, unknown>) => ({
    page: Number(search["page"] ?? 1) || 1,
  }),
  component: SourcesPage,
});

const FEED_TYPE_OPTIONS: Array<{
  value: SourceFeedType;
  label: string;
  placeholder: string;
  requiresTarget?: boolean;
}> = [
  {
    value: "github-trending",
    label: "GitHub Trending",
    placeholder: "all:daily 或 typescript:weekly",
  },
  {
    value: "hf-papers",
    label: "HF Daily Papers",
    placeholder: "留空默认今日，或 2026-04-01",
  },
  {
    value: "hn-top",
    label: "Hacker News 榜单",
    placeholder: "top / best / new / ask / show",
  },
  {
    value: "cn-hotlist",
    label: "中文科技热榜",
    placeholder: "v2ex / 36kr / sspai / ithome / ifanr / huxiu",
  },
  {
    value: "reddit",
    label: "Reddit Subreddit",
    placeholder: "LocalLLaMA:hot 或 MachineLearning:top",
    requiresTarget: true,
  },
  {
    value: "producthunt",
    label: "Product Hunt",
    placeholder: "留空默认最新榜单",
  },
  {
    value: "rss",
    label: "RSS / Atom 订阅",
    placeholder: "https://example.com/feed.xml",
    requiresTarget: true,
  },
  {
    value: "rsshub",
    label: "RSSHub 路由",
    placeholder: "/github/trending/daily/any",
    requiresTarget: true,
  },
];

const TIME_RANGE_OPTIONS: Array<{ value: "" | SourceTimeRange; label: string }> = [
  { value: "", label: "时间不限" },
  { value: "24h", label: "24 小时内" },
  { value: "72h", label: "3 天内" },
  { value: "7d", label: "7 天内" },
  { value: "30d", label: "30 天内" },
];

const FEED_PRESETS: Array<{
  label: string;
  title: string;
  feedType: SourceFeedType;
  target: string;
  limit: number;
}> = [
  {
    label: "GitHub 今日热榜",
    title: "GitHub Daily Trending",
    feedType: "github-trending",
    target: "all:daily",
    limit: 15,
  },
  {
    label: "HF Daily Papers",
    title: "Hugging Face Daily Papers",
    feedType: "hf-papers",
    target: "",
    limit: 12,
  },
  {
    label: "HN 热榜",
    title: "Hacker News Top",
    feedType: "hn-top",
    target: "top",
    limit: 15,
  },
  {
    label: "V2EX 热榜",
    title: "V2EX Hot",
    feedType: "cn-hotlist",
    target: "v2ex",
    limit: 15,
  },
  {
    label: "36氪快讯",
    title: "36Kr RSS",
    feedType: "cn-hotlist",
    target: "36kr",
    limit: 15,
  },
  {
    label: "Reddit AI",
    title: "r/LocalLLaMA",
    feedType: "reddit",
    target: "LocalLLaMA:hot",
    limit: 12,
  },
];

const newItem = (kind: SourceItem["kind"] = "url"): SourceItem => {
  const id = `local-${crypto.randomUUID()}`;
  if (kind === "url") return { id, kind, enabled: true, url: "" };
  if (kind === "query") return { id, kind, enabled: true, query: "" };
  return {
    id,
    kind: "feed",
    enabled: true,
    feedType: "github-trending",
    target: "all:daily",
    limit: 15,
  };
};

function SourcesPage() {
  const { page } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data } = useSourceCollections(page);
  const [editing, setEditing] = useState<SourceCollection | "new" | null>(null);
  const remove = useDeleteSourceCollection();
  const collections = data?.items ?? [];

  return (
    <PageGrid>
      <EntityList
        title="内容来源"
        description="维护直接抓取的网址、带时效/域名过滤的搜索词，以及 GitHub/HF/HN/RSS/中文热榜等发现流；具体连接由内容方案决定。"
        compact
        summary={`共 ${data?.total ?? 0} 组来源`}
        action={
          <Button variant="primary" size="sm" onClick={() => setEditing("new")}>
            <Plus className="size-3.5" />
            新建来源
          </Button>
        }
        empty={!collections.length}
        emptyTitle="还没有内容来源"
        emptyDescription="添加网址、搜索词或榜单订阅，之后可在多个内容方案中复用。"
        pagination={
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={data?.total ?? 0}
            onChange={(p) => navigate({ search: { page: p } })}
          />
        }
      >
        {collections.map((collection) => (
          <EntityRow
            key={collection.id}
            title={collection.name}
            description={sourceCollectionSummary(collection)}
            status={collection.enabled ? "ready" : "disabled"}
            onEdit={() => setEditing(collection)}
            onDelete={() => remove.mutateAsync(collection.id)}
          />
        ))}
      </EntityList>
      <SourceDialog
        source={editing}
        open={Boolean(editing)}
        onOpenChange={(open) => !open && setEditing(null)}
      />
    </PageGrid>
  );
}

function SourceDialog({
  source,
  open,
  onOpenChange,
}: {
  source: SourceCollection | "new" | null;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const [name, setName] = useState("");
  const [revision, setRevision] = useState<number>();
  const [items, setItems] = useState<SourceItem[]>([]);
  useEffect(() => {
    if (!source) return;
    setName(source === "new" ? "" : source.name);
    setRevision(source === "new" ? undefined : source.revision);
    setItems(source === "new" ? [newItem()] : structuredClone(source.sources));
  }, [source]);
  const save = useSaveSourceCollection();

  const updateItem = (id: string, updater: (item: SourceItem) => SourceItem) =>
    setItems((current) => current.map((item) => (item.id === id ? updater(item) : item)));

  const setItemKind = (id: string, kind: SourceItem["kind"]) =>
    updateItem(id, (item) => {
      if (item.kind === kind) return item;
      const base = { id: item.id, title: item.title, enabled: item.enabled };
      if (kind === "url") return { ...base, kind, url: "" };
      if (kind === "query") return { ...base, kind, query: "" };
      return {
        ...base,
        kind: "feed",
        feedType: "github-trending",
        target: "all:daily",
        limit: 15,
      };
    });

  const addPreset = (preset: (typeof FEED_PRESETS)[number]) => {
    const created: SourceItem = {
      id: `local-${crypto.randomUUID()}`,
      kind: "feed",
      title: preset.title,
      enabled: true,
      feedType: preset.feedType,
      target: preset.target,
      limit: preset.limit,
    };
    setItems((current) => {
      const onlyBlank =
        current.length === 1 &&
        ((current[0]!.kind === "url" && !current[0]!.url.trim()) ||
          (current[0]!.kind === "query" && !current[0]!.query.trim()));
      return onlyBlank ? [created] : [...current, created];
    });
  };

  const valid =
    Boolean(name.trim()) &&
    items.length > 0 &&
    items.every((item) => {
      if (item.kind === "url") return Boolean(item.url.trim());
      if (item.kind === "query") return Boolean(item.query.trim());
      const option = FEED_TYPE_OPTIONS.find((opt) => opt.value === item.feedType);
      return option?.requiresTarget ? Boolean(item.target.trim()) : true;
    });

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={source === "new" ? "新建内容来源" : "编辑内容来源"}
      description="支持直接抓取网址（网页/PDF/视频）、带时效与域名过滤的搜索词，以及 GitHub/HF/HN/RSS 等榜单发现流。"
      size="wide"
    >
      <div className="grid gap-5">
        <FormField label="名称" required helper="用于在内容方案中识别这组来源">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="例如：AI 工程每日趋势"
          />
        </FormField>
        <section>
          <div className="mb-2">
            <h3 className="text-sm font-semibold text-[var(--ink)]">来源条目</h3>
            <p className="mt-1 text-xs text-[var(--muted-strong)]">
              榜单与搜索只负责发现候选并自动标记已报道项，Agent 会按需精读正文。
            </p>
          </div>
          <div className="overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border)]">
            <div className="hidden grid-cols-[28px_124px_minmax(0,1fr)_36px] gap-3 border-b border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs font-medium text-[var(--muted-strong)] md:grid">
              <span />
              <span>类型</span>
              <span>来源配置</span>
              <span />
            </div>
            <div className="divide-y divide-[var(--border)]">
              {items.map((item, index) => {
                const feedMeta =
                  item.kind === "feed"
                    ? FEED_TYPE_OPTIONS.find((opt) => opt.value === item.feedType)
                    : undefined;
                return (
                  <div
                    key={item.id}
                    className="grid gap-3 bg-[var(--surface)] px-3 py-3 md:grid-cols-[28px_124px_minmax(0,1fr)_36px] md:items-start"
                  >
                    <span className="pt-2 text-xs tabular-nums text-[var(--muted)]">
                      {index + 1}
                    </span>
                    <NativeSelect
                      value={item.kind}
                      aria-label={`来源 ${index + 1} 的类型`}
                      onChange={(event) =>
                        setItemKind(item.id, event.target.value as SourceItem["kind"])
                      }
                    >
                      <option value="url">网址</option>
                      <option value="query">搜索词</option>
                      <option value="feed">榜单 / 订阅</option>
                    </NativeSelect>
                    <div className="grid gap-2">
                      {item.kind === "url" ? (
                        <Input
                          type="url"
                          value={item.url}
                          onChange={(event) =>
                            updateItem(item.id, (current) =>
                              current.kind === "url"
                                ? { ...current, url: event.target.value }
                                : current,
                            )
                          }
                          placeholder="https://example.com/article 或 PDF / YouTube / B站链接"
                        />
                      ) : item.kind === "query" ? (
                        <>
                          <Input
                            type="text"
                            value={item.query}
                            onChange={(event) =>
                              updateItem(item.id, (current) =>
                                current.kind === "query"
                                  ? { ...current, query: event.target.value }
                                  : current,
                              )
                            }
                            placeholder="例如：AI Agent 工程实践"
                          />
                          <div className="grid gap-2 sm:grid-cols-[140px_minmax(0,1fr)]">
                            <NativeSelect
                              value={item.timeRange ?? ""}
                              aria-label={`来源 ${index + 1} 的时间范围`}
                              onChange={(event) =>
                                updateItem(item.id, (current) =>
                                  current.kind === "query"
                                    ? {
                                        ...current,
                                        timeRange:
                                          (event.target.value as SourceTimeRange) || undefined,
                                      }
                                    : current,
                                )
                              }
                            >
                              {TIME_RANGE_OPTIONS.map((opt) => (
                                <option key={opt.value || "any"} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </NativeSelect>
                            <Input
                              type="text"
                              value={(item.includeDomains ?? []).join(", ")}
                              onChange={(event) => {
                                const domains = event.target.value
                                  .split(/[,，\s]+/)
                                  .map((entry) => entry.trim())
                                  .filter(Boolean);
                                updateItem(item.id, (current) =>
                                  current.kind === "query"
                                    ? {
                                        ...current,
                                        includeDomains: domains.length ? domains : undefined,
                                      }
                                    : current,
                                );
                              }}
                              placeholder="限定域名（可选，逗号分隔，如 openai.com, anthropic.com）"
                            />
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="grid gap-2 sm:grid-cols-[170px_minmax(0,1fr)]">
                            <NativeSelect
                              value={item.feedType}
                              aria-label={`来源 ${index + 1} 的榜单类型`}
                              onChange={(event) =>
                                updateItem(item.id, (current) =>
                                  current.kind === "feed"
                                    ? {
                                        ...current,
                                        feedType: event.target.value as SourceFeedType,
                                      }
                                    : current,
                                )
                              }
                            >
                              {FEED_TYPE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </NativeSelect>
                            <Input
                              type="text"
                              value={item.target}
                              onChange={(event) =>
                                updateItem(item.id, (current) =>
                                  current.kind === "feed"
                                    ? { ...current, target: event.target.value }
                                    : current,
                                )
                              }
                              placeholder={feedMeta?.placeholder ?? "目标地址或榜单参数"}
                            />
                          </div>
                          <div className="grid gap-2 sm:grid-cols-[140px_120px_minmax(0,1fr)]">
                            <NativeSelect
                              value={item.timeRange ?? ""}
                              aria-label={`来源 ${index + 1} 的时间范围`}
                              onChange={(event) =>
                                updateItem(item.id, (current) =>
                                  current.kind === "feed"
                                    ? {
                                        ...current,
                                        timeRange:
                                          (event.target.value as SourceTimeRange) || undefined,
                                      }
                                    : current,
                                )
                              }
                            >
                              {TIME_RANGE_OPTIONS.map((opt) => (
                                <option key={opt.value || "any"} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </NativeSelect>
                            <Input
                              type="number"
                              min={1}
                              max={50}
                              value={item.limit ?? 15}
                              aria-label={`来源 ${index + 1} 的返回条数`}
                              onChange={(event) => {
                                const parsed = Number(event.target.value);
                                updateItem(item.id, (current) =>
                                  current.kind === "feed"
                                    ? {
                                        ...current,
                                        limit:
                                          Number.isFinite(parsed) && parsed >= 1
                                            ? Math.min(50, Math.floor(parsed))
                                            : undefined,
                                      }
                                    : current,
                                );
                              }}
                              placeholder="条数"
                            />
                            <Input
                              type="text"
                              value={item.title ?? ""}
                              onChange={(event) =>
                                updateItem(item.id, (current) => ({
                                  ...current,
                                  title: event.target.value || undefined,
                                }))
                              }
                              placeholder="备注名称（可选）"
                            />
                          </div>
                        </>
                      )}
                    </div>
                    <IconButton
                      label="删除来源"
                      variant="ghost"
                      disabled={items.length === 1}
                      onClick={() =>
                        setItems((current) => current.filter((value) => value.id !== item.id))
                      }
                    >
                      <Trash2 className="size-4" />
                    </IconButton>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button onClick={() => setItems((current) => [...current, newItem()])}>
              <Plus className="size-4" />
              添加来源
            </Button>
            <span className="ml-1 inline-flex items-center gap-1 text-xs text-[var(--muted)]">
              <Sparkles className="size-3.5" />
              一键添加热门榜单：
            </span>
            {FEED_PRESETS.map((preset) => (
              <Button
                key={preset.label}
                size="sm"
                variant="ghost"
                onClick={() => addPreset(preset)}
              >
                + {preset.label}
              </Button>
            ))}
          </div>
        </section>
        <FormError error={save.error} />
      </div>
      <AppDialogFooter className="flex justify-end gap-2">
        <Button onClick={() => onOpenChange(false)}>取消</Button>
        <Button
          variant="primary"
          loading={save.isPending}
          disabled={!valid}
          onClick={() =>
            save.mutate(
              {
                id: source !== "new" ? source?.id : undefined,
                body: {
                  name: name.trim(),
                  enabled: true,
                  revision,
                  sources: items.map((item) => {
                    const common = {
                      id: item.id.startsWith("local-") ? undefined : item.id,
                      title: item.title?.trim() || undefined,
                      enabled: true,
                    };
                    if (item.kind === "url") {
                      return {
                        ...common,
                        kind: "url" as const,
                        url: item.url.trim(),
                        preferredFetcher: item.preferredFetcher,
                      };
                    }
                    if (item.kind === "query") {
                      return {
                        ...common,
                        kind: "query" as const,
                        query: item.query.trim(),
                        timeRange: item.timeRange,
                        language: item.language,
                        includeDomains: item.includeDomains?.length
                          ? item.includeDomains
                          : undefined,
                      };
                    }
                    return {
                      ...common,
                      kind: "feed" as const,
                      feedType: item.feedType,
                      target: item.target.trim(),
                      limit: item.limit,
                      timeRange: item.timeRange,
                    };
                  }),
                },
              },
              {
                onSuccess: () => {
                  onOpenChange(false);
                  notifications.success("内容来源已保存", `“${name.trim()}”已可用于内容方案。`);
                },
                onError: (error) => notifications.error("保存内容来源失败", error),
              },
            )
          }
        >
          保存来源
        </Button>
      </AppDialogFooter>
    </AppDialog>
  );
}

function sourceCollectionSummary(collection: SourceCollection): string {
  const urls = collection.sources.filter((item) => item.kind === "url").length;
  const queries = collection.sources.filter((item) => item.kind === "query").length;
  const feeds = collection.sources.filter((item) => item.kind === "feed").length;
  const parts = [`${urls} 个网址`, `${queries} 个搜索词`];
  if (feeds > 0) parts.push(`${feeds} 个榜单/订阅`);
  return parts.join(" · ");
}
