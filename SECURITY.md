# Security

## Supported versions

The latest `0.1.x` release. There is no LTS branch yet.

## Reporting a vulnerability

Email **afifnajib@gmail.com** with the version, a reproduction, and what an
attacker gains. Do not open a public issue for a live vulnerability. You will get
an acknowledgement within a few days.

## Threat model

`gitreview` treats the diff as untrusted input. A branch can contain escape
sequences, huge lines, odd paths and secret-shaped strings, and the tool may
forward review text to a local AI agent.

What the tool does:

- strips C0/C1 control characters and CSI/OSC/DCS sequences from every diff line
  and hunk header before rendering (`src/safety.ts`);
- rejects absolute paths, `..` traversal, NUL and control characters in paths;
- redacts secret-shaped strings (provider tokens, private-key blocks, bearer
  tokens, `password=`/`token=`/`secret=` assignments) before a prompt leaves the
  process, and reports that it redacted;
- never retries a prompt when delivery is unknown, so a review cannot be posted
  twice by accident;
- writes state and cache outside the repository, with atomic replacement and a
  lock;
- makes no network call of its own except to the local opencode server, `gh`, or
  `glab` that you configured;
- has no telemetry, no analytics endpoint and no auto-update.

What it does not do:

- it is not a sandbox: `g e` and `$EDITOR` run a program you chose, with your
  permissions;
- it cannot prove a string is not a secret; redaction is pattern-based, so a
  determined exfiltration in prose is out of scope;
- it does not validate the agent's reply or the review it posts to GitHub/GitLab;
- it trusts the local opencode/gh/glab binaries.

## Hardening

- Set `GITREVIEW_EDITOR` to a known binary if `$EDITOR` is not trustworthy in the
  environment you launch from.
- Run against a branch you fetched, not one you authored, before sending a
  review to an agent.
- Keep `OPENCODE_PASSWORD` and provider keys in the environment, never in the
  repo. The config loader does not read secrets.

## Dependencies

Three runtime dependencies: `@opentui/core`, `@opentui/solid`, `solid-js`. Run
`bun update` and `bun test` after a bump; CI runs the full gate on every push.
