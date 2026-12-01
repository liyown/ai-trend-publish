import type {
  ChannelAccount,
  ChannelDefinition,
  ChannelPublicationTemplate,
  JsonValue,
  PublicationLayoutSelection,
  PublicationDestinationSelection,
  PublicationTypeProfileDefinition,
} from "#platform/api/types.ts";
import { PublicationLayoutMode } from "#platform/api/types.ts";
import { useNavigate } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { Button } from "#components/ui/button.tsx";
import { NativeSelect } from "#components/ui/select.tsx";
import { cn } from "#lib/utils.ts";

export function PublicationDestinationPicker({
  accounts,
  channels,
  profiles,
  templates = [],
  value,
  onChange,
  overrideSourceLabel = "内容方案",
}: {
  accounts: ChannelAccount[];
  channels: ChannelDefinition[];
  profiles: PublicationTypeProfileDefinition[];
  templates?: ChannelPublicationTemplate[];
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
        return (
          <section key={channel.id} className="py-4">
            <div className="mb-2 px-1">
              <h4 className="text-sm font-semibold">{channel.name}</h4>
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
                    <label className="flex cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          onChange(
                            checked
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
                      <span>
                        <strong className="block text-sm font-medium">{account.name}</strong>
                        <span className="mt-0.5 block text-xs text-[var(--muted)]">
                          {account.connectorId ?? "渠道连接"}
                        </span>
                      </span>
                    </label>
                    {checked ? (
                      <div className="grid gap-3">
                        {channelProfiles.map((profile) => {
                          const profileChecked = selected.some(
                            (item) => item.publicationType === profile.type,
                          );
                          return (
                            <div key={profile.type} className="grid gap-2">
                              <label
                                className={cn(
                                  "flex cursor-pointer items-center gap-2 rounded border px-2.5 py-1.5 text-xs",
                                  profileChecked
                                    ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                                    : "border-[var(--border)]",
                                )}
                              >
                                <input
                                  type="checkbox"
                                  checked={profileChecked}
                                  onChange={() => {
                                    const other = value.filter(
                                      (item) =>
                                        item.accountId !== account.id ||
                                        item.publicationType !== profile.type,
                                    );
                                    onChange(
                                      profileChecked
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
                                {profile.name}
                              </label>
                              {profileChecked && profile.layout ? (
                                <DestinationLayoutEditor
                                  account={account}
                                  profile={profile}
                                  templates={templates}
                                  value={selected.find(
                                    (item) => item.publicationType === profile.type,
                                  )!}
                                  sourceLabel={overrideSourceLabel}
                                  onManageTemplates={() =>
                                    navigate({
                                      to: "/publishing/channels/$channel/$publicationType/templates",
                                      params: {
                                        channel: channel.id,
                                        publicationType: profile.type,
                                      },
                                      search: { page: 1 },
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

function DestinationLayoutEditor({
  account,
  profile,
  templates,
  value,
  sourceLabel,
  onManageTemplates,
  onChange,
}: {
  account: ChannelAccount;
  profile: PublicationTypeProfileDefinition;
  templates: ChannelPublicationTemplate[];
  value: PublicationDestinationSelection;
  sourceLabel: "内容方案" | "手动发布";
  onManageTemplates(): void;
  onChange(value: PublicationDestinationSelection): void;
}) {
  const layout = layoutFromOptions(value.options) ?? { mode: PublicationLayoutMode.Inherit };
  const matchingTemplates = templates.filter(
    (template) =>
      template.enabled &&
      template.channel === profile.channel &&
      template.publicationType === profile.type &&
      template.templateKind === profile.layout?.templateKind,
  );
  const templateValue =
    layout.templateId && layout.templateVersionId
      ? `${layout.templateId}:${layout.templateVersionId}`
      : "";
  const selectedTemplate = matchingTemplates.find((template) => template.id === layout.templateId);
  const selectedVersion = selectedTemplate?.versions.find(
    (version) => version.id === layout.templateVersionId,
  );
  const latestVersion = selectedTemplate?.versions.at(-1);
  const updateLayout = (next: PublicationLayoutSelection) =>
    onChange({
      ...value,
      options: {
        ...value.options,
        layout: next as unknown as JsonValue,
        ...(sourceLabel === "手动发布" ? { layoutSource: "manual" } : {}),
      },
    });
  const effective = effectiveLayout(account, profile.type, layout, matchingTemplates, sourceLabel);
  return (
    <div className="grid gap-2 border-l border-[var(--border)] pl-3">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <NativeSelect
          aria-label={`${profile.name}排版策略`}
          value={layout.mode}
          onChange={(event) =>
            updateLayout({ mode: event.target.value as PublicationLayoutSelection["mode"] })
          }
        >
          <option value={PublicationLayoutMode.Inherit}>跟随账号</option>
          <option value={PublicationLayoutMode.Adaptive}>自适应</option>
          <option value={PublicationLayoutMode.Template}>固定模板</option>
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
              const [templateId, templateVersionId] = event.target.value.split(":");
              updateLayout({ ...layout, templateId, templateVersionId });
            }}
          >
            <option value="">请选择具体模板版本</option>
            {matchingTemplates.flatMap((template) =>
              template.versions.map((version) => (
                <option key={version.id} value={`${template.id}:${version.id}`}>
                  {template.name} v{version.version}
                </option>
              )),
            )}
          </NativeSelect>
          {latestVersion && selectedVersion && latestVersion.version > selectedVersion.version ? (
            <Button
              size="sm"
              onClick={() =>
                updateLayout({
                  ...layout,
                  templateVersionId: latestVersion.id,
                })
              }
            >
              升级到 v{latestVersion.version}
            </Button>
          ) : null}
        </div>
      ) : null}
      <p className="text-xs text-[var(--muted-strong)]">
        最终生效：<strong className="font-medium text-[var(--ink)]">{effective.label}</strong> ·
        来自{effective.source}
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
  if (layout.mode === PublicationLayoutMode.Adaptive) return { label: "自适应", source };
  const template = templates.find((item) => item.id === layout.templateId);
  const version = template?.versions.find((item) => item.id === layout.templateVersionId);
  const label = template && version ? `${template.name} v${version.version}` : "尚未选择模板版本";
  return {
    label,
    source,
  };
}
