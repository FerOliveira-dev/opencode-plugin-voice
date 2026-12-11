import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { whisperRuntime } from "../src/whisper-runtime.ts"
import { setupStatus } from "../src/local-setup.ts"

const manifest = { provider: "openwhispr", version: "0.0.12", platform: "linux-x64-cuda", transport: "tcp", executable: "runtimes/openwhispr-0.0.12-linux-x64-cuda/whisper-server" }

test("versioned runtime selection preserves legacy Unix servers and rejects invalid manifests", () => {
  const root = mkdtempSync(join(tmpdir(), "whisper-manifest-"))
  try {
    assert.equal(whisperRuntime(root).transport, "unix")
    writeFileSync(join(root, "runtime.json"), JSON.stringify(manifest))
    assert.deepEqual(whisperRuntime(root), { executable: join(root, manifest.executable), transport: "tcp" })
    for (const invalid of [{ ...manifest, executable: "../../other" }, { ...manifest, version: "latest" }, { ...manifest, transport: "http-public" }]) {
      writeFileSync(join(root, "runtime.json"), JSON.stringify(invalid))
      assert.throws(() => whisperRuntime(root), /inválido/)
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("setup status recognizes the activated prebuilt runtime", () => {
  const root = mkdtempSync(join(tmpdir(), "whisper-ready-"))
  try {
    const directory = join(root, "whisper-cpp")
    mkdirSync(join(directory, manifest.executable, ".."), { recursive: true })
    writeFileSync(join(directory, "runtime.json"), JSON.stringify(manifest))
    writeFileSync(join(directory, manifest.executable), "fixture")
    writeFileSync(join(directory, "ggml-large-v3-turbo-q5_0.bin"), "fixture")
    assert.equal(setupStatus(root).whisperReady, true)
    writeFileSync(join(directory, "runtime.json"), "invalid")
    assert.equal(setupStatus(root).whisperReady, false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("Whisper TCP worker uses loopback, random routes, a clean environment and is reaped on stop", () => {
  const home = mkdtempSync(join(tmpdir(), "whisper-worker-"))
  try {
    const root = join(home, ".local/share/opencode/voice-models/whisper-cpp")
    const executable = join(root, manifest.executable)
    mkdirSync(join(executable, ".."), { recursive: true })
    writeFileSync(join(root, "runtime.json"), JSON.stringify(manifest))
    writeFileSync(executable, `#!${process.execPath}
const http = require('node:http')
const fs = require('node:fs')
const args = process.argv.slice(2)
const get = (name) => args[args.indexOf(name) + 1]
fs.writeFileSync(process.env.HOME + '/worker.json', JSON.stringify({pid:process.pid,args,env:process.env,cwd:process.cwd()}))
http.createServer((req,res) => {
  if (!req.url.startsWith(get('--request-path') + '/')) { res.writeHead(404); res.end(); return }
  if (req.url.endsWith('/health')) { res.end('{}'); return }
  const data = []
  req.on('data', chunk => data.push(chunk))
  req.on('end', () => { fs.writeFileSync(process.env.HOME + '/request.txt', Buffer.concat(data)); res.end(JSON.stringify({text:'Olá, teste.'})) })
}).listen(Number(get('--port')), get('--host'))
`, { mode: 0o755 })
    const module = new URL("../src/whisper.ts", import.meta.url).href
    const child = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", `
      import assert from 'node:assert/strict';
      import {readFileSync,writeFileSync} from 'node:fs';
      import {transcribeWhisper,stopWhisper,warmWhisper} from ${JSON.stringify(module)};
      try {
        const settings = { language:'pt', prompt:'teste', temperature:0 };
        const [text] = await Promise.all([transcribeWhisper(Buffer.from('audio fixture'), settings), warmWhisper()]);
        assert.equal(text, 'Olá, teste.');
        const first = JSON.parse(readFileSync(process.env.HOME + '/worker.json'));
        await stopWhisper();
        assert.throws(() => process.kill(first.pid, 0), {code:'ESRCH'});
        await warmWhisper();
        const second = JSON.parse(readFileSync(process.env.HOME + '/worker.json'));
        assert.notEqual(first.pid, second.pid);
        assert.notEqual(first.args[first.args.indexOf('--request-path') + 1], second.args[second.args.indexOf('--request-path') + 1]);
        await stopWhisper();
        const executable = ${JSON.stringify(executable)};
        const fixture = readFileSync(executable);
        writeFileSync(executable, ${JSON.stringify(`#!${process.execPath}\nprocess.exit(1)\n`)});
        await assert.rejects(warmWhisper(), /encerrou/);
        writeFileSync(executable, fixture);
        await warmWhisper();
      } finally { await stopWhisper() }
    `], { encoding: "utf8", timeout: 15_000, env: { ...process.env, HOME: home, VOICE_TEST_SECRET: "must not leak" } })
    assert.equal(child.status, 0, child.stderr)
    const info = JSON.parse(readFileSync(join(home, "worker.json"), "utf8"))
    const option = (name) => info.args[info.args.indexOf(name) + 1]
    assert.equal(option("--host"), "127.0.0.1")
    assert.match(option("--request-path"), /^\/[0-9a-f-]{36}$/)
    assert.equal(info.env.VOICE_TEST_SECRET, undefined)
    assert.equal(info.cwd, option("--public"))
    assert.match(readFileSync(join(home, "request.txt"), "utf8"), /name="file"/)
    assert.throws(() => process.kill(info.pid, 0), { code: "ESRCH" })
  } finally { rmSync(home, { recursive: true, force: true }) }
})
