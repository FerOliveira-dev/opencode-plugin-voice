import assert from "node:assert/strict"
import { test } from "node:test"
import { setupStatus, startSetup } from "../src/local-setup.ts"

test("setup is idle and never installs without explicit consent", () => {
  assert.equal(setupStatus().running, false)
  assert.throws(() => startSetup("libra", false), /Confirme/)
  assert.throws(() => startSetup("invalid", true), /inválido/)
  assert.equal(setupStatus().running, false)
})
