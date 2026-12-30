import { WorkspaceKind, type PublicationDestinationSelection } from "@trendpublish/contracts";
import { publicationDestinationId } from "#publishing";
import type { RunManager } from "#runtime";
import type { WorkspaceRepository } from "#workspace";

/** Ensures one publication session per destination selection, keyed by the shared destination identity. */
export async function createPublicationSessions(
  runs: Pick<RunManager, "ensurePublicationSession">,
  workspace: Pick<WorkspaceRepository, "get">,
  runId: string,
  destinations: PublicationDestinationSelection[],
) {
  return await Promise.all(
    destinations.map(async (selection) => {
      const account = await workspace.get(WorkspaceKind.ChannelAccount, selection.accountId);
      const channel = account?.channel ?? "unknown";
      const destinationId = await publicationDestinationId({
        accountId: selection.accountId,
        channel,
        publicationType: selection.publicationType,
        layout: selection.layout,
        writingStyle: selection.writingStyle,
        options: selection.options ?? {},
      });
      return await runs.ensurePublicationSession(runId, {
        destinationId,
        accountId: selection.accountId,
        accountName: account?.name ?? "发布账号",
        channel,
        publicationType: selection.publicationType,
        options: selection.options,
      });
    }),
  );
}
