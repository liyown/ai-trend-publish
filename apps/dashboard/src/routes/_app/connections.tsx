import { createFileRoute } from "@tanstack/react-router";
import {
  ConnectionsPage,
  parseConnectionCategoryTab,
  type ConnectionCategoryTab,
} from "./-connections.tsx";

export const Route = createFileRoute("/_app/connections")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { page: number; category?: ConnectionCategoryTab } => {
    const parsed = parseConnectionCategoryTab(search["category"]);
    return {
      page: Math.max(1, Number(search["page"] ?? 1) || 1),
      ...(parsed !== "all" ? { category: parsed } : {}),
    };
  },
  component: ConnectionsRoute,
});

function ConnectionsRoute() {
  const { page, category } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ConnectionsPage
      page={page}
      category={category ?? "all"}
      onPageChange={(nextPage) =>
        navigate({ search: (previous) => ({ ...previous, page: nextPage }) })
      }
      onCategoryChange={(nextCategory) =>
        navigate({
          search: nextCategory === "all" ? { page: 1 } : { category: nextCategory, page: 1 },
        })
      }
    />
  );
}
