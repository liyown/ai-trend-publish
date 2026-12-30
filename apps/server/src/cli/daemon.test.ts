import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:net";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  buildDaemonEnv,
  daemonDelete,
  daemonRestart,
  daemonStart,
  daemonStatus,
  daemonStop,
  detectPortInUse,
  isServerReachable,
  normalizeLogLines,
  daemonLogs,
  type Pm2Client,
  type Pm2ProcessDescription,
  resolveDaemonEntry,
} from "./daemon.ts";
import { CLI_PROCESS_NAME } from "./state.ts";

const tempDirs: string[] = [];
let previousHome: string | undefined;
let previousPm2Home: string | undefined;

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

beforeEach(() => {
  previousHome = process.env.TRENDPUBLISH_HOME;
  previousPm2Home = process.env.PM2_HOME;
  process.env.TRENDPUBLISH_HOME = tempDir("tp-daemon-home-");
});

afterEach(() => {
  if (previousPm2Home === undefined) delete process.env.PM2_HOME;
  else process.env.PM2_HOME = previousPm2Home;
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
    ...overrides,
  };
  return { client, calls };
}

const entry = { script: "/Users/me/.bun/global/dist/cli.js", interpreter: "/usr/bin/node" };
function onlineProcess(): Pm2ProcessDescription {
  return {
    name: CLI_PROCESS_NAME,
    pm2_env: {
      status: "online",
      pm_exec_path: entry.script,
      exec_interpreter: entry.interpreter,
      ...buildDaemonEnv(),
    },
  };
}

describe("resolveDaemonEntry", () => {
  test("uses dist/cli.js with node when running from the published bundle", () => {
    const dir = tempDir("tp-daemon-bundle-");
    writeFileSync(path.join(dir, "cli.js"), "// bundle\n");
    const entry = resolveDaemonEntry(dir);
    expect(entry.script).toBe(path.join(dir, "cli.js"));
    expect(entry.interpreter).toBe(process.execPath);
  });

  test("falls back to the TypeScript entry with tsx in the monorepo", () => {
    const dir = tempDir("tp-daemon-src-");
    const entry = resolveDaemonEntry(dir);
    expect(entry.script).toBe(path.join(dir, "main.ts"));
    expect(entry.interpreter).toContain("tsx");
  });
});

describe("daemonStart and daemonRestart", () => {
  test("daemonRestart replaces stale process when install path changed", async () => {
    let replaced = false;
    const { client, calls } = createMockPm2({
      describe: async () => {
        calls.push("describe");
        if (replaced) return [onlineProcess()];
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
      },
      start: async () => {
        calls.push("start");
        replaced = true;
      },
    });

    await daemonRestart({
      pm2: client,
      entry,
      isReachable: async () => true,
      isPortInUse: async () => false,
      delay: async () => {},
    });

    expect(calls).toEqual(["connect", "describe", "delete", "start", "describe", "disconnect"]);
  });

  test("daemonStart restarts in place when script and interpreter match but health fails", async () => {
    let reachable = false;
    const { client, calls } = createMockPm2({
      describe: async () => {
        calls.push("describe");
        return [onlineProcess()];
      },
    });

    await daemonStart({
      pm2: client,
      entry,
      isReachable: async () => reachable,
      isPortInUse: async () => false,
      delay: async () => {
        reachable = true;
      },
    });

    // First poll: online but unhealthy; the delay flips reachability for the second poll.
    expect(calls).toEqual(["connect", "describe", "restart", "describe", "describe", "disconnect"]);
  });

  test("daemonStart pins the working directory to the state directory", async () => {
    let started: Record<string, unknown> | undefined;
    const { client } = createMockPm2({
      start: async (options) => {
        started = options;
      },
      describe: async () => {
        return started ? [onlineProcess()] : [];
      },
    });

    await daemonStart({
      pm2: client,
      entry,
      isReachable: async () => Boolean(started),
      isPortInUse: async () => false,
      delay: async () => {},
    });

    expect(started).toMatchObject({
      name: CLI_PROCESS_NAME,
      script: entry.script,
      args: ["start"],
      interpreter: entry.interpreter,
      cwd: process.env.TRENDPUBLISH_HOME,
      autorestart: true,
      max_restarts: 10,
      kill_timeout: 10_000,
    });
  });

  test("daemonStart replaces a process that was started from another state directory", async () => {
    let replaced = false;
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
              TRENDPUBLISH_HOME: "/somewhere/else/.trendpublish",
            },
          },
        ];
      },
      start: async () => {
        calls.push("start");
        replaced = true;
      },
    });

    // The healthy process belongs to another home, so this invocation's key cannot reach it.
    const result = await daemonStart({
      pm2: client,
      entry,
      isReachable: async () => replaced,
      isPortInUse: async () => false,
      delay: async () => {},
    });

    expect(result).toBe("started");
    expect(calls).toEqual(["connect", "describe", "delete", "start", "describe", "disconnect"]);
  });

  test("daemonStart is a no-op when the registered process is already healthy", async () => {
    const { client, calls } = createMockPm2({
      describe: async () => {
        calls.push("describe");
        return [onlineProcess()];
      },
    });

    const result = await daemonStart({
      pm2: client,
      entry,
      isReachable: async () => true,
      isPortInUse: async () => false,
      delay: async () => {},
    });

    expect(result).toBe("already-running");
    expect(calls).toEqual(["connect", "describe", "disconnect"]);
  });

  test("buildDaemonEnv forwards proxy, OTEL, S3 and receipt secret settings", () => {
    const keys = [
      "HTTPS_PROXY",
      "https_proxy",
      "NO_PROXY",
      "TRENDPUBLISH_HOST",
      "TRENDPUBLISH_PREVIEW_RECEIPT_SECRET",
      "TRENDPUBLISH_ENV",
      "OTEL_ENABLED",
      "OTEL_HTTP_ENDPOINT",
      "S3_ENDPOINT",
      "S3_BUCKET",
      "AXIOM_TOKEN",
    ];
    const previous = new Map(keys.map((key) => [key, process.env[key]]));
    try {
      process.env.HTTPS_PROXY = "http://proxy.example.com:8080";
      process.env.https_proxy = "http://proxy.example.com:8080";
      process.env.NO_PROXY = "localhost,127.0.0.1";
      process.env.TRENDPUBLISH_HOST = "0.0.0.0";
      process.env.TRENDPUBLISH_PREVIEW_RECEIPT_SECRET = "receipt-secret";
      process.env.TRENDPUBLISH_ENV = "production";
      process.env.OTEL_ENABLED = "true";
      process.env.OTEL_HTTP_ENDPOINT = "https://otel.example.com/v1/traces";
      process.env.S3_ENDPOINT = "https://s3.example.com";
      process.env.S3_BUCKET = "trendpublish";
      process.env.AXIOM_TOKEN = "axiom-secret";

      const env = buildDaemonEnv();
      expect(env).toMatchObject({
        HTTPS_PROXY: "http://proxy.example.com:8080",
        https_proxy: "http://proxy.example.com:8080",
        NO_PROXY: "localhost,127.0.0.1",
        TRENDPUBLISH_HOST: "0.0.0.0",
        TRENDPUBLISH_PREVIEW_RECEIPT_SECRET: "receipt-secret",
        TRENDPUBLISH_ENV: "production",
        OTEL_ENABLED: "true",
        OTEL_HTTP_ENDPOINT: "https://otel.example.com/v1/traces",
        S3_ENDPOINT: "https://s3.example.com",
        S3_BUCKET: "trendpublish",
        AXIOM_TOKEN: "axiom-secret",
      });
    } finally {
      for (const key of keys) {
        const value = previous.get(key);
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  test("daemonRestart replaces a process when forwarded environment changes", async () => {
    const previousProxy = process.env.HTTPS_PROXY;
    process.env.HTTPS_PROXY = "http://new-proxy.example.com:8080";
    try {
      let replaced = false;
      let started: Record<string, unknown> | undefined;
      const oldEnv = { ...buildDaemonEnv(), HTTPS_PROXY: "http://old-proxy.example.com:8080" };
      const { client, calls } = createMockPm2({
        describe: async () => {
          calls.push("describe");
          if (replaced) return [onlineProcess()];
          return [
            {
              name: CLI_PROCESS_NAME,
              pm2_env: {
                status: "online",
                pm_exec_path: entry.script,
                exec_interpreter: entry.interpreter,
                ...oldEnv,
              },
            },
          ];
        },
        start: async (options) => {
          calls.push("start");
          started = options;
          replaced = true;
        },
      });

      await daemonRestart({
        pm2: client,
        entry,
        isReachable: async () => true,
        isPortInUse: async () => false,
        delay: async () => {},
      });

      expect(calls).toContain("delete");
      expect(calls).toContain("start");
      expect(calls).not.toContain("restart");
      expect((started?.env as Record<string, string>).HTTPS_PROXY).toBe(
        "http://new-proxy.example.com:8080",
      );
    } finally {
      if (previousProxy === undefined) delete process.env.HTTPS_PROXY;
      else process.env.HTTPS_PROXY = previousProxy;
    }
  });

  test("daemonRestart still restarts a healthy process", async () => {
    const { client, calls } = createMockPm2({
      describe: async () => {
        calls.push("describe");
        return [onlineProcess()];
      },
    });

    const result = await daemonRestart({
      pm2: client,
      entry,
      isReachable: async () => true,
      isPortInUse: async () => false,
      delay: async () => {},
    });

    expect(result).toBe("started");
    expect(calls).toEqual(["connect", "describe", "restart", "describe", "disconnect"]);
  });

  test("recovers from stale PM2 God Daemon via killDaemon when no other apps run", async () => {
    let killed = false;
    const { client, calls } = createMockPm2({
      describe: async (): Promise<Pm2ProcessDescription[]> => {
        calls.push("describe");
        return [{ name: CLI_PROCESS_NAME, pm2_env: { status: killed ? "online" : "errored" } }];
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
      isPortInUse: async () => false,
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
        return [{ name: CLI_PROCESS_NAME, pm2_env: { status: updated ? "online" : "errored" } }];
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
      isPortInUse: async () => false,
      delay: async () => {},
    });

    expect(calls).toContain("update");
    expect(calls).not.toContain("killDaemon");
  });

  test("never kills the daemon when the process list cannot be read", async () => {
    let refreshed = false;
    const { client, calls } = createMockPm2({
      describe: async (): Promise<Pm2ProcessDescription[]> => {
        calls.push("describe");
        return [{ name: CLI_PROCESS_NAME, pm2_env: { status: refreshed ? "online" : "errored" } }];
      },
      list: async () => {
        calls.push("list");
        throw new Error("daemon socket closed");
      },
      update: async () => {
        calls.push("update");
        refreshed = true;
      },
    });

    await daemonStart({
      pm2: client,
      entry,
      isReachable: async () => refreshed,
      isPortInUse: async () => false,
      delay: async () => {},
    });

    expect(calls).not.toContain("killDaemon");
    expect(calls).toContain("update");
  });

  test("retries the connection after killing the daemon", async () => {
    let killed = false;
    let connectCount = 0;
    const delays: number[] = [];
    const { client } = createMockPm2({
      connect: async () => {
        connectCount += 1;
        if (connectCount === 2) throw new Error("connect ENOENT");
      },
      describe: async (): Promise<Pm2ProcessDescription[]> => [
        { name: CLI_PROCESS_NAME, pm2_env: { status: killed ? "online" : "errored" } },
      ],
      list: async () => [{ name: CLI_PROCESS_NAME }],
      killDaemon: async () => {
        killed = true;
      },
    });

    await daemonStart({
      pm2: client,
      entry,
      isReachable: async () => killed,
      isPortInUse: async () => false,
      delay: async (ms) => {
        delays.push(ms);
      },
    });

    expect(connectCount).toBe(3);
    expect(delays).toContain(300);
  });

  test("throws when daemon stays errored even after recovery", async () => {
    const { client } = createMockPm2({
      describe: async () => [{ name: CLI_PROCESS_NAME, pm2_env: { status: "errored" } }],
      list: async () => [{ name: CLI_PROCESS_NAME }],
      killDaemon: async () => undefined,
    });

    await expect(
      daemonStart({
        pm2: client,
        entry,
        isReachable: async () => false,
        isPortInUse: async () => false,
        delay: async () => {},
      }),
    ).rejects.toThrow(/trendpublish daemon logs/);
  });

  test("fails fast without touching pm2 when another process holds the port", async () => {
    const { client, calls } = createMockPm2();

    await expect(
      daemonStart({
        pm2: client,
        entry,
        isReachable: async () => false,
        isPortInUse: async () => true,
        delay: async () => {},
      }),
    ).rejects.toThrow(/已被其他进程占用/);

    expect(calls).toEqual(["connect", "describe", "disconnect"]);
  });

  test("refuses to start when a healthy server already answers on the port", async () => {
    // e.g. `trendpublish start` in a foreground terminal: pm2's child would die on EADDRINUSE
    // while the foreground server keeps answering the health check.
    const { client, calls } = createMockPm2();

    await expect(
      daemonStart({
        pm2: client,
        entry,
        isReachable: async () => true,
        isPortInUse: async () => true,
        delay: async () => {},
      }),
    ).rejects.toThrow(/已有健康的 TrendPublish 服务在运行/);

    expect(calls).toEqual(["connect", "describe", "disconnect"]);
  });

  test("reports the port conflict instead of restarting a stopped registration", async () => {
    const { client, calls } = createMockPm2({
      describe: async () => {
        calls.push("describe");
        return [{ name: CLI_PROCESS_NAME, pm2_env: { status: "stopped" } }];
      },
    });

    await expect(
      daemonStart({
        pm2: client,
        entry,
        isReachable: async () => false,
        isPortInUse: async () => true,
        delay: async () => {},
      }),
    ).rejects.toThrow(/已被其他进程占用/);

    expect(calls).toEqual(["connect", "describe", "disconnect"]);
  });

  test("does not escalate a transient stopped status to a daemon restart", async () => {
    let polls = 0;
    const { client, calls } = createMockPm2({
      describe: async () => {
        calls.push("describe");
        polls += 1;
        return [
          polls === 1
            ? { name: CLI_PROCESS_NAME, pm2_env: { status: "stopped" } }
            : onlineProcess(),
        ];
      },
    });

    const result = await daemonStart({
      pm2: client,
      entry,
      isReachable: async () => true,
      isPortInUse: async () => false,
      delay: async () => {},
    });

    expect(result).toBe("started");
    expect(calls).not.toContain("killDaemon");
    expect(calls).not.toContain("list");
  });

  test("reports a friendly error when pm2 cannot be reached", async () => {
    const { client } = createMockPm2({
      connect: async () => {
        throw new Error("spawn pm2 ENOENT");
      },
    });

    await expect(
      daemonStart({ pm2: client, entry, isReachable: async () => false, delay: async () => {} }),
    ).rejects.toThrow(/无法连接 PM2 守护进程/);
  });

  test("reports a timeout when the process is online but health never passes", async () => {
    const { client } = createMockPm2({
      describe: async () => {
        return [onlineProcess()];
      },
    });

    await expect(
      daemonStart({
        pm2: client,
        entry,
        isReachable: async () => false,
        isPortInUse: async () => false,
        delay: async () => {},
        readyTimeoutMs: 500,
      }),
    ).rejects.toThrow(/健康检查/);
  });
});

describe("daemonStop and daemonDelete", () => {
  test("stop is a no-op when nothing is registered or already stopped", async () => {
    const { client } = createMockPm2();
    expect(await daemonStop({ pm2: client })).toBe(false);

    const stopped = createMockPm2({
      describe: async () => [{ name: CLI_PROCESS_NAME, pm2_env: { status: "stopped" } }],
    });
    expect(await daemonStop({ pm2: stopped.client })).toBe(false);
    expect(stopped.calls).not.toContain("stop");
  });

  test("delete is idempotent when nothing is registered", async () => {
    const missing = new Error("process or namespace not found");
    const { client } = createMockPm2({
      delete: async () => {
        throw missing;
      },
    });
    expect(await daemonDelete({ pm2: client })).toBe(false);
  });

  test("report success when the process exists", async () => {
    const running = createMockPm2({ describe: async () => [onlineProcess()] });
    expect(await daemonStop({ pm2: running.client })).toBe(true);
    expect(running.calls).toContain("stop");

    const { client } = createMockPm2();
    expect(await daemonDelete({ pm2: client })).toBe(true);
  });

  test("treat a pm2 not-found error as already stopped", async () => {
    const { client } = createMockPm2({
      describe: async () => [onlineProcess()],
      stop: async () => {
        throw new Error("process or namespace not found");
      },
    });
    expect(await daemonStop({ pm2: client })).toBe(false);
  });

  test("still attempts to stop when the state cannot be read", async () => {
    const { client, calls } = createMockPm2({
      describe: async () => {
        throw new Error("daemon socket closed");
      },
    });
    expect(await daemonStop({ pm2: client })).toBe(true);
    expect(calls).toContain("stop");

    const missing = createMockPm2({
      describe: async () => {
        throw new Error("daemon socket closed");
      },
      stop: async () => {
        throw new Error("process or namespace not found");
      },
    });
    expect(await daemonStop({ pm2: missing.client })).toBe(false);
  });

  test("rethrow unexpected pm2 failures", async () => {
    const { client } = createMockPm2({
      describe: async () => [onlineProcess()],
      stop: async () => {
        throw new Error("EACCES: permission denied");
      },
    });
    await expect(daemonStop({ pm2: client })).rejects.toThrow(/EACCES/);

    // "Script not found" is a different failure and must not be mistaken for "not registered".
    const scriptMissing = createMockPm2({
      describe: async () => [onlineProcess()],
      stop: async () => {
        throw new Error("Script not found: /tmp/cli.js");
      },
    });
    await expect(daemonStop({ pm2: scriptMissing.client })).rejects.toThrow(/Script not found/);
  });
});

describe("daemonStatus", () => {
  test("returns null when the process is not registered", async () => {
    const { client } = createMockPm2();
    expect(await daemonStatus({ pm2: client })).toBeNull();
  });

  test("turns the pm2 start timestamp into an uptime duration", async () => {
    const { client } = createMockPm2({
      describe: async () => [
        {
          name: CLI_PROCESS_NAME,
          pid: 4242,
          pm2_env: { status: "online", pm_uptime: Date.now() - 60_000, restart_time: 3 },
        },
      ],
    });

    const status = await daemonStatus({ pm2: client });
    expect(status).toMatchObject({
      name: CLI_PROCESS_NAME,
      status: "online",
      pid: 4242,
      restarts: 3,
    });
    expect(status!.uptime).toBeGreaterThanOrEqual(60_000);
    expect(status!.uptime).toBeLessThan(120_000);
  });

  test("omits uptime for a stopped process (pm2 keeps the old start timestamp)", async () => {
    const { client } = createMockPm2({
      describe: async () => [
        {
          name: CLI_PROCESS_NAME,
          pid: 4242,
          pm2_env: { status: "stopped", pm_uptime: Date.now() - 3_600_000 },
        },
      ],
    });
    expect(await daemonStatus({ pm2: client })).toMatchObject({
      status: "stopped",
      uptime: undefined,
    });
  });

  test("survives a describe failure", async () => {
    const { client } = createMockPm2({
      describe: async () => {
        throw new Error("daemon socket closed");
      },
    });
    expect(await daemonStatus({ pm2: client })).toBeNull();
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

describe("detectPortInUse", () => {
  test.each(["127.0.0.1", "0.0.0.0"])("detects a listener bound to %s", async (host) => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, host, resolve));
    const port = (blocker.address() as { port: number }).port;
    try {
      expect(await detectPortInUse(port)).toBe(true);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
    expect(await detectPortInUse(port)).toBe(false);
  });
});

describe("daemonLogs", () => {
  test("clamps the requested line count", () => {
    expect(normalizeLogLines(undefined)).toBe(50);
    expect(normalizeLogLines("abc")).toBe(50);
    expect(normalizeLogLines(0)).toBe(1);
    expect(normalizeLogLines(-5)).toBe(1);
    expect(normalizeLogLines(12.9)).toBe(12);
    expect(normalizeLogLines(1_000_000)).toBe(5_000);
  });

  test("reads only the tail of both logs under PM2_HOME", async () => {
    const pm2Home = tempDir("tp-pm2-home-");
    process.env.PM2_HOME = pm2Home;
    const logDir = path.join(pm2Home, "logs");
    mkdirSync(logDir, { recursive: true });
    const outLines = Array.from({ length: 500 }, (_, index) => `out-${index}`);
    writeFileSync(path.join(logDir, `${CLI_PROCESS_NAME}-out.log`), `${outLines.join("\n")}\n`);
    writeFileSync(path.join(logDir, `${CLI_PROCESS_NAME}-error.log`), "boom-1\nboom-2\n");

    const text = await daemonLogs(3);
    expect(text.split("\n")).toEqual(["out-497", "out-498", "out-499", "boom-1", "boom-2"]);
    // A trailing newline must not hide the last real line when a single line is requested.
    expect(await daemonLogs(1)).toBe("out-499\nboom-2");
  });

  test("keeps complete lines when a line is longer than the read window", async () => {
    const pm2Home = tempDir("tp-pm2-home-");
    process.env.PM2_HOME = pm2Home;
    const logDir = path.join(pm2Home, "logs");
    mkdirSync(logDir, { recursive: true });
    const long = "x".repeat(2_000);
    const lines = Array.from({ length: 20 }, (_, index) => `${long}-${index}`);
    writeFileSync(path.join(logDir, `${CLI_PROCESS_NAME}-out.log`), lines.join("\n"));

    // 2 lines * 1024 bytes only covers the last line, so the window has to grow to fit two.
    const text = await daemonLogs(2);
    expect(text.split("\n")).toEqual([`${long}-18`, `${long}-19`]);
  });

  test("keeps the last line when the window starts exactly on a line boundary", async () => {
    const pm2Home = tempDir("tp-pm2-home-");
    process.env.PM2_HOME = pm2Home;
    const logDir = path.join(pm2Home, "logs");
    mkdirSync(logDir, { recursive: true });
    const exact = "y".repeat(1_023);
    writeFileSync(path.join(logDir, `${CLI_PROCESS_NAME}-out.log`), `first-line\n${exact}\n`);

    expect(await daemonLogs(1)).toBe(exact);
  });

  test("reports an existing but blank log instead of claiming no log file", async () => {
    const pm2Home = tempDir("tp-pm2-home-");
    process.env.PM2_HOME = pm2Home;
    const logDir = path.join(pm2Home, "logs");
    mkdirSync(logDir, { recursive: true });
    writeFileSync(path.join(logDir, `${CLI_PROCESS_NAME}-out.log`), "only\n\n\n");

    expect(await daemonLogs(2)).toBe("日志为空（没有可显示的内容）。");
  });

  test("explains when no log files exist", async () => {
    process.env.PM2_HOME = tempDir("tp-pm2-home-");
    expect(await daemonLogs()).toBe("暂无日志（PM2 日志文件尚未生成）。");
  });
});
