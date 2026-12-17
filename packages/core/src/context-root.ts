import type { Context } from '@deepseek-ai/cordis'

const rootKey = Symbol.for('cordis.root')

/** Cordis 4.2 removed the string accessor. Only 4.1 needs the fallback. */
export function contextRoot(ctx: Context): Context {
  const context = ctx as Context & { [rootKey]?: Context; root?: Context }
  return context[rootKey] ?? context.root!
}
