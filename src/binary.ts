import { createHash } from "node:crypto"

export type BinaryKind =
  | "image"
  | "pdf"
  | "archive"
  | "font"
  | "audio"
  | "video"
  | "executable"
  | "data"
  | "unknown"

export type ImageSize = { width: number; height: number }

export type BinaryInput = {
  path: string
  before?: Uint8Array
  after?: Uint8Array
}

export type BinaryDescription = {
  kind: BinaryKind
  beforeBytes: number
  afterBytes: number
  delta: number
  hashBefore: string | null
  hashAfter: string | null
  dimensionsBefore: ImageSize | null
  dimensionsAfter: ImageSize | null
  summary: string
}

const HASH_LENGTH = 12
const SAMPLE_BYTES = 8 * 1024
const KIB = 1024
const MIB = KIB * 1024
const GIB = MIB * 1024

const EXTENSION_KIND: Record<string, BinaryKind> = {
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  bmp: "image",
  ico: "image",
  tif: "image",
  tiff: "image",
  avif: "image",
  heic: "image",
  heif: "image",
  svg: "image",
  pdf: "pdf",
  zip: "archive",
  gz: "archive",
  tgz: "archive",
  tar: "archive",
  bz2: "archive",
  xz: "archive",
  "7z": "archive",
  rar: "archive",
  zst: "archive",
  jar: "archive",
  war: "archive",
  woff: "font",
  woff2: "font",
  ttf: "font",
  otf: "font",
  eot: "font",
  ttc: "font",
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  flac: "audio",
  m4a: "audio",
  aac: "audio",
  opus: "audio",
  mp4: "video",
  mov: "video",
  webm: "video",
  avi: "video",
  mkv: "video",
  m4v: "video",
  mpg: "video",
  mpeg: "video",
  exe: "executable",
  dll: "executable",
  so: "executable",
  dylib: "executable",
  elf: "executable",
  out: "executable",
  bin: "data",
  dat: "data",
  db: "data",
  sqlite: "data",
  sqlite3: "data",
  parquet: "data",
  pkl: "data",
  npy: "data",
  npz: "data",
  wasm: "data",
}

type ImageFormat = "png" | "gif" | "jpeg" | "webp" | "bmp"

function matches(bytes: Uint8Array, offset: number, values: readonly number[]): boolean {
  if (offset < 0 || offset + values.length > bytes.length) return false
  for (let index = 0; index < values.length; index++) {
    if (bytes[offset + index] !== values[index]) return false
  }
  return true
}

function matchesText(bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset < 0 || offset + text.length > bytes.length) return false
  for (let index = 0; index < text.length; index++) {
    if (bytes[offset + index] !== text.charCodeAt(index)) return false
  }
  return true
}

function imageFormat(bytes: Uint8Array): ImageFormat | null {
  if (matches(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png"
  if (matches(bytes, 0, [0xff, 0xd8, 0xff])) return "jpeg"
  if (matchesText(bytes, 0, "GIF87a") || matchesText(bytes, 0, "GIF89a")) return "gif"
  if (matchesText(bytes, 0, "RIFF") && matchesText(bytes, 8, "WEBP")) return "webp"
  if (matchesText(bytes, 0, "BM")) return "bmp"
  return null
}

function magicKind(bytes: Uint8Array): BinaryKind | null {
  if (imageFormat(bytes) !== null) return "image"
  if (matchesText(bytes, 0, "%PDF-")) return "pdf"
  if (
    matches(bytes, 0, [0x50, 0x4b]) &&
    (matches(bytes, 2, [0x03, 0x04]) ||
      matches(bytes, 2, [0x05, 0x06]) ||
      matches(bytes, 2, [0x07, 0x08]))
  ) {
    return "archive"
  }
  if (matches(bytes, 0, [0x1f, 0x8b])) return "archive"
  if (matchesText(bytes, 0, "wOFF") || matchesText(bytes, 0, "wOF2")) return "font"
  if (matchesText(bytes, 0, "ID3")) return "audio"
  if (matches(bytes, 0, [0xff, 0xfb]) || matches(bytes, 0, [0xff, 0xf3]) || matches(bytes, 0, [0xff, 0xf2])) {
    return "audio"
  }
  if (matchesText(bytes, 4, "ftyp")) return "video"
  if (matches(bytes, 0, [0x7f, 0x45, 0x4c, 0x46])) return "executable"
  if (
    matches(bytes, 0, [0xfe, 0xed, 0xfa, 0xce]) ||
    matches(bytes, 0, [0xce, 0xfa, 0xed, 0xfe]) ||
    matches(bytes, 0, [0xfe, 0xed, 0xfa, 0xcf]) ||
    matches(bytes, 0, [0xcf, 0xfa, 0xed, 0xfe]) ||
    matches(bytes, 0, [0xca, 0xfe, 0xba, 0xbe])
  ) {
    return "executable"
  }
  if (matchesText(bytes, 0, "MZ")) return "executable"
  return null
}

function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1)
  const dot = name.lastIndexOf(".")
  if (dot <= 0 || dot === name.length - 1) return ""
  return name.slice(dot + 1).toLowerCase()
}

export function isProbablyBinary(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, SAMPLE_BYTES)
  for (let index = 0; index < limit; index++) {
    if (bytes[index] === 0) return true
  }
  return false
}

export function detectKind(path: string, bytes?: Uint8Array): BinaryKind {
  if (bytes && bytes.length > 0) {
    const magic = magicKind(bytes)
    if (magic !== null) return magic
  }
  const extension = EXTENSION_KIND[extensionOf(path)]
  if (extension) return extension
  if (bytes && isProbablyBinary(bytes)) return "data"
  return "unknown"
}

function u16le(bytes: Uint8Array, offset: number): number | null {
  if (offset + 2 > bytes.length) return null
  return bytes[offset] | (bytes[offset + 1] << 8)
}

function u24le(bytes: Uint8Array, offset: number): number | null {
  if (offset + 3 > bytes.length) return null
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)
}

function u32le(bytes: Uint8Array, offset: number): number | null {
  if (offset + 4 > bytes.length) return null
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0
}

function u16be(bytes: Uint8Array, offset: number): number | null {
  if (offset + 2 > bytes.length) return null
  return (bytes[offset] << 8) | bytes[offset + 1]
}

function u32be(bytes: Uint8Array, offset: number): number | null {
  if (offset + 4 > bytes.length) return null
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

function validSize(width: number | null, height: number | null): ImageSize | null {
  if (width === null || height === null) return null
  if (width <= 0 || height <= 0) return null
  return { width, height }
}

function jpegSize(bytes: Uint8Array): ImageSize | null {
  let offset = 2
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++
      continue
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset++
    if (offset >= bytes.length) return null
    const marker = bytes[offset]
    offset++
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) continue
    const length = u16be(bytes, offset)
    if (length === null || length < 2) return null
    if (marker === 0xda) return null
    const isStartOfFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isStartOfFrame) {
      if (offset + 7 > bytes.length) return null
      const height = u16be(bytes, offset + 3)
      const width = u16be(bytes, offset + 5)
      return validSize(width, height)
    }
    offset += length
  }
  return null
}

function webpSize(bytes: Uint8Array): ImageSize | null {
  if (matchesText(bytes, 12, "VP8 ")) {
    if (bytes.length < 30) return null
    if (!matches(bytes, 23, [0x9d, 0x01, 0x2a])) return null
    const width = u16le(bytes, 26)
    const height = u16le(bytes, 28)
    return validSize(width === null ? null : width & 0x3fff, height === null ? null : height & 0x3fff)
  }
  if (matchesText(bytes, 12, "VP8L")) {
    if (bytes.length < 25) return null
    if (bytes[20] !== 0x2f) return null
    const packed = u32le(bytes, 21)
    if (packed === null) return null
    return validSize((packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1)
  }
  if (matchesText(bytes, 12, "VP8X")) {
    if (bytes.length < 30) return null
    const width = u24le(bytes, 24)
    const height = u24le(bytes, 27)
    return validSize(width === null ? null : width + 1, height === null ? null : height + 1)
  }
  return null
}

export function imageSize(bytes: Uint8Array, kind: BinaryKind): ImageSize | null {
  if (kind !== "image") return null
  const format = imageFormat(bytes)
  if (format === "png") {
    if (bytes.length < 24) return null
    if (!matchesText(bytes, 12, "IHDR")) return null
    return validSize(u32be(bytes, 16), u32be(bytes, 20))
  }
  if (format === "gif") {
    return validSize(u16le(bytes, 6), u16le(bytes, 8))
  }
  if (format === "bmp") {
    if (bytes.length < 26) return null
    const rawWidth = u32le(bytes, 18)
    const rawHeight = u32le(bytes, 22)
    if (rawWidth === null || rawHeight === null) return null
    return validSize(Math.abs(rawWidth | 0), Math.abs(rawHeight | 0))
  }
  if (format === "jpeg") {
    return jpegSize(bytes)
  }
  if (format === "webp") {
    return webpSize(bytes)
  }
  return null
}

function imageLabel(path: string, bytes?: Uint8Array): string {
  const format = imageFormat(bytes ?? new Uint8Array())
  if (format === "png") return "PNG"
  if (format === "jpeg") return "JPEG"
  if (format === "gif") return "GIF"
  if (format === "webp") return "WebP"
  if (format === "bmp") return "BMP"
  const extension = extensionOf(path)
  if (extension === "png") return "PNG"
  if (extension === "jpg" || extension === "jpeg") return "JPEG"
  if (extension === "gif") return "GIF"
  if (extension === "webp") return "WebP"
  if (extension === "bmp") return "BMP"
  return "image"
}

function formatName(kind: BinaryKind, path: string, bytes?: Uint8Array): string {
  if (kind === "image") return imageLabel(path, bytes)
  if (kind === "pdf") return "PDF"
  if (kind === "archive") {
    if (bytes && matches(bytes, 0, [0x50, 0x4b])) return "ZIP"
    if (bytes && matches(bytes, 0, [0x1f, 0x8b])) return "gzip"
    return "archive"
  }
  if (kind === "font") {
    if (bytes && matchesText(bytes, 0, "wOFF")) return "WOFF"
    if (bytes && matchesText(bytes, 0, "wOF2")) return "WOFF2"
    return "font"
  }
  if (kind === "audio") return bytes && matchesText(bytes, 0, "ID3") ? "MP3" : "audio"
  if (kind === "video") return bytes && matchesText(bytes, 4, "ftyp") ? "MP4" : "video"
  if (kind === "executable") {
    if (bytes && matches(bytes, 0, [0x7f, 0x45, 0x4c, 0x46])) return "ELF"
    if (bytes && matchesText(bytes, 0, "MZ")) return "PE"
    if (
      bytes &&
      (matches(bytes, 0, [0xfe, 0xed, 0xfa, 0xce]) ||
        matches(bytes, 0, [0xce, 0xfa, 0xed, 0xfe]) ||
        matches(bytes, 0, [0xfe, 0xed, 0xfa, 0xcf]) ||
        matches(bytes, 0, [0xcf, 0xfa, 0xed, 0xfe]) ||
        matches(bytes, 0, [0xca, 0xfe, 0xba, 0xbe]))
    ) {
      return "Mach-O"
    }
    return "executable"
  }
  if (kind === "data") return "binary"
  return "file"
}

function formatBytes(size: number): string {
  const value = Math.abs(Math.trunc(size))
  if (value < KIB) return value === 1 ? "1 byte" : `${value} bytes`
  if (value < MIB) return `${(value / KIB).toFixed(1)} KB`
  if (value < GIB) return `${(value / MIB).toFixed(1)} MB`
  return `${(value / GIB).toFixed(1)} GB`
}

function formatDelta(delta: number): string {
  if (delta === 0) return "0 bytes"
  const size = formatBytes(delta)
  return delta > 0 ? `+${size}` : `-${size}`
}

function formatDimensions(size: ImageSize): string {
  return `${size.width}×${size.height}`
}

function dimensionText(before: ImageSize | null, after: ImageSize | null): string | null {
  if (before && after) {
    if (before.width === after.width && before.height === after.height) return formatDimensions(after)
    return `${formatDimensions(before)} → ${formatDimensions(after)}`
  }
  if (after) return formatDimensions(after)
  if (before) return formatDimensions(before)
  return null
}

function buildSummary(
  kind: BinaryKind,
  path: string,
  before: Uint8Array | undefined,
  after: Uint8Array | undefined,
  beforeBytes: number,
  afterBytes: number,
  delta: number,
  dimensionsBefore: ImageSize | null,
  dimensionsAfter: ImageSize | null,
): string {
  const label = formatName(kind, path, after ?? before)
  const dimensions = dimensionText(dimensionsBefore, dimensionsAfter)
  if (!before && !after) return `${label} no content`
  if (!before) {
    const head = dimensions ? `${label} ${dimensions}` : label
    return `${head} ${formatBytes(afterBytes)} added`
  }
  if (!after) {
    const head = dimensions ? `${label} ${dimensions}` : label
    return `${head} ${formatBytes(beforeBytes)} removed`
  }
  const head = dimensions ? `${label} ${dimensions},` : label
  return `${head} ${formatBytes(beforeBytes)} → ${formatBytes(afterBytes)} (${formatDelta(delta)})`
}

export function describeBinary(input: BinaryInput): BinaryDescription {
  const { path, before, after } = input
  const primary = after ?? before
  const kind = detectKind(path, primary)
  const beforeBytes = before ? before.length : 0
  const afterBytes = after ? after.length : 0
  const delta = afterBytes - beforeBytes
  const hashBefore = before ? createHash("sha256").update(before).digest("hex").slice(0, HASH_LENGTH) : null
  const hashAfter = after ? createHash("sha256").update(after).digest("hex").slice(0, HASH_LENGTH) : null
  const dimensionsBefore = before ? imageSize(before, kind) : null
  const dimensionsAfter = after ? imageSize(after, kind) : null
  const summary = buildSummary(
    kind,
    path,
    before,
    after,
    beforeBytes,
    afterBytes,
    delta,
    dimensionsBefore,
    dimensionsAfter,
  )
  return {
    kind,
    beforeBytes,
    afterBytes,
    delta,
    hashBefore,
    hashAfter,
    dimensionsBefore,
    dimensionsAfter,
    summary,
  }
}

export function binaryNote(description: BinaryDescription): string {
  const label = description.summary.split(" ", 1)[0] ?? "file"
  const dimensions = dimensionText(description.dimensionsBefore, description.dimensionsAfter)
  const known = description.hashBefore !== null || description.hashAfter !== null
  if (!known) return label
  const delta = formatDelta(description.delta)
  if (!dimensions) return `${label} ${delta}`
  return `${label} ${dimensions}, ${delta}`
}
