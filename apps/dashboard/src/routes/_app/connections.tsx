import { createFileRoute } from "@tanstack/react-router";
import { ConnectionsPage } from "./-connections.tsx";

export const Route = createFileRoute("/_app/connections")({
  validateSearch: (search: Record<string, unknown>) => ({
    page: Math.max(1, Number(search["page"] ?? 1) || 1),
  }),
  component: ConnectionsRoute,
});

function ConnectionsRoute() {
  const { page } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ConnectionsPage
      page={page}
      onPageChange={(nextPage) =>
        navigate({ search: (previous) => ({ ...previous, page: nextPage }) })
      }
    />
  );
}
