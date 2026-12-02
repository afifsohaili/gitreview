import { helpEntries } from "./help-model"

export const FOOTER_CONTEXTS = ["browse", "comment", "filter", "search", "picker", "checklist", "palette"] as const

export type FooterContext = (typeof FOOTER_CONTEXTS)[number]

/**
 * The only context table. Labels and keys come from `helpEntries()`, so the
 * footer cannot drift from `?` help or the palette. Six is the ceiling; the
 * width budget drops hints from the tail.
 */
const FOOTER_ACTIONS: Record<FooterContext, readonly string[]> = {
  browse: ["help", "palette", "go-to-file", "filter", "comment", "quit"],
  comment: ["confirm", "dismiss", "cycle-field", "cycle-category"],
  filter: ["confirm", "dismiss", "clear-input"],
  search: ["confirm", "dismiss", "clear-input", "next-match"],
  picker: ["move-down", "move-up", "confirm", "dismiss"],
  checklist: ["move-down", "move-up", "checklist-toggle", "dismiss", "checklist"],
  palette: ["move-down", "move-up", "confirm", "dismiss"],
}

const SEPARATOR = " · "
const READOUT_GAP = "   "

export function footerHints(context: FooterContext, width: number): string[] {
  const budget = Math.max(0, Math.floor(width))
  const byId = new Map(helpEntries().map((entry) => [entry.id, entry]))
  const hints: string[] = []
  let length = 0
  for (const id of FOOTER_ACTIONS[context]) {
    const entry = byId.get(id)
    const key = entry?.keys[0]
    if (!entry || !key) continue
    const hint = `${key} ${entry.label}`
    const next = hints.length === 0 ? hint.length : length + SEPARATOR.length + hint.length
    if (next > budget) continue
    hints.push(hint)
    length = next
  }
  return hints
}

/** Hints plus the optional position readout, both inside one width budget. */
export function footerText(context: FooterContext, width: number, position = ""): string {
  const label = position.slice(0, Math.max(0, Math.floor(width)))
  const reserve = label ? label.length + READOUT_GAP.length : 0
  const line = footerHints(context, Math.max(0, width - reserve)).join(SEPARATOR)
  if (!label) return line
  return line ? `${line}${READOUT_GAP}${label}` : label
}
