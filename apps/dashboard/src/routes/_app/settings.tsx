import { createFileRoute } from "@tanstack/react-router";
import { useWorkspaceSnapshot } from "#platform/api/use-workspace-snapshot.ts";
import { Badge } from "#components/ui/badge.tsx";
import { EntityList, EntityRow } from "#components/product/entity-list.tsx";
import { PageGrid } from "#components/product/page-grid.tsx";
import { HealthCheckPanel } from "#components/product/health-check-panel.tsx";

export const Route = createFileRoute("/_app/settings")({ component: SettingsPage });

function SettingsPage() {
  const { data: workspace } = useWorkspaceSnapshot({ live: false });
  return (
    <PageGrid>
      <HealthCheckPanel />
      <EntityList
        title="内置内容策略与渠道"
        description="只读展示当前可用的内容策略、渠道和发布类型；内部提示词与 Schema 不对外暴露。"
      >
        {workspace?.contentStrategies.map((item) => (
          <EntityRow
            key={item.id}
            title={item.name}
            description={`${item.description} · 标题建议 ${item.titleRange.minLength}-${item.titleRange.maxLength} 字`}
            status="ready"
            meta={<Badge>strategy</Badge>}
          />
        ))}
        {workspace?.channelDefinitions.map((item) => (
          <EntityRow
            key={item.id}
            title={item.name}
            description={`${item.description} · ${workspace.publicationTypeProfiles
              .filter((profile) => profile.channel === item.id)
              .map((profile) => profile.name)
              .join(" / ")}`}
            status={item.tier === "experimental" ? "warning" : "ready"}
            meta={
              <span className="flex flex-wrap gap-1">
                <Badge tone={item.tier === "experimental" ? "warning" : "success"}>
                  {item.tier === "experimental" ? "实验性" : "稳定"}
                </Badge>
                <Badge>channel</Badge>
              </span>
            }
          />
        ))}
      </EntityList>
    </PageGrid>
  );
}
