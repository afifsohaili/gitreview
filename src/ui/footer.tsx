import { Show } from "solid-js"
import { C } from "./theme"
import { Span } from "./components"
import { footerHints, type FooterContext } from "./footer-model"

export * from "./footer-model"

const READOUT_GAP = "   "

export function Footer(props: { context: FooterContext; width: number; position?: string }) {
  const label = () => (props.position ?? "").slice(0, Math.max(0, Math.floor(props.width)))
  const reserve = () => (label() ? label().length + READOUT_GAP.length : 0)
  const line = () => footerHints(props.context, Math.max(0, props.width - reserve())).join(" · ")
  return (
    <text wrapMode="none">
      <Span fg={C.dim}>{line()}</Span>
      <Show when={label()}>
        <Span fg={C.muted}>{`${READOUT_GAP}${label()}`}</Span>
      </Show>
    </text>
  )
}
