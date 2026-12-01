export interface ReceiptPayload {
  sessionId: string;
  artifactId: string;
  checksum: string;
  profileId: string;
  profileVersion: string;
  artifactSchemaVersion: string;
  compilerVersion?: string;
  contentPackageId: string;
  expiresAt: string;
}

export async function signReceipt(payload: ReceiptPayload, secret: string): Promise<string> {
  const encoded = encodeBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`chat-preview.v1.${encoded}`)),
  );
  return `${encoded}.${encodeBase64Url(signature)}`;
}

export async function verifyReceipt(receipt: string, secret: string): Promise<ReceiptPayload> {
  const [encoded, signature] = receipt.split(".");
  if (!encoded || !signature) throw new Error("预览回执格式无效");
  const payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(encoded))) as ReceiptPayload;
  const expected = await signReceipt(payload, secret);
  if (expected !== receipt) throw new Error("预览回执签名无效");
  return payload;
}

function encodeBase64Url(value: Uint8Array): string {
  let binary = "";
  value.forEach((byte) => (binary += String.fromCharCode(byte)));
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function decodeBase64Url(value: string): Uint8Array {
  const padded = value
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}
