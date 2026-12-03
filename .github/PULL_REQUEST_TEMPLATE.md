## What changed

<!-- One paragraph. What does the reviewer do differently after this? -->

## Why

<!-- The request or issue this answers. Link it. -->

## Tests

- Red step (paste the failing output before the change):

```
```

- Green step:

```
```

- Gates run:
  - [ ] `bun run verify`
  - [ ] `bun run smoke` (if the TUI changed)
  - [ ] `bun run scripts/gen-keymap.ts --check` (if a key changed)

## Not verified

<!-- Name what you could not test: a real editor, a live PR, a terminal. -->

## Checklist

- [ ] One purpose per commit; conventional commit subject
- [ ] Tests land with the code
- [ ] No secrets, `.env` files or unrelated WIP
- [ ] Docs updated when behaviour or keys changed
