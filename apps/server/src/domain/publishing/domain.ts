import type {
  ContentPackage,
  PublicationLayoutSelection,
  PublicationMetadataValue,
  WritingStyleSelection,
} from "@trendpublish/contracts";
import { fingerprint } from "#runtime";

export type {
  AdaptedPublicationContent,
  PreparedPublication,
  PreparedPublicationBody,
  PreparedPublicationInput,
  PublicationBatchResult,
  PublicationMetadataValue,
  PublishReceipt,
  DestinationPublicationResult,
} from "@trendpublish/contracts/publishing";

export interface ChannelAccount {
  id: string;
  channel: string;
  name: string;
  connectionId: string;
  revision: number;
  config?: Record<string, PublicationMetadataValue>;
  publisher?: {
    toolConnectionIds: string[];
    layouts?: Record<string, PublicationLayoutSelection>;
    writingStyles?: Record<string, WritingStyleSelection>;
  };
}

export interface PublicationDestination {
  id: string;
  channel: string;
  accountId: string;
  publicationType: string;
  layout?: PublicationLayoutSelection;
  writingStyle?: WritingStyleSelection;
  options?: Record<string, PublicationMetadataValue>;
}

export interface PublicationRequest {
  contentPackage: ContentPackage;
  destinations: PublicationDestination[];
  accounts: ChannelAccount[];
}

/**
 * The single deterministic destination identifier shared by run-session creation and publishing
 * execution. Layout and writing-style choices are part of the identity so every pre-created
 * session matches the `destination:<id>` task IDs produced at execution time.
 */
export async function publicationDestinationId(input: {
  accountId: string;
  channel: string;
  publicationType: string;
  layout?: PublicationLayoutSelection;
  writingStyle?: WritingStyleSelection;
  options?: Record<string, PublicationMetadataValue>;
}): Promise<string> {
  const checksum = await fingerprint({
    accountId: input.accountId,
    channel: input.channel,
    publicationType: input.publicationType,
    ...(input.layout ? { layout: input.layout } : {}),
    ...(input.writingStyle ? { writingStyle: input.writingStyle } : {}),
    options: input.options ?? {},
  });
  return `destination_${checksum.slice(0, 24)}`;
}
