import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  applySourcePack,
  clearConsumedSources,
  createSource,
  deleteConsumedSource,
  deleteSource,
  importOpml,
  listConsumedSources,
  listSources,
  listSourceSignals,
  previewDraftSource,
  previewSavedSource,
  probeSource,
  updateSource,
} from "#platform/api/sources.ts";
import {
  SourceFeedType,
  SourceKind,
  type CnHotlistPlatform,
  type FeedSourceConfig,
  type GithubTrendingSince,
  type HnFeedCategory,
  type MediaChannelPlatform,
  type RedditFeedSort,
  type SaveSourcePayload,
  type Source,
  type SourcePackDefinition,
  type SourcePreviewResult,
  type SourceTimeRange,
} from "#platform/api/types.ts";
import { useWorkspaceSnapshot } from "#platform/api/use-workspace-snapshot.ts";
import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  FileUp,
  FlaskConical,
  History,
  PackagePlus,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { NativeSelect } from "#components/ui/select.tsx";
import { SwitchLabel } from "#components/ui/switch.tsx";
import { Textarea } from "#components/ui/textarea.tsx";
import { AppDialog, AppDialogFooter } from "#components/product/app-dialog.tsx";
import { TwitterApiSponsorCard } from "#components/product/twitterapi-sponsor.tsx";
import { FormField } from "#components/product/form-field.tsx";
import { EntityList, EntityRow } from "#components/product/entity-list.tsx";
import { Pagination } from "#components/ui/pagination.tsx";
import { FormError } from "#components/product/form-error.tsx";
import { notifications } from "#components/product/notifications.ts";
import { PageGrid } from "#components/product/page-grid.tsx";
import { cn } from "#lib/utils.ts";

const PAGE_SIZE = 20;

export const sourcesKey = () => ["sources"] as const;

export function useSources(page = 1, filters: { tag?: string; kind?: string; q?: string } = {}) {
  return useQuery({
    queryKey: [
      ...sourcesKey(),
      page,
      filters.tag ?? "",
      filters.kind ?? "all",
      filters.q ?? "",
    ] as const,
    queryFn: () => listSources(page, PAGE_SIZE, filters),
  });
}

export function useDeleteSource() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteSource(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: sourcesKey() });
      void qc.invalidateQueries({ queryKey: ["workspace"] });
    },
  });
}

export function useSaveSource() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: SaveSourcePayload }) =>
      id ? updateSource(id, body) : createSource(body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: sourcesKey() });
      void qc.invalidateQueries({ queryKey: ["workspace"] });
    },
  });
}

export const Route = createFileRoute("/_app/sources")({
  validateSearch: (search: Record<string, unknown>) => ({
    page: Number(search["page"] ?? 1) || 1,
  }),
  component: SourcesPage,
});

const SOURCE_KIND_META: Record<SourceKind, { label: string; description: string }> = {
  rss: { label: "RSS / Atom", description: "标准订阅流，自动拉取最新文章条目" },
  "site-monitor": {
    label: "网页列表监控",
    description: "针对无 RSS 的官博或新闻列表页，自动识别新增文章链接",
  },
  feed: { label: "热点榜单", description: "GitHub / HF 论文 / HN / Reddit / 中文科技榜 / RSSHub" },
  search: { label: "定时检索", description: "按关键词、时效与域名定时发现全网新动态" },
  "media-channel": {
    label: "音视频频道",
    description: "YouTube 频道 / B 站 UP 主 / 播客 RSS，自动跟进最新一期",
  },
  url: { label: "固定链接", description: "单篇网页、PDF 论文、视频或音频参考源" },
  "custom-api": { label: "自定义 API", description: "定时拉取任意 JSON 接口并按字段路径映射" },
  webhook: {
    label: "Webhook / 剪藏",
    description: "接收外部自动化（n8n / Dify）或浏览器扩展一键剪藏推送的信号",
  },
};

const FEED_PROVIDER_OPTIONS: Array<{
  value: FeedSourceConfig["provider"];
  label: string;
}> = [
  { value: SourceFeedType.GithubTrending, label: "GitHub Trending" },
  { value: SourceFeedType.HfPapers, label: "Hugging Face Daily Papers" },
  { value: SourceFeedType.HnTop, label: "Hacker News 榜单" },
  { value: SourceFeedType.CnHotlist, label: "中文科技热榜" },
  { value: SourceFeedType.Reddit, label: "Reddit 子版块" },
  { value: SourceFeedType.ProductHunt, label: "Product Hunt 新品" },
  { value: SourceFeedType.Rsshub, label: "RSSHub 路由" },
];

const CN_HOTLIST_OPTIONS: Array<{ value: CnHotlistPlatform; label: string }> = [
  { value: "36kr", label: "36 氪" },
  { value: "sspai", label: "少数派" },
  { value: "v2ex", label: "V2EX 热榜" },
  { value: "ithome", label: "IT 之家" },
  { value: "ifanr", label: "爱范儿" },
  { value: "huxiu", label: "虎嗅" },
];

const TIME_RANGE_OPTIONS: Array<{ value: "" | SourceTimeRange; label: string }> = [
  { value: "", label: "时间不限" },
  { value: "24h", label: "24 小时内" },
  { value: "72h", label: "3 天内" },
  { value: "7d", label: "7 天内" },
  { value: "30d", label: "30 天内" },
];

function SourcesPage() {
  const { page } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [tagFilter, setTagFilter] = useState<string>("");
  const [queryText, setQueryText] = useState("");
  const { data } = useSources(page, { kind: kindFilter, tag: tagFilter, q: queryText });
  const [editing, setEditing] = useState<Source | "new" | null>(null);
  const [packsOpen, setPacksOpen] = useState(false);
  const [opmlOpen, setOpmlOpen] = useState(false);
  const [consumedOpen, setConsumedOpen] = useState(false);
  const [signalsSource, setSignalsSource] = useState<Source | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{
    source: Source;
    result: SourcePreviewResult | null;
    loading: boolean;
    error: unknown;
  } | null>(null);
  const remove = useDeleteSource();
  const qc = useQueryClient();

  const items = data?.items ?? [];
  const allTags = data?.allTags ?? [];
  const packs = data?.packs ?? [];

  const runPreview = async (source: Source) => {
    setPreviewTarget({ source, result: null, loading: true, error: null });
    try {
      const response = await previewSavedSource(source.id);
      setPreviewTarget({ source, result: response.preview, loading: false, error: null });
      void qc.invalidateQueries({ queryKey: sourcesKey() });
    } catch (error) {
      setPreviewTarget({ source, result: null, loading: false, error });
    }
  };

  return (
    <PageGrid>
      <div className="grid gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-4">
        <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_180px]">
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]"
            />
            <Input
              value={queryText}
              onChange={(event) => setQueryText(event.target.value)}
              placeholder="搜索数据源名称、标签或地址…"
              className="pl-9"
              aria-label="搜索数据源"
            />
          </div>
          <NativeSelect
            value={kindFilter}
            aria-label="按来源类型筛选"
            onChange={(event) => {
              setKindFilter(event.target.value);
              void navigate({ search: { page: 1 } });
            }}
          >
            <option value="all">全部类型</option>
            {(Object.keys(SOURCE_KIND_META) as SourceKind[]).map((kind) => (
              <option key={kind} value={kind}>
                {SOURCE_KIND_META[kind].label}
              </option>
            ))}
          </NativeSelect>
        </div>
        {allTags.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setTagFilter("");
                void navigate({ search: { page: 1 } });
              }}
              className={cn(
                "rounded-[var(--radius-sm)] border px-2 py-0.5 text-xs transition-colors",
                !tagFilter
                  ? "border-[var(--ink)] bg-[var(--ink)] text-white"
                  : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted-strong)] hover:text-[var(--ink)]",
              )}
            >
              全部标签
            </button>
            {allTags.map((tag) => {
              const active = tagFilter === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => {
                    setTagFilter(active ? "" : tag);
                    void navigate({ search: { page: 1 } });
                  }}
                  className={cn(
                    "rounded-[var(--radius-sm)] border px-2 py-0.5 text-xs transition-colors",
                    active
                      ? "border-[var(--ink)] bg-[var(--ink)] text-white"
                      : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted-strong)] hover:text-[var(--ink)]",
                  )}
                >
                  #{tag}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <EntityList
        title="数据源"
        description="独立维护可复用的追踪源；免配置引擎已内置就绪，定时任务会自动并发预采集、跨源去重并在无新信号时静默跳过。"
        compact
        summary={`共 ${data?.total ?? 0} 个数据源`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => setConsumedOpen(true)}>
              <History className="size-3.5" />
              去重记忆
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOpmlOpen(true)}>
              <FileUp className="size-3.5" />
              导入 OPML
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setPacksOpen(true)}>
              <PackagePlus className="size-3.5" />
              行业预设包
            </Button>
            <Button variant="primary" size="sm" onClick={() => setEditing("new")}>
              <Plus className="size-3.5" />
              新建数据源
            </Button>
          </div>
        }
        empty={!items.length}
        emptyTitle="还没有数据源"
        emptyDescription="粘贴任意网址智能识别，或从「行业预设包」10 秒导入整套追踪源。"
        pagination={
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={data?.total}
            onChange={(p) => navigate({ search: { page: p } })}
          />
        }
      >
        {items.map((source) => (
          <EntityRow
            key={source.id}
            title={source.name}
            description={describeSource(source)}
            status={source.enabled ? "ready" : "disabled"}
            meta={
              <span className="flex flex-wrap items-center gap-1">
                <Badge>{SOURCE_KIND_META[source.kind].label}</Badge>
                <HealthBadge source={source} />
                {source.priorityWeight !== 1 ? (
                  <Badge tone="neutral">权重 {source.priorityWeight}x</Badge>
                ) : null}
                {source.tags.map((tag) => (
                  <Badge key={tag} tone="neutral">
                    #{tag}
                  </Badge>
                ))}
              </span>
            }
            onEdit={() => setEditing(source)}
            deleteDescription="删除后无法恢复；被内容方案直接引用的数据源需先解绑。"
            onDelete={() => remove.mutateAsync(source.id)}
          >
            <Button variant="ghost" size="sm" onClick={() => setSignalsSource(source)}>
              <Radio className="size-3.5" />
              信号
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void runPreview(source)}>
              <FlaskConical className="size-3.5" />
              试拉
            </Button>
          </EntityRow>
        ))}
      </EntityList>

      <SourceEditorDialog
        source={editing}
        open={Boolean(editing)}
        onOpenChange={(open) => !open && setEditing(null)}
      />

      <SourcePacksDialog open={packsOpen} packs={packs} onOpenChange={setPacksOpen} />

      <OpmlImportDialog open={opmlOpen} onOpenChange={setOpmlOpen} />

      <SourcePreviewDialog
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
        onRetry={() => previewTarget && void runPreview(previewTarget.source)}
      />

      <SourceSignalsDialog source={signalsSource} onClose={() => setSignalsSource(null)} />

      <ConsumedSourcesDialog open={consumedOpen} onOpenChange={setConsumedOpen} />
    </PageGrid>
  );
}

function HealthBadge({ source }: { source: Source }) {
  const health = source.health;
  if (!health || health.status === "idle") {
    return <Badge tone="neutral">未检测</Badge>;
  }
  if (health.status === "ok") {
    return (
      <Badge tone="success">
        健康 · {health.lastItemCount ?? 0} 条
        {health.avgLatencyMs ? ` · ${health.avgLatencyMs}ms` : ""}
      </Badge>
    );
  }
  if (health.status === "empty") {
    return <Badge tone="neutral">无新增</Badge>;
  }
  return <Badge tone="danger">异常 · 连续失败 {health.consecutiveFailures} 次</Badge>;
}

function defaultDraft(kind: SourceKind = SourceKind.Rss): SaveSourcePayload {
  const base = {
    name: "",
    enabled: true,
    tags: [] as string[],
    priorityWeight: 1,
    filters: { limit: 15 },
  };
  switch (kind) {
    case SourceKind.Rss:
      return { ...base, kind, config: { url: "" } };
    case SourceKind.SiteMonitor:
      return { ...base, kind, config: { url: "", linkPattern: "" } };
    case SourceKind.Feed:
      return {
        ...base,
        kind,
        config: {
          provider: SourceFeedType.GithubTrending,
          githubLanguage: "all",
          githubSince: "daily",
        },
      };
    case SourceKind.Search:
      return { ...base, kind, config: { query: "", language: "zh-CN" } };
    case SourceKind.MediaChannel:
      return { ...base, kind, config: { platform: "youtube-channel", target: "" } };
    case SourceKind.Url:
      return { ...base, kind, config: { url: "" } };
    case SourceKind.CustomApi:
      return {
        ...base,
        kind,
        config: {
          url: "",
          method: "GET",
          itemsPath: "items",
          titleField: "title",
          urlField: "url",
        },
      };
    case SourceKind.Webhook:
      return { ...base, kind, config: { description: "" } };
  }
}

function SourceEditorDialog({
  source,
  open,
  onOpenChange,
}: {
  source: Source | "new" | null;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const { data: workspace } = useWorkspaceSnapshot({ live: false });
  const [draft, setDraft] = useState<SaveSourcePayload>(() => defaultDraft());
  const [tagsText, setTagsText] = useState("");
  const [includeKeywordsText, setIncludeKeywordsText] = useState("");
  const [excludeKeywordsText, setExcludeKeywordsText] = useState("");
  const [includeDomainsText, setIncludeDomainsText] = useState("");
  const [excludeDomainsText, setExcludeDomainsText] = useState("");
  const [headersJson, setHeadersJson] = useState("{}");
  const [probeInput, setProbeInput] = useState("");
  const [probeNote, setProbeNote] = useState<string | null>(null);
  const [preview, setPreview] = useState<SourcePreviewResult | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  const save = useSaveSource();
  const probe = useMutation({ mutationFn: (input: string) => probeSource(input) });
  const previewMut = useMutation({
    mutationFn: (body: SaveSourcePayload) => previewDraftSource(body),
  });
  const resetSave = save.reset;
  const resetProbe = probe.reset;
  const resetPreview = previewMut.reset;

  useEffect(() => {
    resetSave();
    resetProbe();
    resetPreview();
    if (!source) return;
    setProbeInput("");
    setProbeNote(null);
    setPreview(null);
    setCopiedToken(false);
    if (source === "new") {
      setDraft(defaultDraft());
      setTagsText("");
      setIncludeKeywordsText("");
      setExcludeKeywordsText("");
      setIncludeDomainsText("");
      setExcludeDomainsText("");
      setHeadersJson("{}");
    } else {
      const cloned = structuredClone({
        revision: source.revision,
        name: source.name,
        enabled: source.enabled,
        kind: source.kind,
        tags: source.tags,
        priorityWeight: source.priorityWeight,
        config: source.config,
        filters: source.filters,
      }) as SaveSourcePayload;
      setDraft(cloned);
      setTagsText(source.tags.join(", "));
      setIncludeKeywordsText((source.filters?.includeKeywords ?? []).join(", "));
      setExcludeKeywordsText((source.filters?.excludeKeywords ?? []).join(", "));
      setIncludeDomainsText(
        source.kind === SourceKind.Search ? (source.config.includeDomains ?? []).join(", ") : "",
      );
      setExcludeDomainsText(
        source.kind === SourceKind.Search ? (source.config.excludeDomains ?? []).join(", ") : "",
      );
      setHeadersJson(
        source.kind === SourceKind.CustomApi
          ? JSON.stringify(source.config.headers ?? {}, null, 2)
          : "{}",
      );
    }
  }, [source, resetSave, resetProbe, resetPreview]);

  const switchKind = (nextKind: SourceKind) => {
    if (draft.kind === nextKind) return;
    const fresh = defaultDraft(nextKind);
    setDraft({
      ...fresh,
      revision: draft.revision,
      name: draft.name,
      enabled: draft.enabled,
      tags: draft.tags,
      priorityWeight: draft.priorityWeight,
      filters: draft.filters,
    } as SaveSourcePayload);
    setPreview(null);
  };

  const buildPayload = (): SaveSourcePayload => {
    const tags = splitCsv(tagsText);
    const includeKeywords = splitCsv(includeKeywordsText);
    const excludeKeywords = splitCsv(excludeKeywordsText);
    const filters = {
      ...draft.filters,
      includeKeywords: includeKeywords.length ? includeKeywords : undefined,
      excludeKeywords: excludeKeywords.length ? excludeKeywords : undefined,
    };
    const base = {
      revision: draft.revision,
      name: draft.name.trim(),
      enabled: draft.enabled ?? true,
      tags,
      priorityWeight: draft.priorityWeight ?? 1,
      filters,
    };
    if (draft.kind === SourceKind.Search) {
      const includeDomains = splitCsv(includeDomainsText);
      const excludeDomains = splitCsv(excludeDomainsText);
      return {
        ...base,
        kind: SourceKind.Search,
        config: {
          ...draft.config,
          query: draft.config.query.trim(),
          includeDomains: includeDomains.length ? includeDomains : undefined,
          excludeDomains: excludeDomains.length ? excludeDomains : undefined,
        },
      };
    }
    if (draft.kind === SourceKind.CustomApi) {
      let headers: Record<string, string> | undefined;
      const trimmed = headersJson.trim();
      if (trimmed && trimmed !== "{}") {
        const parsed = JSON.parse(trimmed) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("Headers 必须是 JSON 对象");
        }
        headers = parsed as Record<string, string>;
      }
      return {
        ...base,
        kind: SourceKind.CustomApi,
        config: {
          ...draft.config,
          url: draft.config.url.trim(),
          titleField: draft.config.titleField.trim(),
          urlField: draft.config.urlField.trim(),
          ...(headers ? { headers } : {}),
        },
      };
    }
    return { ...base, kind: draft.kind, config: draft.config } as SaveSourcePayload;
  };

  const handleProbe = () => {
    if (!probeInput.trim()) return;
    probe.mutate(probeInput.trim(), {
      onSuccess: ({ probe: result }) => {
        setDraft({
          revision: draft.revision,
          name: result.suggestedName,
          enabled: true,
          kind: result.detectedKind,
          tags: result.suggestedTags,
          priorityWeight: draft.priorityWeight ?? 1,
          filters: draft.filters ?? { limit: 15 },
          config: result.config,
        } as SaveSourcePayload);
        setTagsText(result.suggestedTags.join(", "));
        if (result.detectedKind === SourceKind.Search) {
          const searchConfig = result.config as Extract<
            SaveSourcePayload,
            { kind: "search" }
          >["config"];
          setIncludeDomainsText((searchConfig.includeDomains ?? []).join(", "));
          setExcludeDomainsText((searchConfig.excludeDomains ?? []).join(", "));
        } else {
          setIncludeDomainsText("");
          setExcludeDomainsText("");
        }
        setProbeNote(result.note ?? "已自动填充来源配置");
        setPreview(null);
      },
      onError: (error) => notifications.error("智能识别失败", error),
    });
  };

  const handlePreview = () => {
    setPreview(null);
    try {
      const payload = buildPayload();
      previewMut.mutate(payload, {
        onSuccess: ({ preview: result }) => setPreview(result),
        onError: (error) => notifications.error("试拉预览失败", error),
      });
    } catch (error) {
      notifications.error("配置格式有误", error);
    }
  };

  const rsshubConnections = (workspace?.connections ?? []).filter(
    (conn) => conn.enabled && conn.connectorId === "rsshub",
  );
  const searchConnections = (workspace?.connections ?? []).filter((conn) => {
    if (!conn.enabled) return false;
    const def = workspace?.connectorDefinitions.find((d) => d.id === conn.connectorId);
    return !def?.builtIn && def?.capabilities.includes("source-search");
  });

  const savedWebhookUrl =
    source && source !== "new" && source.kind === SourceKind.Webhook
      ? `${window.location.origin}/api/webhooks/sources/${source.id}`
      : undefined;
  const savedWebhookToken =
    source && source !== "new" && source.kind === SourceKind.Webhook
      ? source.config.ingestToken
      : undefined;

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={source === "new" ? "新建数据源" : "编辑数据源"}
      description="支持 RSS、无 RSS 网页列表监控、榜单、定时检索、音视频频道、自定义 JSON API 与 Webhook 推流。"
      size="wide"
    >
      <div className="grid gap-5">
        {source === "new" ? (
          <div className="grid gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink)]">
              <Wand2 className="size-3.5" />
              万能粘贴识别（可选）
            </div>
            <div className="flex gap-2">
              <Input
                value={probeInput}
                onChange={(event) => setProbeInput(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && handleProbe()}
                placeholder="粘贴任意博客/官网/RSS/YouTube/B站/Reddit 链接，或直接输入检索主题词…"
              />
              <Button
                variant="secondary"
                loading={probe.isPending}
                disabled={!probeInput.trim()}
                onClick={handleProbe}
              >
                智能识别
              </Button>
            </div>
            {probeNote ? (
              <p className="text-xs text-[var(--success)]" role="status" aria-live="polite">
                {probeNote}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="grid gap-4 md:grid-cols-2">
          <FormField label="数据源名称" required>
            <Input
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              placeholder="例如：Anthropic 官方新闻"
            />
          </FormField>
          <FormField label="数据源类型" required>
            <NativeSelect
              value={draft.kind}
              aria-label="数据源类型"
              onChange={(event) => switchKind(event.target.value as SourceKind)}
            >
              {(Object.keys(SOURCE_KIND_META) as SourceKind[]).map((kind) => (
                <option key={kind} value={kind}>
                  {SOURCE_KIND_META[kind].label}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField label="分组标签" helper="逗号分隔（如 AI, 开源）；内容方案可按标签自动订阅">
            <Input
              value={tagsText}
              onChange={(event) => setTagsText(event.target.value)}
              placeholder="AI, 工程, 中文科技"
            />
          </FormField>
          <FormField label="状态与权重" helper="权重越高，多源合并排序越靠前（默认 1.0）">
            <div className="flex items-center gap-3">
              <Input
                type="number"
                step={0.1}
                min={0.1}
                max={5}
                value={draft.priorityWeight ?? 1}
                onChange={(event) =>
                  setDraft({ ...draft, priorityWeight: Number(event.target.value) || 1 })
                }
                className="w-24"
                aria-label="优先级权重"
              />
              <SwitchLabel
                checked={draft.enabled !== false}
                onCheckedChange={(checked) => setDraft({ ...draft, enabled: checked })}
                label="启用"
              />
            </div>
          </FormField>
        </div>

        <section className="grid gap-3 border-t border-[var(--border)] pt-4">
          <h4 className="text-sm font-semibold">来源参数 · {SOURCE_KIND_META[draft.kind].label}</h4>

          {draft.kind === SourceKind.Rss ? (
            <FormField label="RSS / Atom 地址" required>
              <Input
                type="url"
                value={draft.config.url}
                onChange={(event) =>
                  setDraft({ ...draft, config: { ...draft.config, url: event.target.value } })
                }
                placeholder="https://example.com/feed.xml"
              />
            </FormField>
          ) : null}

          {draft.kind === SourceKind.SiteMonitor ? (
            <div className="grid gap-3">
              <FormField
                label="目标列表页地址"
                required
                helper="每次运行会提取站内新文章链接并与历史记录做增量比对"
              >
                <Input
                  type="url"
                  value={draft.config.url}
                  onChange={(event) =>
                    setDraft({ ...draft, config: { ...draft.config, url: event.target.value } })
                  }
                  placeholder="https://www.anthropic.com/news"
                />
              </FormField>
              <div className="grid gap-3 md:grid-cols-2">
                <FormField
                  label="文章链接匹配规则（可选）"
                  helper="路径片段或正则，例如 /news/ 或 /blog/"
                >
                  <Input
                    value={draft.config.linkPattern ?? ""}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        config: {
                          ...draft.config,
                          linkPattern: event.target.value || undefined,
                        },
                      })
                    }
                    placeholder="/news/"
                  />
                </FormField>
                <FormField label="登录态抓取">
                  <SwitchLabel
                    className="min-h-10"
                    checked={Boolean(draft.config.useExtension)}
                    onCheckedChange={(checked) =>
                      setDraft({
                        ...draft,
                        config: { ...draft.config, useExtension: checked },
                      })
                    }
                    label="优先使用在线浏览器扩展抓取"
                  />
                </FormField>
              </div>
            </div>
          ) : null}

          {draft.kind === SourceKind.Feed ? (
            <div className="grid gap-3 md:grid-cols-2">
              <FormField label="榜单平台" required>
                <NativeSelect
                  value={draft.config.provider}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      config: {
                        provider: event.target.value as FeedSourceConfig["provider"],
                      },
                    })
                  }
                >
                  {FEED_PROVIDER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>

              {draft.config.provider === SourceFeedType.GithubTrending ? (
                <>
                  <FormField label="编程语言" helper="留空或 all 代表全语言">
                    <Input
                      value={draft.config.githubLanguage ?? "all"}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          config: { ...draft.config, githubLanguage: event.target.value },
                        })
                      }
                      placeholder="all / typescript / python / rust"
                    />
                  </FormField>
                  <FormField label="榜单周期">
                    <NativeSelect
                      value={draft.config.githubSince ?? "daily"}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          config: {
                            ...draft.config,
                            githubSince: event.target.value as GithubTrendingSince,
                          },
                        })
                      }
                    >
                      <option value="daily">每日热榜</option>
                      <option value="weekly">每周热榜</option>
                      <option value="monthly">每月热榜</option>
                    </NativeSelect>
                  </FormField>
                </>
              ) : null}

              {draft.config.provider === SourceFeedType.HfPapers ? (
                <FormField label="指定日期（可选）" helper="留空默认拉取最新一日高赞论文">
                  <Input
                    value={draft.config.hfDate ?? ""}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        config: { ...draft.config, hfDate: event.target.value || undefined },
                      })
                    }
                    placeholder="YYYY-MM-DD（留空默认今日）"
                  />
                </FormField>
              ) : null}

              {draft.config.provider === SourceFeedType.HnTop ? (
                <FormField label="HN 频道">
                  <NativeSelect
                    value={draft.config.hnCategory ?? "front_page"}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        config: {
                          ...draft.config,
                          hnCategory: event.target.value as HnFeedCategory,
                        },
                      })
                    }
                  >
                    <option value="front_page">首页热榜（Front Page）</option>
                    <option value="show_hn">Show HN（项目展示）</option>
                    <option value="ask_hn">Ask HN（社区讨论）</option>
                  </NativeSelect>
                </FormField>
              ) : null}

              {draft.config.provider === SourceFeedType.CnHotlist ? (
                <FormField label="中文科技站点">
                  <NativeSelect
                    value={draft.config.cnPlatform ?? "36kr"}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        config: {
                          ...draft.config,
                          cnPlatform: event.target.value as CnHotlistPlatform,
                        },
                      })
                    }
                  >
                    {CN_HOTLIST_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
              ) : null}

              {draft.config.provider === SourceFeedType.Reddit ? (
                <>
                  <FormField label="Subreddit 名称" required>
                    <Input
                      value={draft.config.redditSubreddit ?? ""}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          config: { ...draft.config, redditSubreddit: event.target.value },
                        })
                      }
                      placeholder="LocalLLaMA / MachineLearning / SaaS"
                    />
                  </FormField>
                  <FormField label="排序方式">
                    <NativeSelect
                      value={draft.config.redditSort ?? "hot"}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          config: {
                            ...draft.config,
                            redditSort: event.target.value as RedditFeedSort,
                          },
                        })
                      }
                    >
                      <option value="hot">热门（Hot）</option>
                      <option value="top">高赞（Top）</option>
                      <option value="new">最新（New）</option>
                      <option value="rising">飙升（Rising）</option>
                    </NativeSelect>
                  </FormField>
                </>
              ) : null}

              {draft.config.provider === SourceFeedType.Rsshub ? (
                <>
                  <FormField
                    label="RSSHub 路由"
                    required
                    helper="例如 /zhihu/hot 或 /weibo/search/hot"
                  >
                    <Input
                      value={draft.config.rsshubRoute ?? ""}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          config: { ...draft.config, rsshubRoute: event.target.value },
                        })
                      }
                      placeholder="/zhihu/hot"
                    />
                  </FormField>
                  <FormField label="RSSHub 实例（可选）" helper="留空自动使用已配连接或公共实例">
                    <NativeSelect
                      value={draft.config.rsshubConnectionId ?? ""}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          config: {
                            ...draft.config,
                            rsshubConnectionId: event.target.value || undefined,
                          },
                        })
                      }
                    >
                      <option value="">自动选择</option>
                      {rsshubConnections.map((conn) => (
                        <option key={conn.id} value={conn.id}>
                          {conn.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormField>
                </>
              ) : null}
            </div>
          ) : null}

          {draft.kind === SourceKind.Search ? (
            <div className="grid gap-3 md:grid-cols-2">
              <FormField label="检索关键词" required className="md:col-span-2">
                <Input
                  value={draft.config.query}
                  onChange={(event) =>
                    setDraft({ ...draft, config: { ...draft.config, query: event.target.value } })
                  }
                  placeholder="例如：AI Agent 工程实践 架构复盘"
                />
              </FormField>
              <FormField label="限定域名（可选）" helper="逗号分隔，仅保留指定站点结果">
                <Input
                  value={includeDomainsText}
                  onChange={(event) => setIncludeDomainsText(event.target.value)}
                  placeholder="openai.com, anthropic.com"
                />
              </FormField>
              <FormField label="排除域名（可选）" helper="逗号分隔，过滤内容农场或低质站点">
                <Input
                  value={excludeDomainsText}
                  onChange={(event) => setExcludeDomainsText(event.target.value)}
                  placeholder="csdn.net"
                />
              </FormField>
              <FormField label="首选搜索引擎（可选）" helper="默认自动按中英文路由并降级到内置搜索">
                <NativeSelect
                  value={draft.config.preferredConnectionId ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      config: {
                        ...draft.config,
                        preferredConnectionId: event.target.value || undefined,
                      },
                    })
                  }
                >
                  <option value="">智能自动路由（推荐）</option>
                  {searchConnections.map((conn) => (
                    <option key={conn.id} value={conn.id}>
                      {conn.connectorId === "twitter"
                        ? conn.settings.provider === "official"
                          ? `${conn.name}（官方 X API）`
                          : `${conn.name}（Sponsor · twitterapi.io）`
                        : conn.name}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField label="语言偏好（可选）">
                <Input
                  value={draft.config.language ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      config: { ...draft.config, language: event.target.value || undefined },
                    })
                  }
                  placeholder="zh-CN / en"
                />
              </FormField>
              {(() => {
                const selectedConn = searchConnections.find(
                  (conn) => conn.id === draft.config.preferredConnectionId,
                );
                return selectedConn?.connectorId === "twitter" &&
                  selectedConn.settings.provider !== "official" ? (
                  <div className="md:col-span-2">
                    <TwitterApiSponsorCard compact />
                  </div>
                ) : null;
              })()}
            </div>
          ) : null}

          {draft.kind === SourceKind.MediaChannel ? (
            <div className="grid gap-3 md:grid-cols-[200px_minmax(0,1fr)]">
              <FormField label="频道平台" required>
                <NativeSelect
                  value={draft.config.platform}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      config: {
                        ...draft.config,
                        platform: event.target.value as MediaChannelPlatform,
                      },
                    })
                  }
                >
                  <option value="youtube-channel">YouTube 频道</option>
                  <option value="bilibili-up">B 站 UP 主</option>
                  <option value="podcast-rss">播客 RSS</option>
                </NativeSelect>
              </FormField>
              <FormField
                label="频道标识或地址"
                required
                helper={
                  draft.config.platform === "youtube-channel"
                    ? "支持频道链接（/@handle 或 /channel/UC...）或频道 ID"
                    : draft.config.platform === "bilibili-up"
                      ? "支持 B 站空间链接（space.bilibili.com/12345）或数字 UID"
                      : "播客标准 RSS 订阅地址（需含音频 enclosure，转写需配置 Whisper 连接）"
                }
              >
                <Input
                  value={draft.config.target}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      config: { ...draft.config, target: event.target.value },
                    })
                  }
                  placeholder={
                    draft.config.platform === "youtube-channel"
                      ? "https://www.youtube.com/@OpenAI"
                      : draft.config.platform === "bilibili-up"
                        ? "https://space.bilibili.com/946974"
                        : "https://feeds.example.com/podcast.xml"
                  }
                />
              </FormField>
            </div>
          ) : null}

          {draft.kind === SourceKind.Url ? (
            <div className="grid gap-3">
              <FormField
                label="目标链接"
                required
                helper="自动识别网页、PDF 论文、YouTube/B站视频与音频"
              >
                <Input
                  type="url"
                  value={draft.config.url}
                  onChange={(event) =>
                    setDraft({ ...draft, config: { ...draft.config, url: event.target.value } })
                  }
                  placeholder="https://arxiv.org/pdf/2401.00001.pdf 或网页/视频链接"
                />
              </FormField>
              <SwitchLabel
                checked={Boolean(draft.config.useExtension)}
                onCheckedChange={(checked) =>
                  setDraft({
                    ...draft,
                    config: { ...draft.config, useExtension: checked },
                  })
                }
                label="需登录页面优先通过浏览器扩展采集"
              />
            </div>
          ) : null}

          {draft.kind === SourceKind.CustomApi ? (
            <div className="grid gap-3 md:grid-cols-2">
              <FormField label="JSON 接口地址" required className="md:col-span-2">
                <Input
                  type="url"
                  value={draft.config.url}
                  onChange={(event) =>
                    setDraft({ ...draft, config: { ...draft.config, url: event.target.value } })
                  }
                  placeholder="https://api.example.com/v1/trends"
                />
              </FormField>
              <FormField label="请求方法">
                <NativeSelect
                  value={draft.config.method ?? "GET"}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      config: { ...draft.config, method: event.target.value as "GET" | "POST" },
                    })
                  }
                >
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                </NativeSelect>
              </FormField>
              <FormField label="列表数组路径（itemsPath）" helper="根节点已是数组时可留空">
                <Input
                  value={draft.config.itemsPath ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      config: { ...draft.config, itemsPath: event.target.value || undefined },
                    })
                  }
                  placeholder="data.items"
                />
              </FormField>
              <FormField label="标题字段路径" required>
                <Input
                  value={draft.config.titleField}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      config: { ...draft.config, titleField: event.target.value },
                    })
                  }
                  placeholder="title"
                />
              </FormField>
              <FormField label="链接字段路径" required>
                <Input
                  value={draft.config.urlField}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      config: { ...draft.config, urlField: event.target.value },
                    })
                  }
                  placeholder="url"
                />
              </FormField>
              <FormField label="摘要字段路径（可选）">
                <Input
                  value={draft.config.summaryField ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      config: { ...draft.config, summaryField: event.target.value || undefined },
                    })
                  }
                  placeholder="summary"
                />
              </FormField>
              <FormField label="热度分字段路径（可选）">
                <Input
                  value={draft.config.scoreField ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      config: { ...draft.config, scoreField: event.target.value || undefined },
                    })
                  }
                  placeholder="score"
                />
              </FormField>
              <FormField label="请求头 JSON（可选）" className="md:col-span-2">
                <Textarea
                  className="min-h-20 font-mono text-xs"
                  value={headersJson}
                  onChange={(event) => setHeadersJson(event.target.value)}
                />
              </FormField>
            </div>
          ) : null}

          {draft.kind === SourceKind.Webhook ? (
            <div className="grid gap-3">
              <FormField label="用途说明（可选）">
                <Input
                  value={draft.config.description ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      config: { ...draft.config, description: event.target.value || undefined },
                    })
                  }
                  placeholder="例如：接收 n8n 每日筛选或浏览器扩展剪藏信号"
                />
              </FormField>
              {savedWebhookUrl ? (
                <div className="grid gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3 text-xs">
                  <div className="font-medium text-[var(--ink)]">推送接入信息（POST JSON）</div>
                  <div className="font-mono break-all text-[var(--muted-strong)]">
                    POST {savedWebhookUrl}
                  </div>
                  {savedWebhookToken ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono truncate text-[var(--muted-strong)]">
                        X-Source-Token: {savedWebhookToken}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          void navigator.clipboard.writeText(
                            `curl -X POST "${savedWebhookUrl}" -H "Content-Type: application/json" -H "X-Source-Token: ${savedWebhookToken}" -d '{"title":"示例信号","url":"https://example.com"}'`,
                          );
                          setCopiedToken(true);
                          setTimeout(() => setCopiedToken(false), 2000);
                        }}
                      >
                        {copiedToken ? (
                          <Check className="size-3.5" />
                        ) : (
                          <Copy className="size-3.5" />
                        )}
                        {copiedToken ? "已复制 cURL" : "复制 cURL"}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="text-xs text-[var(--muted-strong)]">
                  保存后将自动生成专属推送地址和认证令牌，同时支持浏览器扩展一键剪藏写入。
                </p>
              )}
            </div>
          ) : null}
        </section>

        <details className="border-t border-[var(--border)] pt-4">
          <summary className="cursor-pointer text-sm font-medium">
            信噪比过滤规则
            <span className="ml-2 text-xs font-normal text-[var(--muted)]">
              包含/排除关键词 · 最低热度分 · 时间窗口 · 条数上限
            </span>
          </summary>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <FormField label="包含关键词（可选）" helper="逗号分隔，命中任意词即保留">
              <Input
                value={includeKeywordsText}
                onChange={(event) => setIncludeKeywordsText(event.target.value)}
                placeholder="AI, Agent, LLM, TypeScript"
              />
            </FormField>
            <FormField label="排除关键词（可选）" helper="逗号分隔，命中任意词自动过滤">
              <Input
                value={excludeKeywordsText}
                onChange={(event) => setExcludeKeywordsText(event.target.value)}
                placeholder="招聘, 求职, 相亲, 租房"
              />
            </FormField>
            <FormField label="时间窗口">
              <NativeSelect
                value={draft.filters?.timeRange ?? ""}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    filters: {
                      ...draft.filters,
                      timeRange: (event.target.value as SourceTimeRange) || undefined,
                    },
                  })
                }
              >
                {TIME_RANGE_OPTIONS.map((opt) => (
                  <option key={opt.value || "any"} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="最低热度分">
                <Input
                  type="number"
                  min={0}
                  value={draft.filters?.minScore ?? ""}
                  onChange={(event) => {
                    const parsed =
                      event.target.value === "" ? undefined : Number(event.target.value);
                    setDraft({
                      ...draft,
                      filters: { ...draft.filters, minScore: parsed },
                    });
                  }}
                  placeholder="不限"
                />
              </FormField>
              <FormField label="最大返回条数">
                <Input
                  type="number"
                  min={1}
                  max={50}
                  value={draft.filters?.limit ?? 15}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      filters: {
                        ...draft.filters,
                        limit: Math.min(50, Math.max(1, Number(event.target.value) || 15)),
                      },
                    })
                  }
                />
              </FormField>
            </div>
          </div>
        </details>

        {preview ? <PreviewResultBox preview={preview} /> : null}
        <FormError error={save.error ?? previewMut.error} />
      </div>

      <AppDialogFooter className="flex justify-between gap-2">
        <Button
          loading={previewMut.isPending}
          disabled={!draft.name.trim()}
          onClick={handlePreview}
        >
          {!previewMut.isPending ? <FlaskConical className="size-4" /> : null}
          测试拉取
        </Button>
        <div className="flex gap-2">
          <Button onClick={() => onOpenChange(false)}>取消</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            disabled={!draft.name.trim()}
            onClick={() => {
              try {
                const body = buildPayload();
                save.mutate(
                  { id: source !== "new" ? source?.id : undefined, body },
                  {
                    onSuccess: () => {
                      onOpenChange(false);
                      notifications.success("数据源已保存", `“${body.name}”已可用于内容方案。`);
                    },
                    onError: (error) => notifications.error("保存数据源失败", error),
                  },
                );
              } catch (error) {
                notifications.error("保存数据源失败", error);
              }
            }}
          >
            保存数据源
          </Button>
        </div>
      </AppDialogFooter>
    </AppDialog>
  );
}

function PreviewResultBox({ preview }: { preview: SourcePreviewResult }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="grid gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={
            preview.ok ? "font-medium text-[var(--success)]" : "font-medium text-[var(--danger)]"
          }
        >
          {preview.ok
            ? `试拉成功：原始 ${preview.rawCount} 条 → 过滤后保留 ${preview.keptCount} 条`
            : `试拉失败：${preview.error ?? "未知错误"}`}
        </span>
        <span className="text-[var(--muted)]">{preview.latencyMs} ms</span>
      </div>
      {preview.items.length > 0 ? (
        <ul className="max-h-56 divide-y divide-[var(--border)] overflow-y-auto rounded border border-[var(--border)] bg-[var(--surface)]">
          {preview.items.slice(0, 12).map((item, idx) => (
            <li key={`${item.url}-${idx}`} className="grid gap-0.5 px-2.5 py-2">
              <div className="flex items-start justify-between gap-2">
                <a
                  href={safeHref(item.url)}
                  target="_blank"
                  rel="noreferrer"
                  className={cn(
                    "font-medium hover:underline",
                    item.filteredOutReason
                      ? "text-[var(--muted)] line-through"
                      : "text-[var(--ink)]",
                  )}
                >
                  {item.title}
                </a>
                <div className="flex shrink-0 items-center gap-1">
                  {typeof item.score === "number" ? (
                    <Badge tone="neutral">★ {item.score}</Badge>
                  ) : null}
                  {item.filteredOutReason ? (
                    <Badge tone="warning">{item.filteredOutReason}</Badge>
                  ) : null}
                </div>
              </div>
              {item.snippet ? (
                <p className="line-clamp-2 text-[11px] text-[var(--muted-strong)]">
                  {item.snippet}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function SourcePreviewDialog({
  target,
  onClose,
  onRetry,
}: {
  target: {
    source: Source;
    result: SourcePreviewResult | null;
    loading: boolean;
    error: unknown;
  } | null;
  onClose(): void;
  onRetry(): void;
}) {
  return (
    <AppDialog
      open={Boolean(target)}
      onOpenChange={(open) => !open && onClose()}
      title={target ? `试拉预览 · ${target.source.name}` : "试拉预览"}
      description="实时测试数据源连通性、解析结果与过滤规则效果（不消耗写稿 Token）。"
      size="wide"
    >
      <div className="grid gap-3">
        {target?.loading ? (
          <p className="py-8 text-center text-sm text-[var(--muted)]">正在拉取最新候选…</p>
        ) : target?.result ? (
          <PreviewResultBox preview={target.result} />
        ) : null}
        <FormError error={target?.error} />
      </div>
      <AppDialogFooter className="flex justify-end gap-2">
        <Button variant="secondary" disabled={target?.loading} onClick={onRetry}>
          重新拉取
        </Button>
        <Button variant="primary" onClick={onClose}>
          关闭
        </Button>
      </AppDialogFooter>
    </AppDialog>
  );
}

function SourcePacksDialog({
  open,
  packs,
  onOpenChange,
}: {
  open: boolean;
  packs: SourcePackDefinition[];
  onOpenChange(open: boolean): void;
}) {
  const qc = useQueryClient();
  const apply = useMutation({
    mutationFn: (packId: string) => applySourcePack(packId),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: sourcesKey() });
      void qc.invalidateQueries({ queryKey: ["workspace"] });
      notifications.success(
        `已导入「${res.packName}」`,
        `新增 ${res.created.length} 个数据源${res.skipped ? `（跳过 ${res.skipped} 个同名源）` : ""}。`,
      );
      onOpenChange(false);
    },
    onError: (error) => notifications.error("导入预设包失败", error),
  });

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="行业预设来源包"
      description="一键批量创建高信噪比追踪源并自动打好分组标签，可直接按标签绑定到内容方案。"
      size="medium"
    >
      <div className="divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border)]">
        {packs.map((pack) => (
          <div
            key={pack.id}
            className="flex items-start justify-between gap-4 bg-[var(--surface)] p-3.5"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <Sparkles className="size-3.5 text-[var(--muted-strong)]" />
                <strong className="text-sm font-semibold">{pack.name}</strong>
                <Badge tone="neutral">{pack.sources.length} 个源</Badge>
                {pack.tags.map((tag) => (
                  <Badge key={tag} tone="neutral">
                    #{tag}
                  </Badge>
                ))}
              </div>
              <p className="mt-1 text-xs leading-5 text-[var(--muted-strong)]">
                {pack.description}
              </p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              loading={apply.isPending && apply.variables === pack.id}
              onClick={() => apply.mutate(pack.id)}
            >
              一键导入
            </Button>
          </div>
        ))}
      </div>
    </AppDialog>
  );
}

function OpmlImportDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const [opml, setOpml] = useState("");
  const [tagsText, setTagsText] = useState("");
  const qc = useQueryClient();
  const importMut = useMutation({
    mutationFn: () => importOpml(opml, splitCsv(tagsText)),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: sourcesKey() });
      void qc.invalidateQueries({ queryKey: ["workspace"] });
      notifications.success(
        "OPML 导入完成",
        `共解析 ${res.totalParsed} 条，新增 ${res.created.length} 个 RSS 源${res.skipped ? `（跳过 ${res.skipped} 个重复源）` : ""}。`,
      );
      setOpml("");
      setTagsText("");
      onOpenChange(false);
    },
    onError: (error) => notifications.error("OPML 导入失败", error),
  });

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="批量导入 OPML 订阅"
      description="粘贴或上传标准 OPML 文件，自动保留原有文件夹分类作为分组标签。"
      size="medium"
    >
      <div className="grid gap-4">
        <FormField label="选择 OPML 文件（可选）">
          <Input
            type="file"
            accept=".opml,.xml,text/xml,application/xml"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              void file.text().then((text) => setOpml(text));
            }}
          />
        </FormField>
        <FormField label="或直接粘贴 OPML 内容" required>
          <Textarea
            className="min-h-40 font-mono text-xs"
            value={opml}
            onChange={(event) => setOpml(event.target.value)}
            placeholder='<opml version="2.0"><body><outline text="AI" xmlUrl="https://..." /></body></opml>'
          />
        </FormField>
        <FormField label="附加统一标签（可选）" helper="逗号分隔">
          <Input
            value={tagsText}
            onChange={(event) => setTagsText(event.target.value)}
            placeholder="RSS导入, 行业资讯"
          />
        </FormField>
        <FormError error={importMut.error} />
      </div>
      <AppDialogFooter className="flex justify-end gap-2">
        <Button onClick={() => onOpenChange(false)}>取消</Button>
        <Button
          variant="primary"
          loading={importMut.isPending}
          disabled={!opml.trim()}
          onClick={() => importMut.mutate()}
        >
          开始导入
        </Button>
      </AppDialogFooter>
    </AppDialog>
  );
}

function SourceSignalsDialog({ source, onClose }: { source: Source | null; onClose(): void }) {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["source-signals", source?.id ?? ""],
    queryFn: () => listSourceSignals(source!.id),
    enabled: Boolean(source),
  });
  const signals = data?.items ?? [];

  return (
    <AppDialog
      open={Boolean(source)}
      onOpenChange={(open) => !open && onClose()}
      title={source ? `已收信号 · ${source.name}` : "已收信号"}
      description="查看该数据源最近缓存或通过 Webhook / 浏览器扩展剪藏推入的候选信号与消费状态。"
      size="wide"
    >
      <div className="grid gap-3">
        {isLoading ? (
          <p className="py-8 text-center text-sm text-[var(--muted)]">正在加载信号列表…</p>
        ) : signals.length === 0 ? (
          <p className="py-8 text-center text-sm text-[var(--muted)]">
            暂无已记录信号；可点击「试拉」或等待定时任务 / Webhook 推流写入。
          </p>
        ) : (
          <ul className="max-h-96 divide-y divide-[var(--border)] overflow-y-auto rounded-[var(--radius-sm)] border border-[var(--border)]">
            {signals.map((sig) => (
              <li key={sig.id} className="grid gap-1 bg-[var(--surface)] px-3 py-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <a
                    href={safeHref(sig.url)}
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-[var(--ink)] hover:underline"
                  >
                    {sig.title}
                  </a>
                  <div className="flex shrink-0 items-center gap-1">
                    <Badge tone="neutral">{sig.origin}</Badge>
                    <Badge tone={sig.consumedAt ? "neutral" : "success"}>
                      {sig.consumedAt ? "已消费" : "待消费"}
                    </Badge>
                  </div>
                </div>
                {sig.snippet ? (
                  <p className="line-clamp-2 text-[11px] text-[var(--muted-strong)]">
                    {sig.snippet}
                  </p>
                ) : null}
                <div className="text-[11px] text-[var(--muted)]">
                  入池时间：{new Date(sig.fetchedAt).toLocaleString()}
                  {sig.consumedAt ? ` · 消费于 ${new Date(sig.consumedAt).toLocaleString()}` : ""}
                </div>
              </li>
            ))}
          </ul>
        )}
        <FormError error={error} />
      </div>
      <AppDialogFooter className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => void refetch()}>
          刷新
        </Button>
        <Button variant="primary" onClick={onClose}>
          关闭
        </Button>
      </AppDialogFooter>
    </AppDialog>
  );
}

function ConsumedSourcesDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const [search, setSearch] = useState("");
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["consumed-sources", search],
    queryFn: () => listConsumedSources(search),
    enabled: open,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => deleteConsumedSource(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["consumed-sources"] });
      notifications.success("已撤销去重记录", "下次运行时将重新允许采纳该链接。");
    },
    onError: (err) => notifications.error("撤销失败", err),
  });
  const clearAll = useMutation({
    mutationFn: () => clearConsumedSources(),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ["consumed-sources"] });
      notifications.success("去重记忆已清空", `共清理 ${res.removed} 条历史记录。`);
    },
    onError: (err) => notifications.error("清空失败", err),
  });
  const items = data?.items ?? [];

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="跨期去重记忆"
      description="这里记录了近期已用于生成文章的链接；撤销某条记录即可允许定时任务重新采纳该选题。"
      size="wide"
    >
      <div className="grid gap-3">
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]"
          />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="按标题或网址搜索已报道记录…"
            className="pl-9"
          />
        </div>
        {isLoading ? (
          <p className="py-8 text-center text-sm text-[var(--muted)]">正在加载去重记录…</p>
        ) : items.length === 0 ? (
          <p className="py-8 text-center text-sm text-[var(--muted)]">暂无已消费去重记录。</p>
        ) : (
          <ul className="max-h-96 divide-y divide-[var(--border)] overflow-y-auto rounded-[var(--radius-sm)] border border-[var(--border)]">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex items-start justify-between gap-3 bg-[var(--surface)] px-3 py-2.5 text-xs"
              >
                <div className="min-w-0 grid gap-0.5">
                  <a
                    href={safeHref(item.canonicalUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="truncate font-medium text-[var(--ink)] hover:underline"
                  >
                    {item.title || item.canonicalUrl}
                  </a>
                  <div className="truncate text-[11px] text-[var(--muted)]">
                    {item.canonicalUrl}
                  </div>
                  <div className="text-[11px] text-[var(--muted-strong)]">
                    作用域：{item.scopeKind === "identity" ? "内容身份" : "内容方案"} · 消费于{" "}
                    {new Date(item.consumedAt).toLocaleString()}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={revoke.isPending && revoke.variables === item.id}
                  onClick={() => revoke.mutate(item.id)}
                >
                  <RotateCcw className="size-3.5" />
                  撤销
                </Button>
              </li>
            ))}
          </ul>
        )}
        <FormError error={error ?? revoke.error ?? clearAll.error} />
      </div>
      <AppDialogFooter className="flex justify-between gap-2">
        <Button
          variant="ghost"
          disabled={!items.length}
          loading={clearAll.isPending}
          onClick={() => clearAll.mutate()}
        >
          <Trash2 className="size-3.5" />
          清空全部去重记忆
        </Button>
        <Button variant="primary" onClick={() => onOpenChange(false)}>
          关闭
        </Button>
      </AppDialogFooter>
    </AppDialog>
  );
}

function describeSource(source: Source): string {
  const parts: string[] = [];
  switch (source.kind) {
    case SourceKind.Rss:
      parts.push(source.config.url);
      break;
    case SourceKind.SiteMonitor:
      parts.push(source.config.url);
      if (source.config.linkPattern) parts.push(`匹配 ${source.config.linkPattern}`);
      break;
    case SourceKind.Feed:
      parts.push(source.config.provider);
      if (source.config.githubLanguage)
        parts.push(`${source.config.githubLanguage}/${source.config.githubSince ?? "daily"}`);
      if (source.config.cnPlatform) parts.push(source.config.cnPlatform);
      if (source.config.redditSubreddit) parts.push(`r/${source.config.redditSubreddit}`);
      if (source.config.rsshubRoute) parts.push(source.config.rsshubRoute);
      break;
    case SourceKind.Search:
      parts.push(`“${source.config.query}”`);
      if (source.config.includeDomains?.length) {
        parts.push(`限定 ${source.config.includeDomains.join(", ")}`);
      }
      break;
    case SourceKind.MediaChannel:
      parts.push(`${source.config.platform} · ${source.config.target}`);
      break;
    case SourceKind.Url:
      parts.push(source.config.url);
      break;
    case SourceKind.CustomApi:
      parts.push(`${source.config.method ?? "GET"} ${source.config.url}`);
      break;
    case SourceKind.Webhook:
      parts.push(source.config.description || `/api/webhooks/sources/${source.id}`);
      break;
  }
  if (source.filters?.timeRange) parts.push(`窗口 ${source.filters.timeRange}`);
  if (source.filters?.minScore) parts.push(`热度 ≥ ${source.filters.minScore}`);
  if (source.filters?.excludeKeywords?.length) {
    parts.push(`排除 ${source.filters.excludeKeywords.length} 词`);
  }
  return parts.join(" · ");
}

function splitCsv(value: string): string[] {
  return value
    .split(/[,，\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function safeHref(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.toString()
      : undefined;
  } catch {
    return undefined;
  }
}
