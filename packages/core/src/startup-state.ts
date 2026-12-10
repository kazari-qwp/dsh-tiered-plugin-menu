import type { Context } from '@deepseek-ai/cordis'
import type { CoreStartup } from './remote-contract.ts'

// The interface and host can be imported from different package locations.
const key = Symbol.for('dsh-tiered-plugin-core.startup.v1')
const root = globalThis as typeof globalThis & { [key]?: WeakMap<Context, CoreStartup> }
const startup = root[key] ??= new WeakMap()

export const readCoreStartup = (ctx: Context): CoreStartup | null => startup.get(ctx) ?? null
export function reportCoreStartup(ctx: Context, state: CoreStartup): () => void {
  startup.set(ctx, state)
  return () => { if (startup.get(ctx) === state) startup.delete(ctx) }
}
