import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { cudaCandidates, pythonCandidates, setupPath, setupStatus, startSetup } from "../src/local-setup.ts"

test("setup is idle and never installs without explicit consent", () => {
  assert.equal(setupStatus().running, false)
  assert.throws(() => startSetup("libra", false), /Confirme/)
  assert.throws(() => startSetup("invalid", true), /inválido/)
  assert.equal(setupStatus().running, false)
})

test("python candidates keep macOS behavior unchanged", () => {
  assert.deepEqual(pythonCandidates("/home/x", "darwin"), ["/opt/homebrew/bin/python3.12", "/opt/homebrew/bin/python3.11", "/opt/homebrew/bin/python3.13", "/usr/bin/python3"])
})

test("python candidates prefer versioned interpreters over bare python3 and find user-local uv/pyenv installs", () => {
  const home = mkdtempSync(join(tmpdir(), "voice-python-"))
  try {
    const uvBin = join(home, ".local/share/uv/python/cpython-3.12.9-linux-x86_64-gnu/bin")
    const pyenvBin = join(home, ".pyenv/versions/3.11.13/bin")
    mkdirSync(uvBin, { recursive: true })
    mkdirSync(pyenvBin, { recursive: true })
    writeFileSync(join(uvBin, "python3.12"), "")
    writeFileSync(join(pyenvBin, "python3.11"), "")
    const candidates = pythonCandidates(home, "linux")
    const uvIndex = candidates.indexOf(join(uvBin, "python3.12"))
    const pyenvIndex = candidates.indexOf(join(pyenvBin, "python3.11"))
    assert.ok(uvIndex > -1 && pyenvIndex > -1, "user-local interpreters are found")
    assert.ok(uvIndex < pyenvIndex, "3.12 is preferred over 3.11")
    assert.ok(candidates.indexOf("/usr/bin/python3") > pyenvIndex, "bare system python stays last")
    assert.equal(candidates[0], "/usr/bin/python3.12", "system versioned interpreters come first")
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("python candidates tolerate missing uv/pyenv directories", () => {
  const home = mkdtempSync(join(tmpdir(), "voice-python-empty-"))
  try {
    const candidates = pythonCandidates(home, "linux")
    assert.equal(candidates.some((candidate) => candidate.includes("uv/python") || candidate.includes(".pyenv/versions")), false)
    assert.ok(candidates.includes(join(home, ".local/bin/python3.12")))
    assert.ok(candidates.includes("/usr/bin/python3"))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("cuda candidates are Linux-only and include the standard toolkit locations", () => {
  assert.deepEqual(cudaCandidates("/home/x", "darwin"), [])
  const candidates = cudaCandidates("/home/x", "linux")
  assert.equal(candidates[0], "/usr/local/cuda/bin")
  assert.ok(candidates.includes("/opt/cuda/bin"))
  assert.equal(new Set(candidates).size, candidates.length, "candidate paths are unique")
})

test("setup path finds nvcc without a shell PATH and keeps existing entries", () => {
  const nvcc = (file) => file === "/usr/local/cuda/bin/nvcc"
  assert.equal(setupPath("/usr/bin:/bin", "/home/x", "linux", nvcc), "/usr/local/cuda/bin:/usr/bin:/bin")
  assert.equal(setupPath("/usr/local/cuda/bin:/usr/bin", "/home/x", "linux", nvcc), "/usr/local/cuda/bin:/usr/bin")
  assert.equal(setupPath("/usr/bin:/bin", "/home/x", "darwin", nvcc), "/usr/bin:/bin")
  assert.equal(setupPath("/usr/bin:/bin", "/home/x", "linux", () => false), "/usr/bin:/bin")
})
