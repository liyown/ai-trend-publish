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

export const DEFAULT_WEIXIN_NEWSPIC_COVER_WIDTH = 1080;
export const DEFAULT_WEIXIN_NEWSPIC_COVER_HEIGHT = 1440;

/** Portrait 3:4 editorial graphic used as the default cover for WeChat newspic (贴图) messages. */
function buildDefaultNewspicCoverSvg(seed: string): string {
  const hash = deterministicHash(seed || "trendpublish-newspic-cover");
  const palette = EDITORIAL_PALETTES[hash % EDITORIAL_PALETTES.length]!;
  const offsetX = (hash % 5) * 24;
  const offsetY = ((hash >>> 4) % 4) * 20;
  const circleRadius = 176 + ((hash >>> 8) % 42);
  const w = DEFAULT_WEIXIN_NEWSPIC_COVER_WIDTH;
  const h = DEFAULT_WEIXIN_NEWSPIC_COVER_HEIGHT;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.bgStart}" />
      <stop offset="100%" stop-color="${palette.bgEnd}" />
    </linearGradient>
    <linearGradient id="accentGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.accent}" stop-opacity="0.92" />
      <stop offset="100%" stop-color="${palette.accentSoft}" stop-opacity="0.68" />
    </linearGradient>
    <radialGradient id="glow" cx="76%" cy="26%" r="58%">
      <stop offset="0%" stop-color="${palette.accent}" stop-opacity="0.26" />
      <stop offset="100%" stop-color="${palette.bgEnd}" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)" />
  <rect width="${w}" height="${h}" fill="url(#glow)" />
  <g stroke="${palette.stroke}" stroke-width="1.5" stroke-opacity="0.34">
    <line x1="90" y1="0" x2="90" y2="${h}" />
    <line x1="270" y1="0" x2="270" y2="${h}" />
    <line x1="450" y1="0" x2="450" y2="${h}" />
    <line x1="630" y1="0" x2="630" y2="${h}" />
    <line x1="810" y1="0" x2="810" y2="${h}" />
    <line x1="990" y1="0" x2="990" y2="${h}" />
    <line x1="0" y1="140" x2="${w}" y2="140" />
    <line x1="0" y1="400" x2="${w}" y2="400" />
    <line x1="0" y1="660" x2="${w}" y2="660" />
    <line x1="0" y1="920" x2="${w}" y2="920" />
    <line x1="0" y1="1180" x2="${w}" y2="1180" />
  </g>
  <rect x="54" y="54" width="${w - 108}" height="${h - 108}" rx="28" fill="none" stroke="${palette.highlight}" stroke-opacity="0.16" stroke-width="2" />
  <circle cx="${760 + offsetX}" cy="${470 + offsetY}" r="${circleRadius}" fill="url(#accentGrad)" />
  <circle cx="${820 - Math.round(offsetX * 0.6)}" cy="${640 - Math.round(offsetY * 0.5)}" r="118" fill="${palette.highlight}" fill-opacity="0.09" stroke="${palette.highlight}" stroke-opacity="0.22" stroke-width="2" />
  <rect x="108" y="228" width="128" height="16" rx="8" fill="${palette.accent}" />
  <rect x="108" y="286" width="700" height="40" rx="10" fill="${palette.highlight}" fill-opacity="0.88" />
  <rect x="108" y="352" width="560" height="40" rx="10" fill="${palette.highlight}" fill-opacity="0.62" />
  <rect x="108" y="450" width="420" height="18" rx="9" fill="${palette.highlight}" fill-opacity="0.32" />
  <rect x="108" y="492" width="320" height="18" rx="9" fill="${palette.highlight}" fill-opacity="0.22" />
  <rect x="108" y="760" width="864" height="300" rx="24" fill="${palette.highlight}" fill-opacity="0.06" stroke="${palette.highlight}" stroke-opacity="0.14" stroke-width="2" />
  <rect x="156" y="816" width="220" height="20" rx="10" fill="${palette.accentSoft}" fill-opacity="0.72" />
  <rect x="156" y="862" width="660" height="18" rx="9" fill="${palette.highlight}" fill-opacity="0.34" />
  <rect x="156" y="906" width="580" height="18" rx="9" fill="${palette.highlight}" fill-opacity="0.24" />
  <rect x="156" y="950" width="500" height="18" rx="9" fill="${palette.highlight}" fill-opacity="0.24" />
  <circle cx="128" cy="1270" r="10" fill="${palette.accent}" />
  <rect x="158" y="1260" width="220" height="20" rx="10" fill="${palette.highlight}" fill-opacity="0.36" />
  <rect x="108" y="1320" width="320" height="12" rx="6" fill="${palette.highlight}" fill-opacity="0.18" />
</svg>`;
}

export async function createDefaultWeixinNewspicCoverAsset(input: {
  title: string;
  digest?: string;
  alt?: string;
  objectStorage?: ObjectStorage;
  signal?: AbortSignal;
}): Promise<ContentAsset> {
  input.signal?.throwIfAborted();
  const seed = `${input.title.trim()}|${(input.digest ?? "").trim()}`;
  const svg = buildDefaultNewspicCoverSvg(seed);
  const buffer = await sharp(Buffer.from(svg, "utf8"))
    .resize(DEFAULT_WEIXIN_NEWSPIC_COVER_WIDTH, DEFAULT_WEIXIN_NEWSPIC_COVER_HEIGHT)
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
      metadata: { checksum, source: "default-newspic-cover-fallback" },
    });
    sourceUri = objectStorageUri(key);
  } else {
    sourceUri = encodeContentDataUri(bytes, mimeType);
  }
  return {
    id: `default-newspic-cover-${checksum.slice(0, 16)}`,
    mediaType: ContentAssetMediaType.Image,
    source: { uri: sourceUri },
    mimeType,
    checksum,
    width: DEFAULT_WEIXIN_NEWSPIC_COVER_WIDTH,
    height: DEFAULT_WEIXIN_NEWSPIC_COVER_HEIGHT,
    alt: input.alt?.trim() || `${input.title.trim() || "内容"}图片消息默认封面`,
    metadata: {
      generatedBy: "default-newspic-cover-fallback",
      fallback: true,
    },
  };
}
