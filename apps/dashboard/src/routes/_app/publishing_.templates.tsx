import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { PageGrid } from "#components/product/page-grid.tsx";
import { useWorkspaceSnapshot } from "#platform/api/use-workspace-snapshot.ts";
import { ChannelTemplatesPage } from "./publishing/-channel-templates.tsx";

export const Route = createFileRoute("/_app/publishing_/templates")({
  validateSearch: (search: Record<string, unknown>) => ({
    page: Math.max(1, Number(search["page"] ?? 1) || 1),
    channel: typeof search["channel"] === "string" ? search["channel"] : undefined,
    publicationType:
      typeof search["publicationType"] === "string" ? search["publicationType"] : undefined,
  }),
  component: PublishingTemplatesRoute,
});

function PublishingTemplatesRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data: workspace } = useWorkspaceSnapshot({ live: false });
  const channels = workspace?.channelDefinitions ?? [];
  const activeChannel = channels.find((item) => item.id === search.channel) ?? channels[0];
  const profiles = (workspace?.publicationTypeProfiles ?? []).filter(
    (item) => item.channel === activeChannel?.id && item.layout,
  );
  const activeProfile =
    profiles.find((item) => item.type === search.publicationType) ??
    profiles.find((item) => item.type === activeChannel?.defaultPublicationType) ??
    profiles[0];

  useEffect(() => {
    if (!activeChannel || !activeProfile) return;
    if (search.channel === activeChannel.id && search.publicationType === activeProfile.type) {
      return;
    }
    void navigate({
      search: {
        channel: activeChannel.id,
        publicationType: activeProfile.type,
        page: search.page,
      },
      replace: true,
    });
  }, [activeChannel, activeProfile, navigate, search.channel, search.page, search.publicationType]);

  if (!activeChannel || !activeProfile) {
    return (
      <PageGrid>
        <p className="py-8 text-sm text-[var(--muted-strong)]">
          当前渠道没有登记支持模板的发布类型。
        </p>
      </PageGrid>
    );
  }

  return (
    <ChannelTemplatesPage
      channel={activeChannel.id}
      publicationType={activeProfile.type}
      page={search.page}
      onPageChange={(page) => navigate({ search: (previous) => ({ ...previous, page }) })}
      onPublicationTypeChange={(publicationType) =>
        navigate({
          search: { channel: activeChannel.id, publicationType, page: 1 },
        })
      }
    />
  );
}
