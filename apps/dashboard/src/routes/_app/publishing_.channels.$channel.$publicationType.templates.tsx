import { createFileRoute, Navigate } from "@tanstack/react-router";

export const Route = createFileRoute(
  "/_app/publishing_/channels/$channel/$publicationType/templates",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    page: Math.max(1, Number(search["page"] ?? 1) || 1),
  }),
  component: ChannelTemplatesRoute,
});

function ChannelTemplatesRoute() {
  const { channel, publicationType } = Route.useParams();
  const { page } = Route.useSearch();
  return (
    <Navigate to="/publishing/templates" search={{ channel, publicationType, page }} replace />
  );
}
