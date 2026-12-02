import { C } from "./theme"
import { Span } from "./components"

/**
 * The visual-mode footer: where the range points, whether a comment is being
 * written as a suggestion, and the keys that act on it. Presentational only;
 * the app owns the state and the wording.
 */
export function SelectionBar(props: {
  loc: string
  hint: string
  error?: string
  suggestion?: boolean
}) {
  return (
    <text wrapMode="none">
      <Span fg={C.accent}>{props.suggestion ? "✎ " : "▐ "}</Span>
      <Span fg={C.text}>{props.loc}</Span>
      <Span fg={props.error ? C.error : C.dim}>{`  ${props.error || props.hint}`}</Span>
    </text>
  )
}
