import { For } from "solid-js"
import { C } from "./theme"
import { Span } from "./components"
import { filterHelp, helpRows, helpVisibleRows, helpWindow, type HelpEntry } from "./help-model"

export * from "./help-model"

export function HelpOverlay(props: {
  entries: readonly HelpEntry[]
  width: number
  height: number
  query: string
  cursor?: number
  start?: number
}) {
  const panelWidth = () => Math.max(24, Math.min(72, props.width - 4))
  const panelHeight = () => Math.max(8, Math.min(props.height, 28))
  const panelTop = () => Math.max(1, Math.floor((props.height - panelHeight()) / 2))
  const panelLeft = () => Math.max(1, Math.floor((props.width - panelWidth()) / 2))
  const rows = () => helpRows(filterHelp(props.entries, props.query))
  const window = () => {
    const all = rows()
    const visible = helpVisibleRows(panelHeight())
    const maxStart = Math.max(0, all.length - visible)
    const wanted = props.start ?? helpWindow(all, props.cursor ?? 0, panelHeight()).start
    const start = Math.min(Math.max(0, wanted), maxStart)
    return { start, rows: all.slice(start, start + visible) }
  }
  const keyWidth = () =>
    rows().reduce((width, row) => (row.kind === "entry" ? Math.max(width, row.entry.keys.join(" / ").length) : width), 6)

  return (
    <box
      position="absolute"
      top={panelTop()}
      left={panelLeft()}
      width={panelWidth()}
      height={panelHeight()}
      border
      borderStyle="single"
      borderColor={C.accent}
      backgroundColor={C.panel}
      title={` keys · ${rows().length} actions `}
      flexDirection="column"
    >
      <text wrapMode="none">
        <Span fg={C.accent}>{"> "}</Span>
        <Span fg={C.text}>{props.query}</Span>
        <Span fg={C.accent}>▌</Span>
        <Span fg={C.dim}>{`  ${rows().length} match${rows().length === 1 ? "" : "es"}`}</Span>
      </text>
      <For each={window().rows}>
        {(row) =>
          row.kind === "group" ? (
            <text wrapMode="none">
              <Span fg={C.hunk}>{` ${row.group.toUpperCase()}`}</Span>
            </text>
          ) : (
            <text wrapMode="none">
              <Span fg={C.accent}>{row.entry.keys.join(" / ").padEnd(keyWidth())}</Span>
              <Span fg={C.text}>{`  ${row.entry.label}`}</Span>
            </text>
          )
        }
      </For>
      <text wrapMode="none" fg={C.dim}>
        type to search · j/k scroll · ? or esc close
      </text>
    </box>
  )
}
