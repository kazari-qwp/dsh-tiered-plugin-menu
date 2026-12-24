// Loaded only in the disposable Web profile created by menu-startup.mjs --tools.
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const inject = ['tools']
export async function apply(ctx) {
  const report = {}
  const save = () => writeFileSync(join(process.env.DSH_HOME, 'tools-probe.json'), JSON.stringify(report))
  ctx.on('tools/change', () => {
    if (typeof ctx.tools.schemas !== 'function') return
    const schemas = ctx.tools.schemas()
    const definitions = ctx.tools.definitions()
    const visible = ctx.tools.getAll?.()
    report.observed = schemas.some(tool => tool.description === 'Compatibility probe' && !('execute' in tool))
      && definitions.length === schemas.length && visible?.length === schemas.length
  }, { global: true })
  try {
    ctx.tools.register({
      name: 'probe_lookup', description: 'Compatibility probe', parameters: { type: 'object', properties: {} },
      output: { schema: { type: 'string' }, render: () => [] }, execute: async () => 'ok',
    })
    report.registered = !!ctx.tools.get('probe_lookup')
    if (existsSync(new URL('./ptc', import.meta.url)) && report.observed) {
      const { createScope } = await import('@deepseek-ai/dsh-scope')
      const { PtcToolRegistry } = await import('@deepseek-ai/dsh-tool-registry-ptc')
      const viewer = {}
      const host = await ctx[Symbol.for('cordis.root')].plugin({ inject: ['tools'], apply() {} })
      const scope = createScope(host.ctx, viewer)
      try {
        const registry = new PtcToolRegistry(scope.ctx, { name: 'run_code' })
        scope.ctx.get('tools').setRoot(registry)
        report.runCode = ctx.tools.get('run_code', viewer) === registry.get('run_code')
          && ctx.tools.schemas(viewer).some(tool => tool.name === 'run_code')
      } finally { await scope.dispose(); await host.dispose() }
    }
  } catch (error) {
    report.error = [error.stack, ...(error.errors ?? [])].join(' ')
    throw error
  } finally { save() }
}
