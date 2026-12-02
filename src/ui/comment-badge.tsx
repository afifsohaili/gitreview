import type { Category, Severity } from "../comments"
import { severityColor, severityMark } from "../comments"
import { C } from "./theme"
import { Span } from "./components"

export function CommentBadge(props: { severity?: Severity; category?: Category; note: string }) {
  return (
    <text wrapMode="none">
      <Span fg={severityColor(props.severity)}>{severityMark(props.severity)} </Span>
      <Span fg={C.text}>{props.note}</Span>
    </text>
  )
}
