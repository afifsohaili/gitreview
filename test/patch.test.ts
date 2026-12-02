import { describe, expect, it } from "bun:test"
import { parsePatch } from "../src/patch"

const MODIFIED = `diff --git a/src/a.ts b/src/a.ts
index 1234567..89abcde 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,4 +1,4 @@
 const a = 1
-const b = 1
+const b = 2
 const c = 3
 const d = 4
@@ -20,2 +20,3 @@ export function run() {
   return 1
+  // added
 }
`

const ADDED = `diff --git a/prisma/migration.sql b/prisma/migration.sql
new file mode 100644
index 0000000..0defd55
--- /dev/null
+++ b/prisma/migration.sql
@@ -0,0 +1,2 @@
+ALTER TABLE "x" ADD COLUMN "y" TEXT;
+SELECT 1;
`

const DELETED = `diff --git a/old.ts b/old.ts
deleted file mode 100644
index 89abcde..0000000
--- a/old.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-gone
-also gone
`

const RENAMED = `diff --git a/before.ts b/after.ts
similarity index 90%
rename from before.ts
rename to after.ts
index 1234567..89abcde 100644
--- a/before.ts
+++ b/after.ts
@@ -1,2 +1,2 @@
 keep
-old
+new
`

const BINARY = `diff --git a/logo.png b/logo.png
index 1234567..89abcde 100644
Binary files a/logo.png and b/logo.png differ
`

const QUOTED = `diff --git "a/dir with space/x.ts" "b/dir with space/x.ts"
index 1234567..89abcde 100644
--- "a/dir with space/x.ts"
+++ "b/dir with space/x.ts"
@@ -1 +1 @@
-one
+two
`

describe("parsePatch", () => {
  it("splits a multi-hunk modify and numbers both sides", () => {
    const [file] = parsePatch(MODIFIED)
    expect(file.path).toBe("src/a.ts")
    expect(file.status).toBe("modified")
    expect(file.hunks).toHaveLength(2)
    expect(file.additions).toBe(2)
    expect(file.deletions).toBe(1)

    const first = file.hunks[0].lines
    expect(first[0]).toEqual({ kind: "context", text: "const a = 1", oldNo: 1, newNo: 1 })
    expect(first[1]).toEqual({ kind: "del", text: "const b = 1", oldNo: 2, newNo: null })
    expect(first[2]).toEqual({ kind: "add", text: "const b = 2", oldNo: null, newNo: 2 })
    expect(first[3]).toEqual({ kind: "context", text: "const c = 3", oldNo: 3, newNo: 3 })

    const second = file.hunks[1].lines
    expect(second[1]).toEqual({ kind: "add", text: "  // added", oldNo: null, newNo: 21 })
  })

  it("reads a new file from /dev/null", () => {
    const [file] = parsePatch(ADDED)
    expect(file.path).toBe("prisma/migration.sql")
    expect(file.status).toBe("added")
    expect(file.additions).toBe(2)
    expect(file.deletions).toBe(0)
    expect(file.hunks[0].lines[0].newNo).toBe(1)
  })

  it("reads a deleted file and keeps the old side only", () => {
    const [file] = parsePatch(DELETED)
    expect(file.status).toBe("deleted")
    expect(file.deletions).toBe(2)
    expect(file.hunks[0].lines.every((line) => line.newNo === null)).toBe(true)
  })

  it("takes the new path of a rename and keeps the old one", () => {
    const [file] = parsePatch(RENAMED)
    expect(file.status).toBe("renamed")
    expect(file.path).toBe("after.ts")
    expect(file.oldPath).toBe("before.ts")
  })

  it("marks binary files without inventing hunks", () => {
    const [file] = parsePatch(BINARY)
    expect(file.binary).toBe(true)
    expect(file.status).toBe("binary")
    expect(file.hunks).toEqual([])
  })

  it("unquotes paths with spaces", () => {
    const [file] = parsePatch(QUOTED)
    expect(file.path).toBe("dir with space/x.ts")
  })

  it("keeps two files apart when the first ends without a trailing newline marker", () => {
    const patch = MODIFIED.replace(" const d = 4\n", " const d = 4\n\\ No newline at end of file\n")
    const files = parsePatch(patch + ADDED)
    expect(files.map((file) => file.path)).toEqual(["src/a.ts", "prisma/migration.sql"])
  })

  it("returns nothing for empty input", () => {
    expect(parsePatch("")).toEqual([])
  })
})
