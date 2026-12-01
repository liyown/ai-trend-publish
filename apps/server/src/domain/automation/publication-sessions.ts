import { WorkspaceKind, type PublicationDestinationSelection } from "@trendpublish/contracts";
import { fingerprint, type RunManager } from "#runtime";
import type { WorkspaceRepository } from "#workspace";

/** Ensures one publication session per destination selection, keyed by a stable destination fingerprint. */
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
      const checksum = await fingerprint({
        accountId: selection.accountId,
        channel,
        publicationType: selection.publicationType,
        options: selection.options ?? {},
      });
      return await runs.ensurePublicationSession(runId, {
        destinationId: `destination_${checksum.slice(0, 24)}`,
        accountId: selection.accountId,
        accountName: account?.name ?? "发布账号",
        channel,
        publicationType: selection.publicationType,
        options: selection.options,
      });
    }),
  );
}
