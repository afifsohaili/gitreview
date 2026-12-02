import { For, Show } from "solid-js"
import { CHECKLIST_PATH, checklistProgress, groupLabel, type ChecklistItem } from "../review/checklist"
import { C } from "./theme"
import { Span } from "./components"

export type ChecklistPanelProps = {
  items: ChecklistItem[]
  selected: number
  width: number
}

type ChecklistRow = { item: ChecklistItem; index: number }
type ChecklistGroup = { name: string; rows: ChecklistRow[] }

function groupRows(items: ChecklistItem[]): ChecklistGroup[] {
  const groups: ChecklistGroup[] = []
  items.forEach((item, index) => {
    const name = groupLabel(item.group)
    const last = groups[groups.length - 1]
    if (last && last.name === name) last.rows.push({ item, index })
    else groups.push({ name, rows: [{ item, index }] })
  })
  return groups
}

export function ChecklistPanel(props: ChecklistPanelProps) {
  const progress = () => checklistProgress(props.items)
  const height = () => Math.min(24, Math.max(8, props.items.length + groupRows(props.items).length + 4))

  return (
    <box
      position="absolute"
      bottom={3}
      left={Math.floor(props.width / 4)}
      right={Math.floor(props.width / 4)}
      height={height()}
      border
      borderStyle="single"
      borderColor={C.accent}
      backgroundColor={C.panel}
      title={` review checklist · ${progress().done}/${progress().total} · ${progress().percent}% `}
      flexDirection="column"
    >
      <Show
        when={props.items.length > 0}
        fallback={<text fg={C.muted}>no checklist items; add some to {CHECKLIST_PATH}</text>}
      >
        <For each={groupRows(props.items)}>
          {(group) => (
            <box flexDirection="column">
              <text wrapMode="none">
                <Span fg={C.hunk}>{group.name}</Span>
              </text>
              <For each={group.rows}>
                {(row) => (
                  <text wrapMode="none" bg={row.index === props.selected ? C.selected : undefined}>
                    <Span fg={row.index === props.selected ? C.accent : C.dim}>
                      {row.index === props.selected ? "▸ " : "  "}
                    </Span>
                    <Span fg={row.item.checked ? C.add : C.dim}>{row.item.checked ? "[x] " : "[ ] "}</Span>
                    <Span fg={row.item.checked ? C.reviewed : row.index === props.selected ? C.text : C.muted}>
                      {row.item.text}
                    </Span>
                  </text>
                )}
              </For>
            </box>
          )}
        </For>
      </Show>
      <text wrapMode="none" fg={C.dim}>
        j/k move · x toggle · ctrl+x close
      </text>
    </box>
  )
}
