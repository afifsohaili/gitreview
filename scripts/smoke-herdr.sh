#!/usr/bin/env bash
# Live TUI smoke test in a Herdr tab. Sends real keys to a real diff.
# Usage: scripts/smoke-herdr.sh [base]   (default HEAD~20, else HEAD~1)
set -euo pipefail

if [ "${HERDR_ENV:-}" != "1" ]; then
  echo "not inside a Herdr pane (HERDR_ENV != 1)" >&2
  exit 2
fi

repo=$(git rev-parse --show-toplevel)
base=${1:-HEAD~20}
git -C "$repo" rev-parse --verify "$base" >/dev/null 2>&1 || base=HEAD~1

label="smoke-$(date +%s)"
created=$(herdr tab create --workspace "$HERDR_WORKSPACE_ID" --label "$label" --cwd "$repo" --no-focus)
tab=$(jq -r '.result.tab.tab_id' <<<"$created")
pane=$(jq -r '.result.root_pane.pane_id' <<<"$created")

cleanup() {
  herdr tab close "$tab" >/dev/null 2>&1 || true
  [ -n "${keymap_tab:-}" ] && herdr tab close "$keymap_tab" >/dev/null 2>&1 || true
  [ -n "${export_dir:-}" ] && rm -rf "$export_dir"
  [ -n "${state_dir:-}" ] && rm -rf "$state_dir"
  [ -n "${keymap_config:-}" ] && rm -f "$keymap_config"
  [ -n "${keymap_state_dir:-}" ] && rm -rf "$keymap_state_dir"
  [ -n "${whitespace_tab:-}" ] && herdr tab close "$whitespace_tab" >/dev/null 2>&1 || true
  [ -n "${whitespace_dir:-}" ] && rm -rf "$whitespace_dir"
  [ -n "${fold_tab:-}" ] && herdr tab close "$fold_tab" >/dev/null 2>&1 || true
  [ -n "${fold_dir:-}" ] && rm -rf "$fold_dir"
  [ -n "${editor_tab:-}" ] && herdr tab close "$editor_tab" >/dev/null 2>&1 || true
  [ -n "${editor_state_dir:-}" ] && rm -rf "$editor_state_dir"
}
trap cleanup EXIT

screen() { herdr pane read "$pane" --source visible --lines 60 --format text; }
fail() {
  echo "FAIL: $1" >&2
  echo "--- screen ---" >&2
  screen | tail -40 >&2
  exit 1
}
expect() {
  herdr pane wait-output "$pane" --match "$1" --source visible --timeout 4000 >/dev/null 2>&1 \
    || fail "$2 (missing: $1)"
  echo "ok: $2"
}
send() { herdr pane send-keys "$pane" "$@"; sleep 0.35; }
type_text() { herdr pane send-text "$pane" "$1"; sleep 0.25; }

export_dir=$(mktemp -d)
state_dir=$(mktemp -d)
herdr pane run "$pane" "clear; GITREVIEW_STATE_DIR=$state_dir GITREVIEW_EXPORT_DIR=$export_dir bun run bin/gitreview.ts $base" >/dev/null
herdr pane wait-output "$pane" --match "target" --source visible --timeout 30000 >/dev/null \
  || fail "the TUI never painted its footer"

expect "files ·" "first frame and footer"
expect "budget" "review budget is in the footer"
screen | grep -qE "min left|done" || fail "the playlist finish estimate is missing"
echo "ok: playlist finish estimate"

send R
expect "reloaded" "R reloads the diff through the stream"
screen | grep -q "(fallback)" && fail "the streamed reload fell back to loadDiff"
echo "ok: the reload used the stream, not the fallback"

send X
screen | grep -qE "without tests|has a test change" || fail "X does not report test gaps"
echo "ok: X reports test gaps"

before=$(screen | grep -oE 'files · [0-9]+/[0-9]+' | head -1)
send j j j
after=$(screen | grep -oE 'files · [0-9]+/[0-9]+' | head -1)
[ "$before" != "$after" ] || fail "j did not move the cursor ($before)"
echo "ok: j moves ($before -> $after)"

send G
screen | grep -qE 'files · [0-9]+/[0-9]+' || fail "G broke the footer"
send g g
expect "files ·" "gg returns to the first row"

pos() { screen | grep -oE 'files · [0-9]+/[0-9]+' | head -1 | sed -E 's|files · ([0-9]+)/.*|\1|'; }
start=$(pos)
send ctrl+p
screen | grep -qE 'files · 1/' || fail "ctrl+p did not go to the previous file"
echo "ok: ctrl+p goes to the previous file"

send 5 j
five=$(pos)
[ $((five - start)) -eq 5 ] || fail "5j moved $((five - start)) rows, expected 5"
echo "ok: 5j moves by a count"

send Q
send a
expect "recording @a" "Q a starts recording macro a"
send j j
send Q
expect "recorded @a (2 keys" "Q stops recording and reports the key count"
send g g
replay_start=$(pos)
herdr pane send-text "$pane" "@"
sleep 0.3
herdr pane send-keys "$pane" a
sleep 0.4
expect "played @a (2 keys)" "replaying @a reports its key count"
replayed=$(pos)
[ $((replayed - replay_start)) -eq 2 ] || fail "@a replayed $((replayed - replay_start)) rows, expected 2"
echo "ok: @a replays j j"

send V
expect "select " "V starts a range"
send j
send y
expect "yanked " "y yanks the selected range"
screen | grep -qE 'copied [0-9]+ B' || fail "y does not report the copied byte count"
echo "ok: y reports the copied byte count"

send Y
expect "yanked file " "Y yanks the file path"
screen | grep -qE 'copied [0-9]+ B' || fail "Y does not report the copied byte count"
echo "ok: Y reports the copied byte count"

send ctrl+s
expect "side by side" "ctrl+s splits the diff"
send ctrl+s
expect "unified" "ctrl+s returns to unified"

send W
expect "wrap on" "W turns wrapping on"
send W
expect "wrap off" "W turns wrapping off"

send ctrl+o
expect "go to file" "ctrl+o opens the file picker"
send escape

send Z
expect "focus " "Z turns focus mode on"
expect "· hunk " "the focus header names the hunk"
send ]
send h
screen | grep -qE "focus [0-9]+/[0-9]+|every hunk in this file is seen" || fail "]h does not step to another hunk"
echo "ok: ]h steps hunks"
send [
send h
screen | grep -qE "focus [0-9]+/[0-9]+|every hunk in this file is seen" || fail "[h does not step back"
echo "ok: [h steps back"

send F
type_text "budget"
send return
expect "matches" "F search still works in focus mode"
send n
expect "focus " "focus follows a search jump"

send Z
expect "focus off" "Z turns focus mode off"

send c
expect "comment" "c opens the composer"
type_text "smoke note"
send return
expect "comment queued" "enter saves a comment"
send j d d
expect "comment removed" "dd deletes the comment under the cursor"

send c
expect "comment" "c opens the composer over the next line"
type_text "range note"
send return
expect "comment queued" "enter saves the range comment"
send V
expect "select " "V starts a range over the comment"
send j
send d
expect "deleted 1 comment" "visual d deletes the comment in the range"

send t
expect "review budget" "t opens the budget panel"
send escape

send ctrl+x
expect "review" "ctrl+x opens the checklist"
send escape

send F
type_text "budget"
send return
expect "matches" "F finds text in the diff"
send n
expect "files ·" "n jumps to the next match"

send H
expect "syntax off" "H toggles syntax highlighting"

send B
expect "blame" "B shows the blame gutter"
send B
expect "blame off" "B hides the blame gutter"

send ctrl+q
expect "quickfix ·" "ctrl+q opens the quickfix list"
send escape

herdr pane send-text "$pane" "?"
sleep 0.4
expect "keys ·" "? opens the help overlay"
send escape

herdr pane send-text "$pane" ":"
sleep 0.4
expect "commands ·" ": opens the command palette"
type_text "budget"
send return
expect "review budget" "the palette runs a command"
send escape

send E
expect "wrote review-" "E exports the review"

send m a
expect "mark a" "m a sets a mark"
send j j j
herdr pane send-text "$pane" "'"
sleep 0.3
herdr pane send-keys "$pane" a
sleep 0.4
expect "files ·" "'a jumps to the mark"

herdr pane send-text "$pane" ":"
sleep 0.4
type_text "memory"
send return
expect "memory" "the palette reports the memory budget"
send escape

herdr pane send-text "$pane" ":"
sleep 0.4
type_text 'filter ts$'
send return
expect 'filter /ts$/' ":filter applies a path regex from the command line"

herdr pane send-text "$pane" ":"
sleep 0.4
type_text "theme light"
send return
expect "theme light" ":theme light applies the palette"

send g
send h
expect "history ·" "g h opens the file history overlay"
expect "enter read the commit" "the history overlay lists its keys"
send escape

send O
expect "outline on" "O opens the outline column"
[ "$(screen | grep -o "outline" | wc -l | tr -d ' ')" -ge 2 ] || fail "the outline column has no title"
echo "ok: the outline column is titled"
send return
expect "outline 1/" "enter jumps to the nearest hunk"
send O
expect "outline off" "O closes the outline column"

herdr pane send-text "$pane" ":"
sleep 0.4
type_text "commits"
send return
expect "commits ·" ":commits opens the commit list"
expect "enter reads the commit" "the commit overlay lists its keys"
sleep 0.4
send return
expect "commit " "enter loads one commit as the review set"
expect "esc back to the branch diff" "the commit view says how to leave"
send escape
expect "back to the branch diff" "esc returns to the branch diff"

binary=$(git -C "$repo" diff --numstat "$base" 2>/dev/null | awk '$1 == "-" && $2 == "-" { print $3; exit }')
if [ -n "$binary" ]; then
  herdr pane send-text "$pane" ":"
  sleep 0.4
  type_text "filter ."
  send return
  herdr pane send-text "$pane" ":"
  sleep 0.4
  type_text "open $binary"
  send return
  screen | grep -qE "PNG|JPEG|GIF|WEBP|binary|B, |KB|MB" || fail "the binary header does not carry its metadata note"
  echo "ok: the binary header carries its metadata note ($binary)"
else
  echo "skip: no binary file in $base..working tree, metadata note not shown"
fi

main_pane=$pane

whitespace_dir=$(mktemp -d)
whitespace_repo="$whitespace_dir/repo"
mkdir -p "$whitespace_repo"
git -C "$whitespace_repo" init -q
printf 'base\n' > "$whitespace_repo/file.ts"
git -C "$whitespace_repo" add file.ts
git -C "$whitespace_repo" -c user.email=smoke@example.com -c user.name=smoke commit -qm base
printf 'base\n\tindented\nspaced  \n' > "$whitespace_repo/file.ts"
whitespace_state_dir=$(mktemp -d)
whitespace_label="smoke-whitespace-$(date +%s)"
whitespace_created=$(herdr tab create --workspace "$HERDR_WORKSPACE_ID" --label "$whitespace_label" --cwd "$whitespace_repo" --no-focus)
whitespace_tab=$(jq -r '.result.tab.tab_id' <<<"$whitespace_created")
pane=$(jq -r '.result.root_pane.pane_id' <<<"$whitespace_created")
herdr pane run "$pane" "clear; GITREVIEW_STATE_DIR=$whitespace_state_dir bun run $repo/bin/gitreview.ts HEAD" >/dev/null
herdr pane wait-output "$pane" --match "target" --source visible --timeout 30000 >/dev/null \
  || fail "the whitespace pane never painted its footer"
expect "files ·" "the whitespace pane paints"
herdr pane send-text "$pane" ":"
sleep 0.4
type_text "whitespace all"
send return
expect "whitespace all" ":whitespace all sets the mode"
screen | grep "indented" | grep -qE "→|>" || fail "the tab is not drawn as a mark on an indented line"
echo "ok: the tab is drawn as a mark"
screen | grep -qE "spaced[·.]" || fail "trailing spaces are not drawn"
echo "ok: trailing spaces are drawn"
pane=$main_pane

fold_dir=$(mktemp -d)
fold_repo="$fold_dir/repo"
mkdir -p "$fold_repo"
git -C "$fold_repo" init -q
for n in $(seq -w 1 30); do printf 'line %s\n' "$n"; done > "$fold_repo/long.ts"
git -C "$fold_repo" add long.ts
git -C "$fold_repo" -c user.email=smoke@example.com -c user.name=smoke commit -qm base
{
  printf 'line one\n'
  for n in $(seq -w 2 30); do printf 'line %s\n' "$n"; done
} > "$fold_repo/long.ts"
fold_state_dir=$(mktemp -d)
fold_label="smoke-fold-$(date +%s)"
fold_created=$(herdr tab create --workspace "$HERDR_WORKSPACE_ID" --label "$fold_label" --cwd "$fold_repo" --no-focus)
fold_tab=$(jq -r '.result.tab.tab_id' <<<"$fold_created")
pane=$(jq -r '.result.root_pane.pane_id' <<<"$fold_created")
herdr pane run "$pane" "clear; GITREVIEW_EDITOR=/usr/bin/true GITREVIEW_STATE_DIR=$fold_state_dir bun run $repo/bin/gitreview.ts HEAD" >/dev/null
herdr pane wait-output "$pane" --match "target" --source visible --timeout 30000 >/dev/null \
  || fail "the fold pane never painted its footer"
expect "files ·" "the fold pane paints"
screen | grep -qE '[0-9]+ hidden line' || fail "the unchanged run is not drawn as a fold row"
echo "ok: a long unchanged run is one fold row"

send g g
send j j j j j j
send z a
expect "fold opened" "za on a fold row opens that fold"
screen | grep -q "line 07" || fail "za did not reveal the hidden lines"
echo "ok: za reveals the hidden lines"

send z c
expect "folds cleared" "zc clears the current file's folds"
screen | grep -qE '[0-9]+ hidden line' || fail "zc did not collapse the fold again"
echo "ok: zc restores the fold row"

send g
send e
expect "nothing to open on this line" "g e on a fold row says there is nothing to open"

send F
type_text "line 07"
send return
expect "matches" "F finds a line hidden by a fold"
send n
expect "long.ts:7" "search jumps to the line hidden by a fold"
screen | grep -q "line 07" || fail "the search jump did not open the fold hiding the match"
echo "ok: search opens the fold hiding the match"
pane=$main_pane

editor_state_dir=$(mktemp -d)
editor_label="smoke-editor-$(date +%s)"
editor_created=$(herdr tab create --workspace "$HERDR_WORKSPACE_ID" --label "$editor_label" --cwd "$repo" --no-focus)
editor_tab=$(jq -r '.result.tab.tab_id' <<<"$editor_created")
pane=$(jq -r '.result.root_pane.pane_id' <<<"$editor_created")
herdr pane run "$pane" "clear; GITREVIEW_EDITOR=/usr/bin/true GITREVIEW_STATE_DIR=$editor_state_dir bun run bin/gitreview.ts $base" >/dev/null
herdr pane wait-output "$pane" --match "target" --source visible --timeout 30000 >/dev/null \
  || fail "the editor pane never painted its footer"
expect "files ·" "the editor pane paints"
send j
send j
send g
send e
herdr pane wait-output "$pane" --match "editor exited" --source visible --timeout 20000 >/dev/null \
  || fail "g e did not report the editor exit"
echo "ok: g e reports editor exited"
expect "files ·" "the footer still paints after the editor exits"
editor_before=$(pos)
send j
editor_after=$(pos)
[ "$editor_before" != "$editor_after" ] || fail "the TUI stopped responding after the editor exited"
echo "ok: keys still move after the editor exits"
pane=$main_pane

keymap_config=$(mktemp)
printf '%s' '{"keymap":{"move-down":["n"]}}' > "$keymap_config"
keymap_state_dir=$(mktemp -d)
keymap_label="smoke-keymap-$(date +%s)"
keymap_created=$(herdr tab create --workspace "$HERDR_WORKSPACE_ID" --label "$keymap_label" --cwd "$repo" --no-focus)
keymap_tab=$(jq -r '.result.tab.tab_id' <<<"$keymap_created")
pane=$(jq -r '.result.root_pane.pane_id' <<<"$keymap_created")
herdr pane run "$pane" "clear; GITREVIEW_CONFIG=$keymap_config GITREVIEW_STATE_DIR=$keymap_state_dir bun run bin/gitreview.ts $base" >/dev/null
herdr pane wait-output "$pane" --match "target" --source visible --timeout 30000 >/dev/null \
  || fail "the keymap pane never painted its footer"
expect "files ·" "the keymap pane paints"
keymap_before=$(pos)
send n
keymap_after=$(pos)
[ "$keymap_before" != "$keymap_after" ] || fail "n did not move the cursor with a custom keymap ($keymap_before)"
echo "ok: a custom keymap moves down on n"
pane=$main_pane

send q
for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 0.2
  if herdr pane process-info --pane "$pane" | grep -q '"-zsh"'; then
    echo "ok: q quits to the shell"
    echo "smoke passed"
    exit 0
  fi
done
fail "q did not quit the TUI"
