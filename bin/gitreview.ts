#!/usr/bin/env bun
import { ensureSolidTransformPlugin } from "@opentui/solid/bun-plugin"

// JSX in this package is Solid; register the transform before any .tsx loads.
ensureSolidTransformPlugin()

const { main } = await import("../src/main.tsx")
const code = await main(process.argv.slice(2))
if (code !== 0) process.exit(code)
