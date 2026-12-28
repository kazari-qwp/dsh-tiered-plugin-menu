// Run with the target Node version and an isolated installation of @deepseek-ai/dsh.
// Arguments: DSH package directory, packed Core archive, packed Web archive.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

const [runtime, core, web] = process.argv.slice(2, 5).map(file => resolve(file))
assert.ok(runtime && core && web, 'Pass the CLI package directory and the Core and Web tarballs')
const metadata = dir => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
const cli = metadata(runtime)
const home = mkdtempSync(join(tmpdir(), 'menu-startup-'))
const profile = join(home, 'profiles/web')
const modules = join(profile, 'node_modules')
const dependencies = {}
for (const archive of [web, core]) {
  const manifest = JSON.parse(execFileSync('tar', ['-xOf', archive, 'package/package.json'], { encoding: 'utf8' }))
  const dir = join(modules, manifest.name)
  mkdirSync(dir, { recursive: true })
  execFileSync('tar', ['-xzf', archive, '-C', dir, '--strip-components', '1'])
  dependencies[manifest.name] = manifest.version
}
cpSync('node_modules/yaml', join(modules, 'yaml'), { recursive: true })
const probePtc = process.argv.includes('--ptc')
const probeTools = probePtc || process.argv.includes('--tools')
if (probeTools) {
  const name = 'tiered-tool-probe'
  const dir = join(modules, name)
  mkdirSync(dir)
  dependencies[name] = '1.0.0'
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name, version: dependencies[name], type: 'module', main: './index.js', dsh: { bundle: { patch: './cordis.patch.yml' } },
    peerDependencies: probePtc ? { '@deepseek-ai/dsh-scope': '*', '@deepseek-ai/dsh-tool-registry-ptc': '*' } : {},
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), JSON.stringify([{ insert: [{ id: name, name }] }]))
  cpSync(new URL('./tool-probe.mjs', import.meta.url), join(dir, 'index.js'))
  if (probePtc) writeFileSync(join(dir, 'ptc'), '')
  mkdirSync(join(home, 'plugins'))
  writeFileSync(join(home, 'plugins/tiered-plugin-menu.json'), JSON.stringify({
    version: 2, settings: { pluginIsolation: true }, configs: {}, children: {}, parents: {},
  }))
}
const bundles = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', ...Object.keys(dependencies)]
writeFileSync(join(profile, 'package.json'), JSON.stringify({ name: 'dsh-profile-web', private: true, dependencies, dsh: { profile: { bundles } } }))
for (const file of ['cordis.yml', 'cordis.patch.yml']) writeFileSync(join(profile, file), '[]\n')

const host = spawn(process.execPath, ['--expose-internals', join(runtime, cli.bin.dsh), 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'], {
  cwd: home, windowsHide: true, env: { ...process.env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', TEMP: home, TMP: home },
})
const exited = once(host, 'exit')
let output = ''
for (const stream of [host.stdout, host.stderr]) stream.on('data', data => { output += data })
try {
  const address = () => output.match(/http:\/\/127\.0\.0\.1:\d+[^\s]*/)?.[0]
  for (let i = 0; i < 240 && !address() && host.exitCode === null; i++) await delay(125)
  assert.ok(address(), output.replace(/token=\S+/g, 'token=[redacted]'))
  const base = new URL(address())
  const login = await fetch(base, { redirect: 'manual', signal: AbortSignal.timeout(5000) })
  const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  await login.body?.cancel()
  async function request(method, args = {}) {
    const response = await fetch(new URL('/api/' + method, base), {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' }, signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ type: 'client-request', rpcId: method, method, payload: { args } }),
    })
    assert.equal(response.status, 200, method)
    const { result } = await response.json()
    assert.ok(result.ok, method + ' ' + JSON.stringify(result.error))
    return result.value
  }
  assert.equal(await request('tieredCoreRegistration/status'), null)
  assert.equal((await request('tieredCoreRegistration/startup')).state, 'ready')
  assert.equal(typeof (await request('tieredPluginMenu/settings')).pluginIsolation, 'boolean')
  assert.ok(Array.isArray(await request('tieredPluginMenu/list', { scope: { level: 'client', id: '' } })))
  if (process.argv.includes('--workspace')) {
    const parentPath = join(home, 'parent')
    const childPath = join(parentPath, 'child')
    mkdirSync(childPath, { recursive: true })
    const create = async path => (await request('workspace/create', { request: { path } })).workspace
    const parent = await create(parentPath)
    const child = await create(childPath)
    const { sessionId } = await request('session/create', { request: { workspaceId: child.workspaceId } })
    const context = () => request('tieredPluginMenu/context', { sessionId })
    const initial = await context()
    assert.equal(initial.workspaceId, child.workspaceId)
    assert.equal(initial.workspaces.find(item => item.id === child.workspaceId)?.path, child.path)
    await request('workspace/delete', { request: { workspaceId: child.workspaceId } })
    assert.equal((await context()).workspaceId, parent.workspaceId)
    await request('workspace/delete', { request: { workspaceId: parent.workspaceId } })
    assert.equal((await context()).workspaceId, null)
    console.log('workspace creation, session creation and reparenting passed')
  }
  if (probeTools) {
    const report = JSON.parse(readFileSync(join(home, 'tools-probe.json'), 'utf8'))
    assert.equal(report.error, undefined, report.error)
    assert.ok(report.observed && report.registered, JSON.stringify(report))
    if (probePtc) assert.equal(report.runCode, true, JSON.stringify(report))
    console.log('tools/change and scoped registration passed')
  }
  console.log('DSH', cli.version, 'cold start, registration, settings and list passed')
} finally {
  if (host.exitCode === null) host.kill()
  await exited
}
