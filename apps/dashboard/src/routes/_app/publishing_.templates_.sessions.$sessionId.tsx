import { createFileRoute } from "@tanstack/react-router";
import { ChannelTemplateAuthoringPage } from "./publishing/-channel-templates.tsx";

export const Route = createFileRoute("/_app/publishing_/templates_/sessions/$sessionId")({
  validateSearch: (search: Record<string, unknown>) => ({
    channel: typeof search["channel"] === "string" ? search["channel"] : "",
    publicationType:
      typeof search["publicationType"] === "string" ? search["publicationType"] : "article",
    page: Math.max(1, Number(search["page"] ?? 1) || 1),
  }),
  component: ChannelTemplateAuthoringRoute,
});

function ChannelTemplateAuthoringRoute() {
  const { sessionId } = Route.useParams();
  const { channel, publicationType, page } = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <ChannelTemplateAuthoringPage
      sessionId={sessionId}
      channel={channel}
      publicationType={publicationType}
      onBack={() =>
        void navigate({
          to: "/publishing/templates",
          search: { channel, publicationType, page },
        })
      }
    />
  );
}
