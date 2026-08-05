import { createFileRoute } from "@tanstack/react-router";
import { PublishingPage } from "./-publishing.tsx";

export const Route = createFileRoute("/_app/publishing")({
  validateSearch: (search: Record<string, unknown>) => ({
    page: Math.max(1, Number(search["page"] ?? 1) || 1),
    channel: typeof search["channel"] === "string" ? search["channel"] : undefined,
  }),
  component: PublishingRoute,
});

function PublishingRoute() {
  const { page, channel } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PublishingPage
      page={page}
      channel={channel}
      onPageChange={(nextPage) =>
        navigate({ search: (previous) => ({ ...previous, page: nextPage }) })
      }
      onChannelChange={(nextChannel) =>
        navigate({ search: { channel: nextChannel, page: 1 }, replace: !channel })
      }
    />
  );
}
