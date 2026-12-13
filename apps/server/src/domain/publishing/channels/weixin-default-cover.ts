import sharp from "sharp";
import { computeContentAssetChecksum, encodeContentDataUri, type ContentAsset } from "#article";
import { ContentAssetMediaType } from "@trendpublish/contracts";
import { objectStorageUri, type ObjectStorage } from "#storage";

export const DEFAULT_WEIXIN_COVER_WIDTH = 900;
export const DEFAULT_WEIXIN_COVER_HEIGHT = 383;

interface CoverPalette {
  bgStart: string;
  bgEnd: string;
  accent: string;
  accentSoft: string;
  stroke: string;
  highlight: string;
}

const EDITORIAL_PALETTES: readonly CoverPalette[] = [
  {
    bgStart: "#141c2c",
    bgEnd: "#22304a",
    accent: "#e85f35",
    accentSoft: "#f39b6d",
    stroke: "#3b4c6b",
    highlight: "#f7efe8",
  },
  {
    bgStart: "#182422",
    bgEnd: "#243b36",
    accent: "#d97742",
    accentSoft: "#eab38f",
    stroke: "#38564f",
    highlight: "#f4f1ea",
  },
  {
    bgStart: "#1f1d2b",
    bgEnd: "#322e46",
    accent: "#4f86f7",
    accentSoft: "#93b7fb",
    stroke: "#4b4569",
    highlight: "#eef2ff",
  },
  {
    bgStart: "#241d19",
    bgEnd: "#3b2f28",
    accent: "#c86d3b",
    accentSoft: "#e4a47e",
    stroke: "#58463c",
    highlight: "#f7f3ee",
  },
];

function deterministicHash(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Pure geometric editorial SVG with zero `<text>` elements so rendering through
 * `sharp` is 100% deterministic across macOS, Linux slim containers, and Windows
 * without depending on installed CJK system fonts.
 */
function buildDefaultCoverSvg(seed: string): string {
  const hash = deterministicHash(seed || "trendpublish-cover");
  const palette = EDITORIAL_PALETTES[hash % EDITORIAL_PALETTES.length]!;
  const offsetX = (hash % 7) * 18;
  const offsetY = ((hash >>> 4) % 5) * 14;
  const circleRadius = 112 + ((hash >>> 8) % 36);
  const w = DEFAULT_WEIXIN_COVER_WIDTH;
  const h = DEFAULT_WEIXIN_COVER_HEIGHT;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.bgStart}" />
      <stop offset="100%" stop-color="${palette.bgEnd}" />
    </linearGradient>
    <linearGradient id="accentGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.accent}" stop-opacity="0.92" />
      <stop offset="100%" stop-color="${palette.accentSoft}" stop-opacity="0.72" />
    </linearGradient>
    <radialGradient id="glow" cx="72%" cy="32%" r="55%">
      <stop offset="0%" stop-color="${palette.accent}" stop-opacity="0.24" />
      <stop offset="100%" stop-color="${palette.bgEnd}" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)" />
  <rect width="${w}" height="${h}" fill="url(#glow)" />
  <g stroke="${palette.stroke}" stroke-width="1" stroke-opacity="0.38">
    <line x1="64" y1="0" x2="64" y2="${h}" />
    <line x1="256" y1="0" x2="256" y2="${h}" />
    <line x1="448" y1="0" x2="448" y2="${h}" />
    <line x1="640" y1="0" x2="640" y2="${h}" />
    <line x1="836" y1="0" x2="836" y2="${h}" />
    <line x1="0" y1="76" x2="${w}" y2="76" />
    <line x1="0" y1="191" x2="${w}" y2="191" />
    <line x1="0" y1="307" x2="${w}" y2="307" />
  </g>
  <rect x="44" y="40" width="${w - 88}" height="${h - 80}" rx="18" fill="none" stroke="${palette.highlight}" stroke-opacity="0.16" stroke-width="1.5" />
  <circle cx="${620 + offsetX}" cy="${160 + offsetY}" r="${circleRadius}" fill="url(#accentGrad)" />
  <circle cx="${735 - Math.round(offsetX * 0.5)}" cy="${265 - Math.round(offsetY * 0.5)}" r="72" fill="${palette.highlight}" fill-opacity="0.1" stroke="${palette.highlight}" stroke-opacity="0.22" stroke-width="1.5" />
  <rect x="86" y="102" width="76" height="10" rx="5" fill="${palette.accent}" />
  <rect x="86" y="136" width="332" height="22" rx="6" fill="${palette.highlight}" fill-opacity="0.88" />
  <rect x="86" y="174" width="268" height="22" rx="6" fill="${palette.highlight}" fill-opacity="0.62" />
  <rect x="86" y="220" width="196" height="10" rx="5" fill="${palette.highlight}" fill-opacity="0.32" />
  <rect x="86" y="244" width="142" height="10" rx="5" fill="${palette.highlight}" fill-opacity="0.22" />
  <circle cx="96" cy="292" r="6" fill="${palette.accent}" />
  <rect x="114" y="287" width="94" height="10" rx="5" fill="${palette.highlight}" fill-opacity="0.35" />
</svg>`;
}

export async function createDefaultWeixinCoverAsset(input: {
  title: string;
  digest?: string;
  alt?: string;
  objectStorage?: ObjectStorage;
  signal?: AbortSignal;
}): Promise<ContentAsset> {
  input.signal?.throwIfAborted();
  const seed = `${input.title.trim()}|${(input.digest ?? "").trim()}`;
  const svg = buildDefaultCoverSvg(seed);
  const buffer = await sharp(Buffer.from(svg, "utf8"))
    .resize(DEFAULT_WEIXIN_COVER_WIDTH, DEFAULT_WEIXIN_COVER_HEIGHT)
    .flatten({ background: "#141c2c" })
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();
  input.signal?.throwIfAborted();
  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const checksum = await computeContentAssetChecksum(bytes);
  const mimeType = "image/jpeg";
  let sourceUri: string;
  if (input.objectStorage) {
    const key = `assets/${checksum}.jpg`;
    await input.objectStorage.put({
      key,
      body: bytes,
      contentType: mimeType,
      metadata: { checksum, source: "default-cover-fallback" },
    });
    sourceUri = objectStorageUri(key);
  } else {
    sourceUri = encodeContentDataUri(bytes, mimeType);
  }
  return {
    id: `default-cover-${checksum.slice(0, 16)}`,
    mediaType: ContentAssetMediaType.Image,
    source: { uri: sourceUri },
    mimeType,
    checksum,
    width: DEFAULT_WEIXIN_COVER_WIDTH,
    height: DEFAULT_WEIXIN_COVER_HEIGHT,
    alt: input.alt?.trim() || `${input.title.trim() || "文章"}默认封面`,
    metadata: {
      generatedBy: "default-cover-fallback",
      fallback: true,
    },
  };
}
