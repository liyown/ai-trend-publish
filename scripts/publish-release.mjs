#!/usr/bin/env node
/**
 * Zero-dependency BecomeOPC Release API publisher (Node 20+ / Bun).
 *
 * Authenticates via:
 *   1. Explicit scoped API token (`--token` or `BECOMEOPC_RELEASE_TOKEN`), OR
 *   2. Keyless GitHub Actions OIDC (`permissions: id-token: write`) exchanged at
 *      `POST <api-base>/api/v1/releases/auth/oidc`.
 *
 * Flow:
 *   1. Upsert draft release (`POST /api/v1/releases/products/:product/releases`)
 *   2. For each file: stream SHA-256 -> presign -> PUT direct to R2 -> complete
 *   3. Atomic publish & channel/latest cutover (`POST .../publish`)
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";

function parseArgs(argv) {
  const args = {
    apiBase: process.env.BECOMEOPC_API_BASE || "https://becomeopc.com",
    token: process.env.BECOMEOPC_RELEASE_TOKEN || "",
    product: "",
    version: "",
    channel: "stable",
    notes: "",
    notesFile: "",
    sourceDir: ".",
    files: [],
    latestFiles: [],
    pointerFiles: [],
    promote: true,
    skipPublish: false,
  };

  const splitList = (raw) =>
    String(raw || "")
      .split(/[\r\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`Missing value for ${flag}`);
      return argv[i];
    };
    switch (flag) {
      case "--api-base":
        args.apiBase = next();
        break;
      case "--token":
        args.token = next();
        break;
      case "--product":
        args.product = next().trim().toLowerCase();
        break;
      case "--version":
        args.version = next().trim().replace(/^v/, "");
        break;
      case "--channel":
        args.channel = next().trim().toLowerCase();
        break;
      case "--notes":
        args.notes = next();
        break;
      case "--notes-file":
        args.notesFile = next();
        break;
      case "--source-dir":
        args.sourceDir = next();
        break;
      case "--files":
        args.files.push(...splitList(next()));
        break;
      case "--latest-files":
        args.latestFiles.push(...splitList(next()));
        break;
      case "--pointer-files":
        args.pointerFiles.push(...splitList(next()));
        break;
      case "--promote":
        args.promote = true;
        break;
      case "--no-promote":
        args.promote = false;
        break;
      case "--skip-publish":
        args.skipPublish = true;
        break;
      default:
        throw new Error(`Unknown argument: ${flag}`);
    }
  }
  return args;
}

function sha256File(filePath) {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", rejectHash);
    stream.on("end", () => resolveHash(hash.digest("hex")));
  });
}

async function apiJson(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const msg = json?.error?.message || `HTTP ${res.status} ${res.statusText}: ${text.slice(0, 300)}`;
    const err = new Error(msg);
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

async function resolveBearerToken(apiBase, explicitToken) {
  if (explicitToken) {
    console.log("Authenticating with BecomeOPC scoped release token.");
    return explicitToken;
  }

  const reqUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const reqToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!reqUrl || !reqToken) {
    throw new Error(
      "No BECOMEOPC_RELEASE_TOKEN provided and GitHub Actions OIDC environment (ACTIONS_ID_TOKEN_REQUEST_URL) is unavailable.",
    );
  }

  const audience = `${apiBase}/api/v1/releases`;
  const sep = reqUrl.includes("?") ? "&" : "?";
  const oidcUrl = `${reqUrl}${sep}audience=${encodeURIComponent(audience)}`;
  console.log(`Requesting GitHub Actions OIDC ID token (aud=${audience})...`);

  const ghRes = await fetch(oidcUrl, {
    headers: { authorization: `Bearer ${reqToken}` },
  });
  if (!ghRes.ok) {
    throw new Error(`Failed to fetch GitHub OIDC token: HTTP ${ghRes.status}`);
  }
  const ghJson = await ghRes.json();
  if (!ghJson?.value) {
    throw new Error("GitHub OIDC endpoint returned no token value");
  }

  console.log("Exchanging GitHub OIDC token for short-lived BecomeOPC release token...");
  const exchanged = await apiJson(`${apiBase}/api/v1/releases/auth/oidc`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${ghJson.value}`,
    },
    body: JSON.stringify({}),
  });
  console.log(
    `Authenticated via OIDC policy ${exchanged.policy_id} (products=${exchanged.products.join(",")}, expires=${exchanged.expires_at}).`,
  );
  return exchanged.access_token;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apiBase = args.apiBase.replace(/\/+$/, "");

  if (!args.product) throw new Error("--product is required");
  if (!args.version) throw new Error("--version is required");

  const notes = args.notesFile ? readFileSync(args.notesFile, "utf8") : args.notes;
  const sourceDir = resolve(args.sourceDir);
  if (!existsSync(sourceDir)) {
    throw new Error(`Source directory does not exist: ${sourceDir}`);
  }

  const latestSet = new Set(args.latestFiles.map((f) => basename(f)));
  const pointerSet = new Set(args.pointerFiles.map((f) => basename(f)));

  let candidateFiles = [...args.files, ...args.latestFiles, ...args.pointerFiles].map((f) =>
    basename(f),
  );
  if (candidateFiles.length === 0) {
    candidateFiles = readdirSync(sourceDir).filter((name) => {
      const full = join(sourceDir, name);
      return statSync(full).isFile();
    });
  }
  const uniqueFiles = [...new Set(candidateFiles)];

  // Upload binaries first, pointer manifests strictly last.
  const orderedFiles = [
    ...uniqueFiles.filter((f) => !pointerSet.has(f)),
    ...uniqueFiles.filter((f) => pointerSet.has(f)),
  ];

  const bearer = await resolveBearerToken(apiBase, args.token);
  const authHeaders = {
    authorization: `Bearer ${bearer}`,
    "content-type": "application/json",
  };

  console.log(`Upserting release ${args.product}@${args.version} (channel=${args.channel})...`);
  await apiJson(
    `${apiBase}/api/v1/releases/products/${encodeURIComponent(args.product)}/releases`,
    {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        version: args.version,
        channel: args.channel,
        notes,
        upsert: true,
      }),
    },
  );

  let uploadedCount = 0;
  for (const filename of orderedFiles) {
    const filePath = join(sourceDir, filename);
    if (!existsSync(filePath)) {
      console.log(`Skipping absent file: ${filePath}`);
      continue;
    }

    const sizeBytes = statSync(filePath).size;
    const sha256 = await sha256File(filePath);
    const isPointer = pointerSet.has(filename);
    const mirrorToLatest = isPointer || latestSet.has(filename);

    console.log(
      `Presigning ${filename} (${sizeBytes} bytes, sha256=${sha256.slice(0, 12)}..., role=${isPointer ? "pointer" : "binary"}, mirror=${mirrorToLatest})...`,
    );

    const presigned = await apiJson(
      `${apiBase}/api/v1/releases/products/${encodeURIComponent(args.product)}/releases/${encodeURIComponent(args.version)}/artifacts/presign`,
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          filename,
          size_bytes: sizeBytes,
          sha256,
          role: isPointer ? "pointer" : "binary",
          mirror_to_latest: mirrorToLatest,
        }),
      },
    );

    const upload = presigned.upload;
    const putHeaders = {
      ...upload.headers,
      "content-length": String(sizeBytes),
    };

    console.log(`Uploading ${filename} directly to R2...`);
    const putRes = await fetch(upload.url, {
      method: upload.method,
      headers: putHeaders,
      body: createReadStream(filePath),
      duplex: "half",
    });
    if (!putRes.ok) {
      const errText = await putRes.text().catch(() => "");
      throw new Error(
        `Direct R2 PUT failed for ${filename} (HTTP ${putRes.status}): ${errText.slice(0, 300)}`,
      );
    }

    console.log(`Completing ${filename}...`);
    await apiJson(
      `${apiBase}/api/v1/releases/products/${encodeURIComponent(args.product)}/releases/${encodeURIComponent(args.version)}/artifacts/${encodeURIComponent(filename)}/complete`,
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({}),
      },
    );
    uploadedCount += 1;
  }

  if (uploadedCount === 0) {
    throw new Error(`No existing artifact files were found in ${sourceDir}`);
  }

  if (args.skipPublish) {
    console.log(`Uploaded ${uploadedCount} artifact(s) to draft ${args.product}@${args.version}.`);
    return;
  }

  console.log(
    `Publishing ${args.product}@${args.version} (channel=${args.channel}, promote=${args.promote})...`,
  );
  const published = await apiJson(
    `${apiBase}/api/v1/releases/products/${encodeURIComponent(args.product)}/releases/${encodeURIComponent(args.version)}/publish`,
    {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        channel: args.channel,
        promote: args.promote,
      }),
    },
  );

  console.log(
    `Published ${args.product}@${args.version} (${published.mirrored_keys?.length ?? 0} mirrored pointer(s), ${published.validated_pointers ?? 0} validated manifest(s)).`,
  );
}

main().catch((err) => {
  console.error(`publish-release failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
