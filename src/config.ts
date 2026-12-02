import fs from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { KeymapError, defaultKeymap, loadKeymap, type Keymap } from "./ui/keys"

export type Theme = "dark" | "light"

/** The keys a config file may set. Every key is optional. */
export type ConfigFile = {
  base?: string
  context?: number
  exclude?: string[]
  untracked?: boolean
  staged?: boolean
  mergeBase?: boolean
  since?: string
  color?: boolean
  theme?: Theme
  keymap?: Record<string, string[]>
  counts?: boolean
  tickets?: unknown
}

export type ResolvedConfig = {
  base?: string
  context: number
  pathspecs: string[]
  untracked: boolean
  staged: boolean
  mergeBase: boolean
  since?: string
  color: boolean
  theme: Theme
  keymap: Keymap
  counts: boolean
  tickets?: unknown
}

/** The slice of parsed argv that can override a config file. */
export type CliOverrides = {
  base?: string
  context?: number
  pathspecs?: string[]
  untracked?: boolean
  staged?: boolean
  mergeBase?: boolean
  since?: string
  color?: boolean
  theme?: Theme
}

export type LoadedConfig = {
  path: string | null
  values: ConfigFile
  warnings: string[]
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ConfigError"
  }
}

export const DEFAULT_CONFIG: ResolvedConfig = {
  context: 12,
  pathspecs: [],
  untracked: true,
  staged: false,
  mergeBase: false,
  color: true,
  theme: "dark",
  keymap: defaultKeymap(),
  counts: true,
}

function defaultPath(): string {
  return join(process.env.HOME ?? homedir(), ".config", "gitreview", "config.json")
}

function badValue(path: string, key: string, expectation: string, value: unknown): ConfigError {
  return new ConfigError(
    `config ${path}: "${key}" ${expectation}, got ${JSON.stringify(value)}; fix the value or remove the key`,
  )
}

function requireString(path: string, key: string, value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw badValue(path, key, "must be a non-empty string", value)
  }
  return value
}

function requireBoolean(path: string, key: string, value: unknown): boolean {
  if (typeof value !== "boolean") throw badValue(path, key, "must be true or false", value)
  return value
}

function requireContext(path: string, key: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw badValue(path, key, "must be a whole number of lines, 0 or more", value)
  }
  return value
}

function requireStringArray(path: string, key: string, value: unknown): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || entry.length === 0)) {
    throw badValue(path, key, "must be an array of non-empty strings", value)
  }
  return value as string[]
}

function requireTheme(path: string, key: string, value: unknown): Theme {
  if (value !== "dark" && value !== "light") throw badValue(path, key, 'must be "dark" or "light"', value)
  return value
}

function requireKeymap(
  path: string,
  key: string,
  value: unknown,
  warnings: string[],
): Record<string, string[]> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw badValue(path, key, 'must be an object of action id to key list, like { "move-down": ["j"] }', value)
  }
  try {
    const loaded = loadKeymap(value)
    for (const warning of loaded.warnings) warnings.push(`config ${path}: ${warning}`)
  } catch (error) {
    if (error instanceof KeymapError) throw new ConfigError(`config ${path}: ${error.message}`)
    throw error
  }
  return value as Record<string, string[]>
}

function readValues(path: string, data: Record<string, unknown>): { values: ConfigFile; warnings: string[] } {
  const values: ConfigFile = {}
  const warnings: string[] = []
  for (const [key, value] of Object.entries(data)) {
    switch (key) {
      case "base":
        values.base = requireString(path, key, value)
        break
      case "context":
        values.context = requireContext(path, key, value)
        break
      case "exclude":
        values.exclude = requireStringArray(path, key, value)
        break
      case "untracked":
        values.untracked = requireBoolean(path, key, value)
        break
      case "staged":
        values.staged = requireBoolean(path, key, value)
        break
      case "mergeBase":
        values.mergeBase = requireBoolean(path, key, value)
        break
      case "since":
        values.since = requireString(path, key, value)
        break
      case "color":
        values.color = requireBoolean(path, key, value)
        break
      case "theme":
        values.theme = requireTheme(path, key, value)
        break
      case "keymap":
        values.keymap = requireKeymap(path, key, value, warnings)
        break
      case "counts":
        values.counts = requireBoolean(path, key, value)
        break
      default:
        warnings.push(`config ${path}: unknown key "${key}" was ignored; update gitreview or remove it`)
    }
  }
  return { values, warnings }
}

export function loadConfig(path?: string): LoadedConfig {
  const requested = path ?? process.env.GITREVIEW_CONFIG
  const target = requested ?? defaultPath()

  let raw: string
  try {
    raw = fs.readFileSync(target, "utf8")
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === "ENOENT" && requested === undefined) {
      return { path: null, values: {}, warnings: [] }
    }
    throw new ConfigError(
      `cannot read config ${target}; check the path or unset GITREVIEW_CONFIG (${(error as Error).message})`,
    )
  }

  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch (error) {
    throw new ConfigError(`config ${target} is not valid JSON; fix the file (${(error as Error).message})`)
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new ConfigError(`config ${target} must be a JSON object; rewrite it as { "context": 8 }`)
  }

  const { values, warnings } = readValues(target, data as Record<string, unknown>)
  return { path: target, values, warnings }
}

export function toPathspecs(exclude: string[]): string[] {
  return exclude.map((entry) => (entry.startsWith(":") ? entry : `:!${entry}`))
}

function resolvePathspecs(cli: CliOverrides, file: ConfigFile): string[] {
  if (cli.pathspecs !== undefined && cli.pathspecs.length > 0) return cli.pathspecs
  if (file.exclude !== undefined && file.exclude.length > 0) return toPathspecs(file.exclude)
  return DEFAULT_CONFIG.pathspecs
}

function resolveKeymap(file: ConfigFile): Keymap {
  if (file.keymap === undefined) return defaultKeymap()
  try {
    return loadKeymap(file.keymap).keymap
  } catch (error) {
    if (error instanceof KeymapError) {
      throw new ConfigError(`config "keymap" is invalid: ${error.message}`)
    }
    throw error
  }
}

export function resolveConfig(cli: CliOverrides, file: ConfigFile): ResolvedConfig {
  const base = cli.base ?? file.base
  const since = cli.since ?? file.since
  return {
    ...(base !== undefined ? { base } : {}),
    context: cli.context ?? file.context ?? DEFAULT_CONFIG.context,
    pathspecs: resolvePathspecs(cli, file),
    untracked: cli.untracked ?? file.untracked ?? DEFAULT_CONFIG.untracked,
    staged: cli.staged || (file.staged ?? DEFAULT_CONFIG.staged),
    mergeBase: cli.mergeBase || (file.mergeBase ?? DEFAULT_CONFIG.mergeBase),
    ...(since !== undefined ? { since } : {}),
    color: cli.color ?? file.color ?? DEFAULT_CONFIG.color,
    theme: cli.theme ?? file.theme ?? DEFAULT_CONFIG.theme,
    keymap: resolveKeymap(file),
    counts: file.counts ?? DEFAULT_CONFIG.counts,
    ...(file.tickets !== undefined ? { tickets: file.tickets } : {}),
  }
}
