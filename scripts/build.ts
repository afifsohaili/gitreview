#!/usr/bin/env bun
import fs from "node:fs"
import path from "node:path"
import type { BunPlugin } from "bun"

export const KNOWN_TARGETS = [
  "bun-darwin-arm64",
  "bun-darwin-x64",
  "bun-linux-arm64",
  "bun-linux-arm64-musl",
  "bun-linux-x64",
  "bun-linux-x64-baseline",
  "bun-linux-x64-musl",
  "bun-windows-arm64",
  "bun-windows-x64",
] as const

export type BuildTarget = (typeof KNOWN_TARGETS)[number]

export type BuildArgs = { ok: true; target: BuildTarget } | { ok: false; error: string }

const TARGET_LIST = KNOWN_TARGETS.join(", ")

const ROOT = path.join(import.meta.dir, "..")
const ENTRY = path.join(ROOT, "bin", "gitreview.ts")

export function hostTarget(platform: string = process.platform, arch: string = process.arch): BuildTarget | null {
  const os = platform === "win32" ? "windows" : platform
  const target = `bun-${os}-${arch}`
  return (KNOWN_TARGETS as readonly string[]).includes(target) ? (target as BuildTarget) : null
}

export function isKnownTarget(value: string): value is BuildTarget {
  return (KNOWN_TARGETS as readonly string[]).includes(value)
}

export function outfileFor(target: string): string {
  return path.join("dist", target.startsWith("bun-windows-") ? "gitreview.exe" : "gitreview")
}

export function parseBuildArgs(
  argv: string[],
  platform: string = process.platform,
  arch: string = process.arch,
): BuildArgs {
  let requested: string | undefined

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === "--target" || arg === "-t") {
      const next = argv[i + 1]
      if (next === undefined || next.startsWith("-")) {
        return { ok: false, error: `--target needs a value; pass one of: ${TARGET_LIST}` }
      }
      requested = next
      i += 1
    } else if (arg.startsWith("--target=")) {
      requested = arg.slice("--target=".length)
      if (requested.length === 0) return { ok: false, error: `--target needs a value; pass one of: ${TARGET_LIST}` }
    } else if (arg.startsWith("-")) {
      return { ok: false, error: `unknown option "${arg}"; pass --target <target>, one of: ${TARGET_LIST}` }
    } else if (requested !== undefined) {
      return { ok: false, error: `unexpected argument "${arg}"; the target is already "${requested}"` }
    } else {
      requested = arg
    }
  }

  if (requested === undefined) {
    const host = hostTarget(platform, arch)
    if (host === null) {
      return { ok: false, error: `no build target for ${platform}-${arch}; pass --target, one of: ${TARGET_LIST}` }
    }
    return { ok: true, target: host }
  }

  if (!isKnownTarget(requested)) {
    return { ok: false, error: `unknown target "${requested}"; pass --target, one of: ${TARGET_LIST}` }
  }

  return { ok: true, target: requested }
}

const READ_VERSION = /export function readVersion\(\): string \{[\s\S]*?\n\}/

export function versionTransform(source: string, version: string): string {
  if (!READ_VERSION.test(source)) {
    throw new Error(
      "scripts/build.ts: src/cli.ts has no readVersion() block to inline; a compiled binary cannot read package.json from /$bunfs, restore the block or update this transform",
    )
  }
  return source.replace(
    READ_VERSION,
    `export function readVersion(): string {\n  return ${JSON.stringify(version)}\n}`,
  )
}

function packageVersion(): string {
  const file = path.join(ROOT, "package.json")
  const pkg = JSON.parse(fs.readFileSync(file, "utf8")) as { version?: unknown }
  if (typeof pkg.version !== "string") {
    throw new Error(`${file} has no string version; add "version" before building`)
  }
  return pkg.version
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const mb = bytes / 1024 / 1024
  return `${mb.toFixed(1)} MB`
}

function versionPlugin(version: string): BunPlugin {
  return {
    name: "gitreview-version",
    setup(build) {
      build.onLoad({ filter: /src[\\/]cli\.ts$/ }, async (args) => {
        const source = await Bun.file(args.path).text()
        return { contents: versionTransform(source, version), loader: "ts" }
      })
    },
  }
}

export async function build(argv: string[]): Promise<number> {
  const parsed = parseBuildArgs(argv)
  if (!parsed.ok) {
    process.stderr.write(`gitreview build: ${parsed.error}\n`)
    return 2
  }

  const target = parsed.target
  const outfile = outfileFor(target)
  const version = packageVersion()

  fs.mkdirSync(path.join(ROOT, "dist"), { recursive: true })
  fs.rmSync(path.join(ROOT, outfile), { force: true })

  const solid = await import("@opentui/solid/bun-plugin")

  const result = await Bun.build({
    entrypoints: [ENTRY],
    compile: {
      target: target as Bun.Build.CompileTarget,
      outfile: path.join(ROOT, outfile),
      autoloadBunfig: false,
    },
    minify: true,
    plugins: [solid.default, versionPlugin(version)],
  })

  if (!result.success) {
    for (const log of result.logs) process.stderr.write(`${log.level}: ${log.message}\n`)
    process.stderr.write(`gitreview build: bun build failed for ${target}; fix the errors above and rerun\n`)
    return 1
  }

  const binary = path.join(ROOT, outfile)
  const size = fs.statSync(binary).size
  process.stdout.write(`gitreview built for ${target}\n`)
  process.stdout.write(`  path    ${outfile}\n`)
  process.stdout.write(`  size    ${formatBytes(size)}\n`)

  if (target !== hostTarget()) {
    process.stdout.write(`  version not run: ${target} is not this host (${hostTarget() ?? `${process.platform}-${process.arch}`})\n`)
    return 0
  }

  const run = Bun.spawnSync([binary, "--version"], { stdout: "pipe", stderr: "pipe" })
  const stdout = run.stdout.toString().trim()
  const stderr = run.stderr.toString().trim()
  if (run.exitCode !== 0) {
    process.stderr.write(`gitreview build: ${outfile} --version exited ${run.exitCode}\n${stderr}\n`)
    process.stderr.write(`  the binary was built but does not answer --version; check bin/gitreview.ts and rerun\n`)
    return 1
  }
  process.stdout.write(`  version ${stdout}\n`)
  return 0
}

if (import.meta.main) {
  process.exit(await build(process.argv.slice(2)))
}
