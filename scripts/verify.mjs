import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm"
const skipDirs = new Set(["node_modules", ".git", "dist"])

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!skipDirs.has(entry.name)) walkFiles(full, out)
    } else if (entry.isFile()) {
      out.push(full)
    }
  }
  return out
}

function run(cmd, args) {
  // Node on Windows cannot spawn .cmd shims directly without a shell (EINVAL).
  const shell = process.platform === "win32" && /\.cmd$/i.test(cmd)
  const res = spawnSync(cmd, args, { cwd: root, stdio: "inherit", shell })
  if (res.error) throw res.error
  if (res.status !== 0) process.exit(res.status ?? 1)
}

console.log("[verify] 1/4 Secret hygiene check...")
for (const file of walkFiles(root)) {
  const name = path.basename(file)
  const ext = path.extname(file).toLowerCase()
  if ((/^\.env(\..+)?$/.test(name) && name !== ".env.example") || ext === ".pem" || ext === ".key") {
    console.error(`Forbidden secret file detected: ${path.relative(root, file)}`)
    process.exit(1)
  }
}

for (const dir of ["src", "test"]) {
  for (const file of walkFiles(path.join(root, dir))) {
    const content = fs.readFileSync(file, "utf8")
    if (/(sk-[A-Za-z0-9]{20,}|oc_sk_[A-Za-z0-9]{16,})/.test(content)) {
      console.error(`Potential hardcoded API key detected in ${path.relative(root, file)}`)
      process.exit(1)
    }
  }
}

const hasDevDeps = fs.existsSync(path.join(root, "node_modules"))
if (hasDevDeps) {
  console.log("[verify] 2/4 TypeScript typecheck...")
  run(npmCmd, ["run", "typecheck"])

  console.log("[verify] 3/4 Build OpenCode Desktop GUI bundle...")
  run(npmCmd, ["run", "build"])
} else {
  console.log("[verify] 2-3/4 Skipped typecheck & build (no node_modules; run `npm install` for dev checks)")
}

const guiBundle = path.join(root, "dist", "gui-experimental.cjs")
if (!fs.existsSync(guiBundle)) {
  console.error("Expected dist/gui-experimental.cjs is missing.")
  process.exit(1)
}

console.log("[verify] 4/4 Run unit tests...")
const testFiles = walkFiles(path.join(root, "test")).filter((f) => f.endsWith(".test.ts"))
if (testFiles.length === 0) {
  console.error("No test files found under test/.")
  process.exit(1)
}
run(process.execPath, ["--experimental-strip-types", "--test", ...testFiles])

console.log("[verify] ALL CHECKS PASSED.")
