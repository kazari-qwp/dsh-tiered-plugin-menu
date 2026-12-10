import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { installFetchBridge } from './fetch-bridge.ts'

// Keep this entry loadable before the Core host starts so its UI can report
// missing, pending or failed backend activation.
export const Config = z.object({ dataFile: z.string() })
export const tieredManagerFrontend = true
export const inject: string[] = []
export const name = 'tiered-plugin-menu'
export function apply(ctx: Context): void {
  // A client module may capture fetch as soon as its factory is evaluated.
  // Install the dispatcher in the document before the module graph starts.
  const row = { kind: 'script', placement: 'head', text: `(${installFetchBridge.toString()})(globalThis, true)` }
  ctx.on('webserver/index-inject' as never, (rows: unknown[]) => { rows.push(row) })
}
