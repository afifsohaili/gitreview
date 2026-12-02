import { rankFiles } from "../fuzzy"

export type Command = { id: string; label: string; keys: string }

export type RankedCommand = { command: Command; score: number; indices: number[] }

/**
 * Fuzzy ranking on `label + keys`, reusing the file picker so `:` feels like
 * `ctrl+p`. Duplicate targets keep their given order; the result is capped.
 */
export function rankCommands(query: string, commands: readonly Command[], limit = 20): RankedCommand[] {
  const targets = commands.map((command) => `${command.label} ${command.keys}`.trim())
  const buckets = new Map<string, number[]>()
  for (let index = 0; index < targets.length; index++) {
    const bucket = buckets.get(targets[index])
    if (bucket) bucket.push(index)
    else buckets.set(targets[index], [index])
  }
  const ranked = rankFiles(query, [...targets], Math.max(0, Math.floor(limit)))
  const out: RankedCommand[] = []
  for (const hit of ranked) {
    const index = buckets.get(hit.path)?.shift()
    if (index === undefined) continue
    out.push({ command: commands[index], score: hit.score, indices: hit.indices })
  }
  return out
}

export function clampPaletteCursor(cursor: number, count: number): number {
  if (count <= 0 || !Number.isFinite(cursor)) return 0
  return Math.min(Math.max(0, Math.trunc(cursor)), count - 1)
}

export function movePaletteCursor(cursor: number, delta: number, count: number): number {
  return clampPaletteCursor(cursor + delta, count)
}

export function paletteStart(cursor: number, height: number, count: number): number {
  if (count <= 0) return 0
  const visible = Math.max(1, Math.trunc(height) || 1)
  const safe = clampPaletteCursor(cursor, count)
  return Math.min(Math.max(0, safe - visible + 1), Math.max(0, count - visible))
}
