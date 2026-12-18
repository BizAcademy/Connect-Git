/**
 * Sécurité (audit 2026-12, F4) : vérifie le contenu réel d'un fichier envoyé,
 * au lieu de croire le type annoncé par le navigateur. Un fichier HTML ou SVG
 * déguisé en image est refusé avant d'être enregistré.
 */
export type MediaKind = "png" | "jpeg" | "gif" | "webp" | "mp4" | "webm";

export function detectMediaKind(buffer: Buffer): MediaKind | null {
  if (buffer.length < 12) return null;
  const head = buffer.subarray(0, 12);
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  const ascii = head.toString("latin1");
  if (ascii.startsWith("GIF87a") || ascii.startsWith("GIF89a")) return "gif";
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return "webp";
  // MP4 et MOV (QuickTime) : boîte "ftyp" à l'octet 4.
  if (ascii.slice(4, 8) === "ftyp") return "mp4";
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return "webm";
  return null;
}

const MIME_TO_KIND: Record<string, MediaKind> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/jpg": "jpeg",
  "image/gif": "gif",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mp4",
  "video/webm": "webm",
};

/** True when the bytes really are the media type the client announced. */
export function contentMatchesMime(buffer: Buffer, mimeType: string): boolean {
  const expected = MIME_TO_KIND[mimeType.toLowerCase()];
  return Boolean(expected) && detectMediaKind(buffer) === expected;
}
