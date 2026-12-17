import { useEffect, useState, type ReactNode } from 'react'
import type { MenuRemote } from 'dsh-tiered-plugin-core/remote-contract'
import { Registration, type ComponentRemote } from './component-versions.tsx'
import { coalesce } from './refresh.ts'

export function menuEndpointUnavailable(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code
  if (code && /^gateway\/(definition|invocation|method|service)-unavailable$/.test(code)) return true
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' && /\/api\/tieredPluginMenu\/[^\s]+: HTTP 404\b/.test(message)
}

async function optional<T>(read: () => Promise<{ ok: true; value: T } | { ok: false; error: { code: string; message: string } }> | undefined): Promise<T | undefined> {
  try {
    const result = await read()
    if (result?.ok) return result.value
    if (result) throw result.error
  } catch (error) {
    // Older components may not expose these optional diagnostic endpoints.
    const failure = error as { code?: string; message?: string } | null
    if (/\/api\/(tieredCoreRegistration|pluginManager)\/[^\s]+: HTTP 404\b/.test(failure?.message ?? '')) return
    if (failure?.code === 'gateway/internal') throw new Error(`gateway/internal · ${failure.message}`)
    if (failure?.message?.includes('gateway/internal')) throw error
  }
}

type Availability = { state: 'checking' } | { state: 'ready' }
  | { state: 'blocked'; message: string; diagnosing?: boolean; preferDiagnostic?: boolean }

async function diagnose(remote: ComponentRemote): Promise<Availability> {
  const startup = await optional(() => remote.tieredCoreRegistration?.startup())
  if (startup?.state === 'starting') return { state: 'blocked', message: '共享核心正在启动…', diagnosing: true }
  if (startup?.state === 'failed') return { state: 'blocked', message: `共享核心启动失败。${startup.reason}`, preferDiagnostic: true }
  const registration = await optional(() => remote.tieredCoreRegistration?.status())
  if (registration?.state === 'working') return { state: 'blocked', message: '共享核心正在登记…', diagnosing: true }
  if (registration?.state === 'finished' && registration.application === 'restart-required' && startup?.state !== 'ready') {
    return { state: 'blocked', message: '核心已安装，请重启 Harness 完成组件加载。原有配置会保留。' }
  }
  const [bundles, entries] = await Promise.all([
    optional(() => remote.pluginManager?.listBundles()), optional(() => remote.pluginManager?.listPlugins()),
  ])
  const relevant = ['include:tiered-plugin-menu', 'include:tiered-plugin-core-web', 'include:tiered-plugin-core']
  const disabled = entries?.find(entry => relevant.includes(entry.entryId) && !entry.enabled)
  if (disabled) return { state: 'blocked', preferDiagnostic: true, message: `DSH 当前将组件 ${disabled.entryId} 标记为关闭。请在原生插件页检查该组件及其组合包的开关。若组件开关提示配置被覆盖，可先关闭整个界面组合包，再重新启用。` }
  const failed = entries?.find(entry => relevant.includes(entry.entryId) && entry.diagnostic)
  if (failed) return { state: 'blocked', preferDiagnostic: true, message: `${failed.entryId} 启动失败。${failed.diagnostic}` }
  const core = bundles?.find(pkg => pkg.name === 'dsh-tiered-plugin-core')
  if (bundles && !core?.installed) return { state: 'blocked', message: '共享核心尚未登记。请在原生插件页检查共享核心的安装状态。' }
  if (core && !core.enabled) return { state: 'blocked', message: '共享核心已关闭。请在原生插件页检查共享核心组合包。' }
  return { state: 'blocked', message: '共享核心尚未提供菜单接口。若刚完成安装或更新，请重启 Harness 后再试。' }
}

export function MenuAvailability({ api, remote, subscribe, children }: {
  api: MenuRemote; remote?: ComponentRemote; subscribe?: (listener: () => void) => () => void; children: ReactNode
}) {
  const [availability, setAvailability] = useState<Availability>({ state: 'checking' })
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!remote) return
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let retries = 0
    const refresh = coalesce(async () => {
      if (!active) return
      clearTimeout(timer)
      let next: Availability
      try {
        const result = await api.settings()
        if (!result.ok) throw result.error
        next = { state: 'ready' }
      } catch (error) {
        if (menuEndpointUnavailable(error)) {
          try { next = await diagnose(remote) }
          catch (diagnostic) {
            next = { state: 'blocked', message: `共享核心诊断失败。${diagnostic instanceof Error ? diagnostic.message : String(diagnostic)}`, preferDiagnostic: true }
          }
        } else {
          next = { state: 'blocked', message: (error as { message?: string } | null)?.message ?? String(error), preferDiagnostic: true }
        }
      }
      if (!active) return
      setAvailability(next)
      if (next.state === 'blocked' && next.diagnosing && retries++ < 12) timer = setTimeout(refresh, 750)
    })
    const changed = () => { retries = 0; return refresh() }
    const stop = subscribe ? subscribe(changed) : remote.$on('plugin-manager/changed', changed)
    void refresh()
    return () => { active = false; clearTimeout(timer); stop() }
  }, [api, remote, subscribe, revision])
  if (!remote || availability.state === 'ready') return children
  if (availability.state === 'checking') return <p role="status" className="tiered-notice">正在检查共享核心…</p>
  const notice = <p role="status" className="tiered-notice">{availability.message}</p>
  return <div className="tiered-availability">
    {availability.preferDiagnostic ? notice : <Registration remote={remote} fallback={notice} />}
    <button type="button" className="tiered-action" onClick={() => { setAvailability({ state: 'checking' }); setRevision(value => value + 1) }}>重新检查</button>
  </div>
}
