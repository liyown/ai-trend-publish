import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  daemonRestart,
  daemonStart,
  isServerReachable,
  type Pm2Client,
  type Pm2ProcessDescription,
  resolveDaemonEntry,
} from "./daemon.ts";
import { CLI_PROCESS_NAME } from "./state.ts";

const tempDirs: string[] = [];
let previousHome: string | undefined;

beforeEach(() => {
  const dir = mkdtempSync(path.join(tmpdir(), "tp-daemon-home-"));
  tempDirs.push(dir);
  previousHome = process.env.TRENDPUBLISH_HOME;
  process.env.TRENDPUBLISH_HOME = dir;
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.TRENDPUBLISH_HOME;
  else process.env.TRENDPUBLISH_HOME = previousHome;
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createMockPm2(overrides: Partial<Pm2Client> = {}): {
  client: Pm2Client;
  calls: string[];
} {
  const calls: string[] = [];
  const client: Pm2Client = {
    connect: async () => {
      calls.push("connect");
    },
    disconnect: () => {
      calls.push("disconnect");
    },
    describe: async () => {
      calls.push("describe");
      return [];
    },
    list: async () => {
      calls.push("list");
      return [];
    },
    start: async () => {
      calls.push("start");
    },
    restart: async () => {
      calls.push("restart");
    },
    delete: async () => {
      calls.push("delete");
    },
    stop: async () => {
      calls.push("stop");
    },
    killDaemon: async () => {
      calls.push("killDaemon");
    },
    update: async () => {
      calls.push("update");
    },
    save: async () => {
      calls.push("save");
    },
    startup: async () => {
      calls.push("startup");
    },
    unstartup: async () => {
      calls.push("unstartup");
    },
    ...overrides,
  };
  return { client, calls };
}

describe("resolveDaemonEntry", () => {
  test("uses dist/cli.js with node when running from the published bundle", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "tp-daemon-bundle-"));
    tempDirs.push(dir);
    writeFileSync(path.join(dir, "cli.js"), "#!/usr/bin/env node\n");

    const entry = resolveDaemonEntry(dir);
    expect(entry.script).toBe(path.join(dir, "cli.js"));
    expect(entry.interpreter).toBe(process.execPath);
  });

  test("falls back to main.ts with tsx when running from source", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "tp-daemon-src-"));
    tempDirs.push(dir);

    const entry = resolveDaemonEntry(dir);
    expect(entry.script).toBe(path.join(dir, "main.ts"));
    expect(entry.interpreter).toContain("tsx");
  });
});

describe("daemonStart and daemonRestart", () => {
  const entry = { script: "/Users/me/.bun/global/dist/cli.js", interpreter: "/usr/bin/node" };

  test("daemonRestart replaces stale process when install path changed", async () => {
    let describedOnce = false;
    const { client, calls } = createMockPm2({
      describe: async () => {
        calls.push("describe");
        if (!describedOnce) {
          describedOnce = true;
          return [
            {
              name: CLI_PROCESS_NAME,
              pm2_env: {
                status: "errored",
                pm_exec_path: "/opt/homebrew/lib/node_modules/@becomeopc/trendpublish/dist/cli.js",
                exec_interpreter: "/usr/bin/node",
              },
            },
          ];
        }
        return [{ name: CLI_PROCESS_NAME, pm2_env: { status: "online" } }];
      },
    });

    await daemonRestart({
      pm2: client,
      entry,
      isReachable: async () => true,
      delay: async () => {},
    });

    expect(calls).toEqual(["connect", "describe", "delete", "start", "describe", "disconnect"]);
  });

  test("daemonStart restarts in place when script and interpreter already match", async () => {
    const { client, calls } = createMockPm2({
      describe: async () => {
        calls.push("describe");
        return [
          {
            name: CLI_PROCESS_NAME,
            pm2_env: {
              status: "online",
              pm_exec_path: entry.script,
              exec_interpreter: entry.interpreter,
            },
          },
        ];
      },
    });

    await daemonStart({
      pm2: client,
      entry,
      isReachable: async () => true,
      delay: async () => {},
    });

    expect(calls).toEqual(["connect", "describe", "restart", "describe", "disconnect"]);
  });

  test("recovers from stale PM2 God Daemon via killDaemon when no other apps run", async () => {
    let killed = false;
    const { client, calls } = createMockPm2({
      describe: async (): Promise<Pm2ProcessDescription[]> => {
        calls.push("describe");
        if (!killed) {
          return [{ name: CLI_PROCESS_NAME, pm2_env: { status: "errored" } }];
        }
        return [{ name: CLI_PROCESS_NAME, pm2_env: { status: "online" } }];
      },
      list: async () => {
        calls.push("list");
        return [{ name: CLI_PROCESS_NAME }];
      },
      killDaemon: async () => {
        calls.push("killDaemon");
        killed = true;
      },
    });

    await daemonStart({
      pm2: client,
      entry,
      isReachable: async () => killed,
      delay: async () => {},
    });

    expect(calls).toContain("killDaemon");
    expect(calls).not.toContain("update");
    expect(calls.filter((c) => c === "connect")).toHaveLength(2);
    expect(calls.filter((c) => c === "start")).toHaveLength(2);
  });

  test("recovers via pm2.update without killing unrelated PM2 apps", async () => {
    let updated = false;
    const { client, calls } = createMockPm2({
      describe: async (): Promise<Pm2ProcessDescription[]> => {
        calls.push("describe");
        if (!updated) {
          return [{ name: CLI_PROCESS_NAME, pm2_env: { status: "errored" } }];
        }
        return [{ name: CLI_PROCESS_NAME, pm2_env: { status: "online" } }];
      },
      list: async () => {
        calls.push("list");
        return [{ name: CLI_PROCESS_NAME }, { name: "other-service" }];
      },
      update: async () => {
        calls.push("update");
        updated = true;
      },
    });

    await daemonStart({
      pm2: client,
      entry,
      isReachable: async () => updated,
      delay: async () => {},
    });

    expect(calls).toContain("update");
    expect(calls).not.toContain("killDaemon");
  });

  test("throws when daemon stays errored even after recovery", async () => {
    const { client } = createMockPm2({
      describe: async () => [{ name: CLI_PROCESS_NAME, pm2_env: { status: "errored" } }],
      list: async () => [{ name: CLI_PROCESS_NAME }],
    });

    await expect(
      daemonStart({
        pm2: client,
        entry,
        isReachable: async () => false,
        delay: async () => {},
      }),
    ).rejects.toThrow(/trendpublish daemon logs/);
  });
});

describe("isServerReachable", () => {
  test("returns true on 200 OK and false on errors or 401", async () => {
    const okFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 200 }));
    expect(await isServerReachable({ apiKey: "k", port: 53683 }, okFetch)).toBe(true);
    expect(okFetch).toHaveBeenCalledWith(
      "http://127.0.0.1:53683/api/health",
      expect.objectContaining({ headers: { authorization: "Bearer k" } }),
    );

    const unauthorizedFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("{}", { status: 401 }));
    expect(await isServerReachable({ apiKey: "k", port: 53683 }, unauthorizedFetch)).toBe(false);

    const failingFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error("ECONNREFUSED"));
    expect(await isServerReachable({ apiKey: "k", port: 53683 }, failingFetch)).toBe(false);
  });
});
