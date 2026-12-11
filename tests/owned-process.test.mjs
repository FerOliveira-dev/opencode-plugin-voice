import assert from "node:assert/strict"
import { test } from "node:test"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { spawnOwned } from "../src/owned-process.ts"

test("owned worker remains a child of the OpenCode service process", async () => {
  const child = spawnOwned("/bin/sleep", ["30"], { stdio: "pipe" })
  try {
    await once(child, "spawn")
    assert.ok(child.pid)
    const ps = spawn("/bin/ps", ["-p", String(child.pid), "-o", "ppid="], { stdio: ["ignore", "pipe", "ignore"] })
    let output = ""
    ps.stdout.on("data", (part) => { output += part })
    await once(ps, "close")
    assert.equal(Number(output.trim()), process.pid)
  } finally { const closed = once(child, "close"); child.kill(); await closed }
})
