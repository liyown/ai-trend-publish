import { expect, test } from "vitest";
import { validateServiceName } from "./install-relay-systemd.ts";
import {
  parseRelaySystemdArgs,
  renderRelaySystemdUnit,
  systemdQuote,
} from "./print-relay-systemd.ts";

test("systemdQuote escapes quotes, backslashes and percent specifiers", () => {
  expect(systemdQuote("/opt/my apps/100%/cli")).toBe('"/opt/my apps/100%%/cli"');
  expect(systemdQuote('a"b\\c')).toBe('"a\\"b\\\\c"');
  expect(() => systemdQuote("bad\nline")).toThrow(/换行/);
});

test("renderRelaySystemdUnit quotes workdir, command and environment values", () => {
  const unit = renderRelaySystemdUnit({
    workdir: '/opt/my "app" 100%',
    pnpm: "/usr/local/my apps/pnpm",
    port: "80%80",
    user: "trendpublish",
    group: "trendpublish",
  });
  expect(unit).toContain('WorkingDirectory="/opt/my \\"app\\" 100%%"');
  expect(unit).toContain('Environment="PORT=80%%80"');
  expect(unit).toContain('ExecStart="/usr/local/my apps/pnpm" "run" "relay"');
  expect(unit).toContain("User=trendpublish");
  expect(unit).toContain("Group=trendpublish");
});

test("renderRelaySystemdUnit rejects unsafe identities", () => {
  expect(() =>
    renderRelaySystemdUnit({
      workdir: "/opt/relay",
      pnpm: "pnpm",
      port: "8080",
      user: "root\nExecStartPre=/bin/sh",
      group: "root",
    }),
  ).toThrow(/无效的 user/);
});
test("validateServiceName rejects path traversal and whitespace", () => {
  expect(validateServiceName("trendpublish-weixin-relay")).toBe("trendpublish-weixin-relay");
  expect(() => validateServiceName("../evil")).toThrow(/无效的 systemd 服务名/);
  expect(() => validateServiceName("relay name")).toThrow(/无效的 systemd 服务名/);
});

test("parseRelaySystemdArgs resolves inline and separate values", () => {
  const parsed = parseRelaySystemdArgs(
    ["--workdir=/opt/my app", "--pnpm", "/bin/pnpm", "--port=18080", "--user=relay"],
    {},
  );
  expect(parsed.workdir).toBe("/opt/my app");
  expect(parsed.pnpm).toBe("/bin/pnpm");
  expect(parsed.port).toBe("18080");
  expect(parsed.user).toBe("relay");
  expect(parsed.group).toBe("relay");
});
