export type Run = { text: string; changed: boolean }

const TOKEN = /\s+|[^\s]+/g

function tokens(value: string): string[] {
  return value.match(TOKEN) ?? []
}

/**
 * Word-level runs for a removed/added pair: the shared head and tail stay plain,
 * everything between them is the change. Char ranges would jitter inside
 * identifiers, so the unit is a word or a whitespace run.
 */
export function changeRuns(before: string, after: string): [Run[], Run[]] {
  if (!before && !after) return [[], []]

  const a = tokens(before)
  const b = tokens(after)

  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++

  let tail = 0
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail++
  }

  const build = (list: string[]): Run[] => {
    const runs: Run[] = []
    const push = (text: string, changed: boolean) => {
      if (!text) return
      const last = runs[runs.length - 1]
      if (last && last.changed === changed) last.text += text
      else runs.push({ text, changed })
    }
    for (let i = 0; i < list.length; i++) push(list[i], i >= head && i < list.length - tail)
    return runs
  }

  return [build(a), build(b)]
}
