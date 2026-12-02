import { describe, expect, it } from "bun:test"
import {
  binaryNote,
  describeBinary,
  detectKind,
  imageSize,
  isProbablyBinary,
  type BinaryKind,
} from "../src/binary"

function ascii(text: string): number[] {
  return Array.from(text, (char) => char.charCodeAt(0))
}

function bytes(values: number[]): Uint8Array {
  return new Uint8Array(values)
}

function concat(...parts: Array<number[] | Uint8Array>): Uint8Array {
  const arrays = parts.map((part) => (part instanceof Uint8Array ? part : new Uint8Array(part)))
  const total = arrays.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of arrays) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function le16(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff]
}

function le24(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff]
}

function le32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff]
}

function be16(value: number): number[] {
  return [(value >>> 8) & 0xff, value & 0xff]
}

function be32(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
}

function padTo(source: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(Math.max(size, source.length))
  out.set(source)
  return out
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function pngHeader(width: number, height: number): Uint8Array {
  return concat(
    PNG_SIGNATURE,
    be32(13),
    ascii("IHDR"),
    be32(width),
    be32(height),
    [8, 6, 0, 0, 0],
    [0, 0, 0, 0],
  )
}

function gifHeader(width: number, height: number): Uint8Array {
  return concat(ascii("GIF89a"), le16(width), le16(height), [0, 0, 0])
}

function bmpHeader(width: number, height: number): Uint8Array {
  return concat(
    ascii("BM"),
    le32(54),
    [0, 0, 0, 0],
    le32(54),
    le32(40),
    le32(width),
    le32(height),
    le16(1),
    le16(24),
    le32(0),
    le32(0),
    le32(2835),
    le32(2835),
    le32(0),
    le32(0),
  )
}

function jpegHeader(width: number, height: number): Uint8Array {
  return concat(
    [0xff, 0xd8],
    [0xff, 0xe0, 0x00, 0x10],
    ascii("JFIF"),
    [0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00],
    [0xff, 0xc0, 0x00, 0x11, 0x08],
    be16(height),
    be16(width),
    [0x03],
    [0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01],
  )
}

function webpContainer(chunk: string, data: Uint8Array): Uint8Array {
  const body = concat(ascii(chunk), le32(data.length), data)
  const riffSize = body.length + 4
  return concat(ascii("RIFF"), le32(riffSize), ascii("WEBP"), body)
}

function webpVp8Header(width: number, height: number): Uint8Array {
  return webpContainer(
    "VP8 ",
    concat([0, 0, 0], [0x9d, 0x01, 0x2a], le16(width), le16(height)),
  )
}

function webpVp8lHeader(width: number, height: number): Uint8Array {
  const packed = width - 1 + (height - 1) * 0x4000
  return webpContainer("VP8L", concat([0x2f], le32(packed)))
}

function webpVp8xHeader(width: number, height: number): Uint8Array {
  return webpContainer("VP8X", concat([0, 0, 0, 0], le24(width - 1), le24(height - 1)))
}

function snapshot(input: Uint8Array): number[] {
  return Array.from(input)
}

describe("detectKind magic bytes", () => {
  const cases: Array<[string, Uint8Array, BinaryKind]> = [
    ["png", pngHeader(1, 1), "image"],
    ["jpeg", jpegHeader(1, 1), "image"],
    ["gif", gifHeader(1, 1), "image"],
    ["webp", webpVp8xHeader(1, 1), "image"],
    ["bmp", bmpHeader(1, 1), "image"],
    ["pdf", concat(ascii("%PDF-1.7"), [0x0a]), "pdf"],
    ["zip", concat([0x50, 0x4b, 0x03, 0x04]), "archive"],
    ["gzip", concat([0x1f, 0x8b, 0x08, 0x00]), "archive"],
    ["woff", concat(ascii("wOFF"), le32(0)), "font"],
    ["woff2", concat(ascii("wOF2"), le32(0)), "font"],
    ["mp3", concat(ascii("ID3"), [0x04, 0x00]), "audio"],
    ["mp4", concat(be32(24), ascii("ftypisom")), "video"],
    ["elf", concat([0x7f, 0x45, 0x4c, 0x46]), "executable"],
    ["mach-o 64 little", concat([0xcf, 0xfa, 0xed, 0xfe]), "executable"],
    ["mach-o 64 big", concat([0xfe, 0xed, 0xfa, 0xcf]), "executable"],
    ["mach-o fat", concat([0xca, 0xfe, 0xba, 0xbe]), "executable"],
    ["pe", concat(ascii("MZ"), [0x90, 0x00]), "executable"],
  ]

  for (const [name, input, kind] of cases) {
    it(`reads ${name} from the magic bytes`, () => {
      expect(detectKind("file.unknown", input)).toBe(kind)
    })
  }

  it("prefers the magic bytes over a misleading extension", () => {
    expect(detectKind("photo.png", concat(ascii("%PDF-1.7")))).toBe("pdf")
    expect(detectKind("bundle.zip", pngHeader(10, 10))).toBe("image")
  })
})

describe("detectKind extension fallback", () => {
  const cases: Array<[string, BinaryKind]> = [
    ["hero.PNG", "image"],
    ["hero.jpeg", "image"],
    ["logo.webp", "image"],
    ["manual.pdf", "pdf"],
    ["release.zip", "archive"],
    ["bundle.tgz", "archive"],
    ["icons.woff2", "font"],
    ["track.mp3", "audio"],
    ["clip.mp4", "video"],
    ["tool.elf", "executable"],
    ["app.exe", "executable"],
    ["lib.dylib", "executable"],
    ["store.sqlite", "data"],
  ]

  for (const [path, kind] of cases) {
    it(`reads ${path} from the extension`, () => {
      expect(detectKind(path)).toBe(kind)
    })
  }

  it("returns unknown for a text path with no bytes", () => {
    expect(detectKind("src/main.ts")).toBe("unknown")
    expect(detectKind("README")).toBe("unknown")
  })

  it("falls back to the extension when the magic bytes are truncated", () => {
    expect(detectKind("art/hero.png", bytes(PNG_SIGNATURE.slice(0, 4)))).toBe("image")
    expect(detectKind("manual.pdf", bytes(ascii("%PD")))).toBe("pdf")
  })

  it("returns data for binary bytes with no known signature", () => {
    expect(detectKind("blob", concat(ascii("plain"), [0x00], [0x01]))).toBe("data")
  })

  it("returns unknown for empty input and an empty path", () => {
    expect(detectKind("")).toBe("unknown")
    expect(detectKind("blob", new Uint8Array())).toBe("unknown")
  })
})

describe("imageSize", () => {
  it("reads the PNG IHDR", () => {
    expect(imageSize(pngHeader(1200, 800), "image")).toEqual({ width: 1200, height: 800 })
  })

  it("reads the GIF logical screen", () => {
    expect(imageSize(gifHeader(320, 200), "image")).toEqual({ width: 320, height: 200 })
  })

  it("reads a JPEG SOF segment", () => {
    expect(imageSize(jpegHeader(1024, 768), "image")).toEqual({ width: 1024, height: 768 })
  })

  it("reads a lossy WebP VP8 key frame", () => {
    expect(imageSize(webpVp8Header(640, 480), "image")).toEqual({ width: 640, height: 480 })
  })

  it("reads a lossless WebP VP8L header", () => {
    expect(imageSize(webpVp8lHeader(1200, 800), "image")).toEqual({ width: 1200, height: 800 })
  })

  it("reads an extended WebP VP8X canvas", () => {
    expect(imageSize(webpVp8xHeader(1920, 1080), "image")).toEqual({ width: 1920, height: 1080 })
  })

  it("reads a BMP DIB header and folds a top-down height", () => {
    expect(imageSize(bmpHeader(200, 100), "image")).toEqual({ width: 200, height: 100 })
    const topDown = bmpHeader(200, 100)
    topDown.set(le32(0xffffffff - 99), 22)
    expect(imageSize(topDown, "image")).toEqual({ width: 200, height: 100 })
  })

  it("returns null for a non-image kind", () => {
    expect(imageSize(pngHeader(10, 10), "pdf")).toBeNull()
    expect(imageSize(pngHeader(10, 10), "unknown")).toBeNull()
  })

  it("returns null for truncated headers instead of throwing", () => {
    expect(imageSize(bytes(PNG_SIGNATURE.slice(0, 8)), "image")).toBeNull()
    expect(imageSize(pngHeader(10, 10).slice(0, 23), "image")).toBeNull()
    expect(imageSize(bytes(ascii("GIF89a")), "image")).toBeNull()
    expect(imageSize(bytes([0xff, 0xd8]), "image")).toBeNull()
    expect(imageSize(concat([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00]), "image")).toBeNull()
    expect(imageSize(concat(ascii("RIFF"), le32(0), ascii("WEB")), "image")).toBeNull()
    expect(imageSize(concat(ascii("RIFF"), le32(10), ascii("WEBP"), ascii("VP8X"), le32(10), [0, 0]), "image")).toBeNull()
    expect(imageSize(bytes(ascii("BM")), "image")).toBeNull()
    expect(imageSize(new Uint8Array(), "image")).toBeNull()
    expect(imageSize(bytes([0x01, 0x02, 0x03]), "image")).toBeNull()
  })

  it("does not mutate the header it reads", () => {
    const header = pngHeader(1200, 800)
    const before = snapshot(header)
    detectKind("art/hero.png", header)
    imageSize(header, "image")
    expect(snapshot(header)).toEqual(before)
  })
})

describe("describeBinary", () => {
  const before = padTo(pngHeader(1200, 800), 1024)
  const after = padTo(pngHeader(1240, 800), 1024 + 12_698)

  it("describes an added image with dimensions and a hash", () => {
    const description = describeBinary({ path: "art/hero.png", after })
    expect(description.kind).toBe("image")
    expect(description.beforeBytes).toBe(0)
    expect(description.afterBytes).toBe(after.length)
    expect(description.delta).toBe(after.length)
    expect(description.hashBefore).toBeNull()
    expect(description.dimensionsBefore).toBeNull()
    expect(description.dimensionsAfter).toEqual({ width: 1240, height: 800 })
  })

  it("describes a deleted image", () => {
    const description = describeBinary({ path: "art/hero.png", before })
    expect(description.afterBytes).toBe(0)
    expect(description.delta).toBe(-before.length)
    expect(description.hashAfter).toBeNull()
    expect(description.dimensionsAfter).toBeNull()
    expect(description.summary).toContain("removed")
  })

  it("signs the delta for growth, shrink and no change", () => {
    const grown = describeBinary({ path: "a.zip", before: bytes([1, 2]), after: bytes([1, 2, 3, 4]) })
    expect(grown.delta).toBe(2)
    expect(grown.summary).toContain("(+2 bytes)")
    const shrunk = describeBinary({ path: "a.zip", before: bytes([1, 2, 3, 4]), after: bytes([1, 2]) })
    expect(shrunk.delta).toBe(-2)
    expect(shrunk.summary).toContain("(-2 bytes)")
    const same = describeBinary({ path: "a.zip", before: bytes([1, 2]), after: bytes([1, 2]) })
    expect(same.delta).toBe(0)
    expect(same.summary).toContain("(0 bytes)")
  })

  it("hashes both sides with a stable short sha256 prefix", () => {
    const description = describeBinary({
      path: "blob.bin",
      before: bytes(ascii("hello")),
      after: bytes(ascii("hello")),
    })
    expect(description.hashBefore).toBe("2cf24dba5fb0")
    expect(description.hashAfter).toBe("2cf24dba5fb0")
    expect(description.hashBefore).toMatch(/^[0-9a-f]{12}$/)
    const changed = describeBinary({ path: "blob.bin", before: bytes([1]), after: bytes([2]) })
    expect(changed.hashBefore).not.toBe(changed.hashAfter)
  })

  it("hashes empty bytes and reports an empty pair", () => {
    const description = describeBinary({ path: "blob.bin", before: new Uint8Array(), after: new Uint8Array() })
    expect(description.hashBefore).toBe("e3b0c44298fc")
    expect(description.hashAfter).toBe("e3b0c44298fc")
    expect(description.delta).toBe(0)
    expect(description.beforeBytes).toBe(0)
    expect(description.afterBytes).toBe(0)
  })

  it("describes a missing pair without hashes", () => {
    const description = describeBinary({ path: "hero.png" })
    expect(description.kind).toBe("image")
    expect(description.hashBefore).toBeNull()
    expect(description.hashAfter).toBeNull()
    expect(description.delta).toBe(0)
    expect(description.summary).toBe("PNG no content")
  })

  it("uses singular units for one byte", () => {
    const description = describeBinary({ path: "notes.unknownext", after: bytes([0x41]) })
    expect(description.summary).toBe("file 1 byte added")
    const growth = describeBinary({ path: "notes.unknownext", before: bytes([0x41]), after: bytes([0x41, 0x42]) })
    expect(growth.summary).toBe("file 1 byte → 2 bytes (+1 byte)")
  })

  it("summarises a resized PNG with both sizes", () => {
    const description = describeBinary({ path: "art/hero.png", before, after })
    expect(description.summary).toBe("PNG 1200×800 → 1240×800, 1.0 KB → 13.4 KB (+12.4 KB)")
  })

  it("names the concrete format for non-image binaries", () => {
    const zip = describeBinary({ path: "release.zip", before: padTo(bytes([0x50, 0x4b, 0x03, 0x04]), 1024), after: padTo(bytes([0x50, 0x4b, 0x03, 0x04]), 2048) })
    expect(zip.kind).toBe("archive")
    expect(zip.summary).toBe("ZIP 1.0 KB → 2.0 KB (+1.0 KB)")
  })

  it("does not mutate either side", () => {
    const left = padTo(pngHeader(1200, 800), 64)
    const right = padTo(pngHeader(1240, 800), 128)
    const leftBefore = snapshot(left)
    const rightBefore = snapshot(right)
    describeBinary({ path: "art/hero.png", before: left, after: right })
    expect(snapshot(left)).toEqual(leftBefore)
    expect(snapshot(right)).toEqual(rightBefore)
  })
})

describe("binaryNote", () => {
  const before = padTo(pngHeader(1200, 800), 1024)
  const after = padTo(pngHeader(1240, 800), 1024 + 12_698)

  it("writes one status line for a resized image", () => {
    expect(binaryNote(describeBinary({ path: "art/hero.png", before, after }))).toBe(
      "PNG 1200×800 → 1240×800, +12.4 KB",
    )
  })

  it("collapses unchanged dimensions", () => {
    const same = padTo(pngHeader(1200, 800), 1024 + 512)
    expect(binaryNote(describeBinary({ path: "art/hero.png", before, after: same }))).toBe(
      "PNG 1200×800, +512 bytes",
    )
  })

  it("omits dimensions for a non-image and omits the delta when nothing is known", () => {
    const zip = describeBinary({ path: "release.zip", before: padTo(bytes([0x50, 0x4b, 0x03, 0x04]), 1024) })
    expect(binaryNote(zip)).toBe("ZIP -1.0 KB")
    expect(binaryNote(describeBinary({ path: "art/hero.png" }))).toBe("PNG")
  })
})

describe("isProbablyBinary", () => {
  it("finds a NUL in the first eight kilobytes", () => {
    expect(isProbablyBinary(concat([0x00]))).toBe(true)
    expect(isProbablyBinary(concat(ascii("text"), [0x00], ascii("more")))).toBe(true)
    const late = new Uint8Array(8192)
    late[8191] = 0x00
    expect(isProbablyBinary(late)).toBe(true)
  })

  it("ignores a NUL past the first eight kilobytes", () => {
    const late = new Uint8Array(9000)
    late.fill(0x41)
    late[8192] = 0x00
    expect(isProbablyBinary(late)).toBe(false)
  })

  it("treats text and empty input as text", () => {
    expect(isProbablyBinary(bytes(ascii("plain ascii\n")))).toBe(false)
    expect(isProbablyBinary(new Uint8Array())).toBe(false)
  })

  it("does not mutate the buffer", () => {
    const input = concat(ascii("text"), [0x00])
    const before = snapshot(input)
    isProbablyBinary(input)
    expect(snapshot(input)).toEqual(before)
  })
})
