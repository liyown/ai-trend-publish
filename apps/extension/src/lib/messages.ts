import type { ExtensionAccountSlot, ExtensionPlatformId } from "@trendpublish/contracts";
import type { ExtensionRuntimeState, ExtensionSettings, SyncHistoryEntry } from "./storage.ts";

export type BackgroundCommand =
  | { type: "GET_SNAPSHOT" }
  | { type: "TEST_CONNECTION"; serverUrl: string; pairingToken: string }
  | { type: "EXCHANGE_PAIRING_TICKET"; serverUrl: string; ticket: string }
  | { type: "SAVE_SETTINGS"; patch: Partial<ExtensionSettings> }
  | { type: "SYNC_NOW" }
  | { type: "CHECK_PLATFORMS"; platform?: ExtensionPlatformId }
  | { type: "SCAN_AND_IMPORT_LOGGED_IN"; platforms?: ExtensionPlatformId[]; autoBind?: boolean }
  | { type: "RUN_DELIVERY"; deliveryId: string }
  | { type: "RUN_ALL_PENDING" }
  | { type: "CLEAR_HISTORY" }
  | { type: "CAPTURE_CURRENT_ACCOUNT"; platform: ExtensionPlatformId; label?: string }
  | { type: "START_ADD_ACCOUNT"; platform: ExtensionPlatformId; label?: string }
  | { type: "START_RELOGIN_ACCOUNT"; platform: ExtensionPlatformId; slotId: string }
  | { type: "CANCEL_LOGIN" }
  | { type: "VERIFY_ACCOUNT_SLOT"; platform: ExtensionPlatformId; slotId: string }
  | { type: "DELETE_ACCOUNT_SLOT"; slotId: string }
  | {
      type: "CLIP_CURRENT_PAGE";
      target?: "source" | "knowledge-base";
      sourceId?: string;
      knowledgeBaseId?: string;
    };

export type BackgroundResponse =
  | {
      ok: true;
      settings?: ExtensionSettings;
      runtime?: ExtensionRuntimeState;
      history?: SyncHistoryEntry[];
      account?: ExtensionAccountSlot;
      importedCount?: number;
      boundCount?: number;
      extensionVersion?: string;
      message?: string;
    }
  | { ok: false; error: string };

export async function sendBackgroundCommand(
  command: BackgroundCommand,
): Promise<BackgroundResponse> {
  try {
    return (await chrome.runtime.sendMessage(command)) as BackgroundResponse;
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
