import { describe, expect, test } from "vitest";
import {
  EGO_BROWSER_OFFICIAL_URL,
  EXTENSION_CHROME_STORE_URL,
  EXTENSION_DIRECT_ZIP_URL,
  formatQuickPairCode,
} from "./extension-bridge.ts";
import { buildPresetConnectionPayload, MODEL_PROVIDER_PRESETS } from "./model-presets.ts";
import {
  buildStarterContentPlanPayload,
  ONBOARDING_STARTER_PACKS,
} from "../app/onboarding/starter-packs.ts";

describe("onboarding model presets, starter packs, and extension bridge helpers", () => {
  test("builds valid OpenAI-compatible and Gemini payloads from provider presets", () => {
    const deepseek = MODEL_PROVIDER_PRESETS.find((item) => item.id === "deepseek");
    const gemini = MODEL_PROVIDER_PRESETS.find((item) => item.id === "gemini");
    expect(deepseek).toBeDefined();
    expect(gemini).toBeDefined();

    const dsPayload = buildPresetConnectionPayload(deepseek!, { apiKey: "  sk-ds-123  " });
    expect(dsPayload).toEqual({
      connectorId: "openai-compatible",
      name: "DeepSeek V3",
      enabled: true,
      settings: {
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
      },
      credentials: {
        apiKey: "sk-ds-123",
      },
    });

    const gmPayload = buildPresetConnectionPayload(gemini!, {
      apiKey: "AIza-123",
      model: "gemini-2.5-pro",
    });
    expect(gmPayload).toEqual({
      connectorId: "gemini",
      name: "Google Gemini 2.5 Flash",
      enabled: true,
      settings: {
        apiHost: "https://generativelanguage.googleapis.com",
        model: "gemini-2.5-pro",
      },
      credentials: {
        apiKey: "AIza-123",
      },
    });
  });

  test("starter packs build complete zero-destination content plans and pair code formatter trims slashes", () => {
    expect(ONBOARDING_STARTER_PACKS).toHaveLength(4);
    const plan = buildStarterContentPlanPayload(ONBOARDING_STARTER_PACKS[0]!, {
      identityId: "id-1",
      sourceIds: ["src-1", "src-2"],
      modelConnectionId: "conn-llm-1",
    });
    expect(plan.identityId).toBe("id-1");
    expect(plan.sourceIds).toEqual(["src-1", "src-2"]);
    expect(plan.connections).toEqual({ chat: "conn-llm-1" });
    expect(plan.agent?.modelConnectionId).toBe("conn-llm-1");
    expect(plan.publishing?.destinations).toEqual([]);

    expect(formatQuickPairCode("http://127.0.0.1:53683/", "tp_pair_abc")).toBe(
      "http://127.0.0.1:53683|tp_pair_abc",
    );
    expect(EGO_BROWSER_OFFICIAL_URL).toBe("https://lite.ego.app/");
    expect(EXTENSION_CHROME_STORE_URL).toBe(
      "https://chromewebstore.google.com/detail/trendpublish-companion/bchjgiadhmnjjhdnifelpbofoenhnkjo",
    );
    expect(EXTENSION_DIRECT_ZIP_URL).toBe(
      "https://becomeopc.com/trendpublish/downloads/extension.zip",
    );
  });
});
