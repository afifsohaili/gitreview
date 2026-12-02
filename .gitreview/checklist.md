## Correctness
- [ ] New branches handle null, empty and off-by-one input
- [ ] Errors are surfaced, never swallowed

## Security
- [ ] Untrusted input is validated at the boundary
- [ ] No secret, token or credential is logged or committed

## Performance
- [ ] No work over all files or lines runs per keystroke
- [ ] Large input is bounded by a budget or a cap

## Tests
- [ ] Each new behaviour has a test that fails without it
- [ ] The sad path has a case: empty, missing or malformed

## Readability
- [ ] Names use the glossary, not a new synonym
- [ ] The change is removable without touching call sites
