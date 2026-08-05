import { createFileRoute } from "@tanstack/react-router";
import { LibraryPage } from "./-library.tsx";

export const Route = createFileRoute("/_app/library")({
  validateSearch: (search: Record<string, unknown>) => ({
    page: Math.max(1, Number(search["page"] ?? 1) || 1),
  }),
  component: LibraryRoute,
});

function LibraryRoute() {
  const { page } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <LibraryPage
      page={page}
      onPageChange={(nextPage) =>
        navigate({ search: (previous) => ({ ...previous, page: nextPage }) })
      }
    />
  );
}
