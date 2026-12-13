import type {
  ChannelAccount,
  ChannelDefinition,
  ChannelPublicationTemplate,
  PublicationLayoutSelection,
  PublicationDestinationSelection,
  PublicationTypeProfileDefinition,
  WritingStyle,
  WritingStyleSelection,
} from "#platform/api/types.ts";
import { PublicationLayoutMode, WritingStyleMode } from "#platform/api/types.ts";
import { useNavigate } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { NativeSelect } from "#components/ui/select.tsx";
import { Switch } from "#components/ui/switch.tsx";
import { cn } from "#lib/utils.ts";

export function PublicationDestinationPicker({
  accounts,
  channels,
  profiles,
  templates = [],
  writingStyles = [],
  value,
  onChange,
  overrideSourceLabel = "内容方案",
}: {
  accounts: ChannelAccount[];
  channels: ChannelDefinition[];
  profiles: PublicationTypeProfileDefinition[];
  templates?: ChannelPublicationTemplate[];
  writingStyles?: WritingStyle[];
  value: PublicationDestinationSelection[];
  onChange(value: PublicationDestinationSelection[]): void;
  overrideSourceLabel?: "内容方案" | "手动发布";
}) {
  const navigate = useNavigate();
  const enabledAccounts = accounts.filter((account) => account.enabled !== false);
  if (!enabledAccounts.length) {
    return (
      <div className="border-y border-[var(--border)] py-6 text-sm text-[var(--muted-strong)]">
        还没有可用发布账号。请先在“发布账号”中完成渠道账号配置。
      </div>
    );
  }
  return (
    <div className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
      {channels.map((channel) => {
        const channelAccounts = enabledAccounts.filter((account) => account.channel === channel.id);
        if (!channelAccounts.length) return null;
        const channelProfiles = profiles.filter((profile) => profile.channel === channel.id);
        const channelStyles = writingStyles.filter(
          (style) => style.enabled && (!style.channel || style.channel === channel.id),
        );
        return (
          <section key={channel.id} className="py-4">
            <div className="mb-2 px-1">
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-semibold">{channel.name}</h4>
                <Badge tone={channel.tier === "experimental" ? "warning" : "success"}>
                  {channel.tier === "experimental" ? "实验性" : "稳定"}
                </Badge>
              </div>
              <p className="mt-0.5 text-xs text-[var(--muted)]">{channel.description}</p>
            </div>
            <div className="divide-y divide-[var(--border)]">
              {channelAccounts.map((account) => {
                const selected = value.filter((item) => item.accountId === account.id);
                const checked = selected.length > 0;
                return (
                  <div
                    key={account.id}
                    className="grid gap-3 px-1 py-3 sm:grid-cols-[minmax(180px,0.7fr)_minmax(0,1.3fr)]"
                  >
                    <div className="flex items-center gap-3">
                      <Switch
                        id={`dest-account-${account.id}`}
                        checked={checked}
                        ariaLabel={account.name}
                        onCheckedChange={(nextChecked) =>
                          onChange(
                            !nextChecked
                              ? value.filter((item) => item.accountId !== account.id)
                              : [
                                  ...value,
                                  {
                                    accountId: account.id,
                                    publicationType: channel.defaultPublicationType,
                                  },
                                ],
                          )
                        }
                      />
                      <label htmlFor={`dest-account-${account.id}`} className="cursor-pointer">
                        <strong className="block text-sm font-medium">{account.name}</strong>
                        <span className="mt-0.5 block text-xs text-[var(--muted)]">
                          {account.connectorId ?? "渠道连接"}
                        </span>
                      </label>
                    </div>
                    {checked ? (
                      <div className="grid gap-3">
                        {channelProfiles.map((profile) => {
                          const profileChecked = selected.some(
                            (item) => item.publicationType === profile.type,
                          );
                          const profileSwitchId = `dest-profile-${account.id}-${profile.type}`;
                          return (
                            <div key={profile.type} className="grid gap-2">
                              <div
                                className={cn(
                                  "flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs",
                                  profileChecked
                                    ? "border-[var(--accent)] bg-[var(--accent-bg)]"
                                    : "border-[var(--border)]",
                                )}
                              >
                                <label
                                  htmlFor={profileSwitchId}
                                  className="flex-1 cursor-pointer select-none font-medium text-[var(--ink)]"
                                >
                                  {profile.name}
                                </label>
                                <Switch
                                  id={profileSwitchId}
                                  size="sm"
                                  checked={profileChecked}
                                  ariaLabel={profile.name}
                                  onCheckedChange={(nextChecked) => {
                                    const other = value.filter(
                                      (item) =>
                                        item.accountId !== account.id ||
                                        item.publicationType !== profile.type,
                                    );
                                    onChange(
                                      !nextChecked
                                        ? selected.length === 1
                                          ? value
                                          : other
                                        : [
                                            ...value,
                                            {
                                              accountId: account.id,
                                              publicationType: profile.type,
                                            },
                                          ],
                                    );
                                  }}
                                />
                              </div>
                              {profileChecked ? (
                                <DestinationPresentationEditor
                                  account={account}
                                  profile={profile}
                                  templates={templates}
                                  writingStyles={channelStyles}
                                  value={selected.find(
                                    (item) => item.publicationType === profile.type,
                                  )!}
                                  sourceLabel={overrideSourceLabel}
                                  onManageTemplates={() =>
                                    navigate({
                                      to: "/publishing/templates",
                                      search: {
                                        channel: channel.id,
                                        publicationType: profile.type,
                                        page: 1,
                                      },
                                    })
                                  }
                                  onManageStyles={() =>
                                    navigate({
                                      to: "/publishing/styles",
                                      search: { channel: channel.id, page: 1 },
                                    })
                                  }
                                  onChange={(next) =>
                                    onChange(
                                      value.map((item) =>
                                        item.accountId === account.id &&
                                        item.publicationType === profile.type
                                          ? next
                                          : item,
                                      ),
                                    )
                                  }
                                />
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function DestinationPresentationEditor({
  account,
  profile,
  templates,
  writingStyles,
  value,
  sourceLabel,
  onManageTemplates,
  onManageStyles,
  onChange,
}: {
  account: ChannelAccount;
  profile: PublicationTypeProfileDefinition;
  templates: ChannelPublicationTemplate[];
  writingStyles: WritingStyle[];
  value: PublicationDestinationSelection;
  sourceLabel: "内容方案" | "手动发布";
  onManageTemplates(): void;
  onManageStyles(): void;
  onChange(value: PublicationDestinationSelection): void;
}) {
  const layout = value.layout ??
    layoutFromOptions(value.options) ?? { mode: PublicationLayoutMode.Inherit };
  const writingStyle = value.writingStyle ?? { mode: WritingStyleMode.Inherit };
  const matchingTemplates = templates.filter(
    (template) =>
      template.enabled &&
      template.channel === profile.channel &&
      template.publicationType === profile.type &&
      template.templateKind === profile.layout?.templateKind,
  );
  const templateValue = layout.templateId
    ? layout.templateVersionId
      ? `${layout.templateId}:${layout.templateVersionId}`
      : `${layout.templateId}:active`
    : "";
  const selectedTemplate = matchingTemplates.find((template) => template.id === layout.templateId);
  const selectedVersion = selectedTemplate?.versions.find(
    (version) => version.id === layout.templateVersionId,
  );
  const latestVersion = selectedTemplate?.versions.at(-1);

  const updateLayout = (next: PublicationLayoutSelection) => {
    const restOptions = value.options ? { ...value.options } : undefined;
    if (restOptions) delete restOptions["layout"];
    onChange({
      ...value,
      layout: next,
      ...(sourceLabel === "手动发布"
        ? { options: { ...restOptions, layoutSource: "manual" } }
        : restOptions && Object.keys(restOptions).length
          ? { options: restOptions }
          : { options: undefined }),
    });
  };

  const updateStyle = (next: WritingStyleSelection) =>
    onChange({
      ...value,
      writingStyle: next,
    });

  const effectiveStyleInfo = effectiveWritingStyle(
    account,
    profile.type,
    writingStyle,
    writingStyles,
    sourceLabel,
  );
  const effectiveLayoutInfo = profile.layout
    ? effectiveLayout(account, profile.type, layout, matchingTemplates, sourceLabel)
    : undefined;

  return (
    <div className="grid gap-2.5 border-l border-[var(--border)] pl-3">
      <div className="grid gap-1.5">
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <NativeSelect
            aria-label={`${profile.name}写作风格`}
            value={writingStyle.mode}
            onChange={(event) =>
              updateStyle({ mode: event.target.value as WritingStyleSelection["mode"] })
            }
          >
            <option value={WritingStyleMode.Inherit}>写作风格：跟随账号</option>
            <option value={WritingStyleMode.None}>写作风格：不改写（使用主稿）</option>
            <option value={WritingStyleMode.Style}>写作风格：指定风格</option>
          </NativeSelect>
          <Button variant="ghost" size="sm" onClick={onManageStyles}>
            <ExternalLink className="size-3.5" />
            管理风格
          </Button>
        </div>
        {writingStyle.mode === WritingStyleMode.Style ? (
          <NativeSelect
            aria-label={`${profile.name}指定写作风格`}
            value={writingStyle.styleId ?? ""}
            onChange={(event) =>
              updateStyle({
                mode: WritingStyleMode.Style,
                styleId: event.target.value || undefined,
              })
            }
          >
            <option value="">请选择写作风格</option>
            {writingStyles.map((style) => (
              <option key={style.id} value={style.id}>
                {style.name}
                {style.builtIn ? "（内置）" : ""}
              </option>
            ))}
          </NativeSelect>
        ) : null}
      </div>

      {profile.layout ? (
        <div className="grid gap-1.5">
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <NativeSelect
              aria-label={`${profile.name}排版策略`}
              value={layout.mode}
              onChange={(event) =>
                updateLayout({ mode: event.target.value as PublicationLayoutSelection["mode"] })
              }
            >
              <option value={PublicationLayoutMode.Inherit}>排版模板：跟随账号</option>
              <option value={PublicationLayoutMode.Adaptive}>排版模板：自适应</option>
              <option value={PublicationLayoutMode.Template}>排版模板：指定模板</option>
            </NativeSelect>
            <Button variant="ghost" size="sm" onClick={onManageTemplates}>
              <ExternalLink className="size-3.5" />
              管理模板
            </Button>
          </div>
          {layout.mode === PublicationLayoutMode.Template ? (
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <NativeSelect
                aria-label={`${profile.name}固定模板版本`}
                value={templateValue}
                onChange={(event) => {
                  const raw = event.target.value;
                  if (!raw) {
                    updateLayout({ mode: PublicationLayoutMode.Template });
                    return;
                  }
                  const [templateId, versionToken] = raw.split(":");
                  updateLayout({
                    mode: PublicationLayoutMode.Template,
                    templateId,
                    ...(versionToken && versionToken !== "active"
                      ? { templateVersionId: versionToken }
                      : {}),
                  });
                }}
              >
                <option value="">请选择排版模板</option>
                {matchingTemplates.flatMap((template) => {
                  const activeVersion =
                    template.versions.find((item) => item.id === template.activeVersionId) ??
                    template.versions.at(-1);
                  return [
                    <option key={`${template.id}:active`} value={`${template.id}:active`}>
                      {template.name}（跟随激活版本
                      {activeVersion ? ` · 当前 v${activeVersion.version}` : ""}）
                    </option>,
                    ...template.versions.map((version) => (
                      <option key={version.id} value={`${template.id}:${version.id}`}>
                        {template.name} · 锁定 v{version.version}
                      </option>
                    )),
                  ];
                })}
              </NativeSelect>
              {latestVersion &&
              selectedVersion &&
              latestVersion.version > selectedVersion.version ? (
                <Button
                  size="sm"
                  onClick={() =>
                    updateLayout({
                      mode: PublicationLayoutMode.Template,
                      templateId: layout.templateId,
                    })
                  }
                >
                  切为跟随激活版本
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <p className="text-xs text-[var(--muted-strong)]">
        最终生效：
        <strong className="font-medium text-[var(--ink)]">{effectiveStyleInfo.label}</strong>（
        {effectiveStyleInfo.source}）
        {effectiveLayoutInfo ? (
          <>
            {" · "}
            <strong className="font-medium text-[var(--ink)]">{effectiveLayoutInfo.label}</strong>（
            {effectiveLayoutInfo.source}）
          </>
        ) : null}
      </p>
    </div>
  );
}

function layoutFromOptions(
  options: PublicationDestinationSelection["options"],
): PublicationLayoutSelection | undefined {
  const value = options?.["layout"];
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as unknown as PublicationLayoutSelection;
}

function effectiveWritingStyle(
  account: ChannelAccount,
  publicationType: string,
  selected: WritingStyleSelection,
  styles: WritingStyle[],
  sourceLabel: string,
): { label: string; source: string } {
  let current = selected;
  let source = sourceLabel;
  if (current.mode === WritingStyleMode.Inherit) {
    current = account.publisher?.writingStyles?.[publicationType] ?? {
      mode: WritingStyleMode.None,
    };
    source = account.publisher?.writingStyles?.[publicationType] ? "发布账号" : "默认";
  }
  if (current.mode === WritingStyleMode.None) return { label: "使用主稿", source };
  const style = styles.find((item) => item.id === current.styleId);
  return {
    label: style ? style.name : "尚未选择写作风格",
    source,
  };
}

function effectiveLayout(
  account: ChannelAccount,
  publicationType: string,
  selected: PublicationLayoutSelection,
  templates: ChannelPublicationTemplate[],
  sourceLabel: string,
): { label: string; source: string } {
  let layout = selected;
  let source = sourceLabel;
  if (layout.mode === PublicationLayoutMode.Inherit) {
    layout = account.publisher?.layouts?.[publicationType] ?? {
      mode: PublicationLayoutMode.Adaptive,
    };
    source = account.publisher?.layouts?.[publicationType] ? "发布账号" : "渠道内置";
  }
  if (layout.mode === PublicationLayoutMode.Adaptive) return { label: "自适应排版", source };
  const template = templates.find((item) => item.id === layout.templateId);
  if (!template) return { label: "尚未选择排版模板", source };
  if (layout.templateVersionId) {
    const version = template.versions.find((item) => item.id === layout.templateVersionId);
    return {
      label: version ? `${template.name} v${version.version}` : "模板版本不存在",
      source,
    };
  }
  const activeVersion =
    template.versions.find((item) => item.id === template.activeVersionId) ??
    template.versions.at(-1);
  return {
    label: activeVersion
      ? `${template.name}（激活 v${activeVersion.version}）`
      : `${template.name}（无可用版本）`,
    source,
  };
}
