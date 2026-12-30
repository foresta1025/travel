import { getPlatformProxy } from 'wrangler'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const projectRoot = fileURLToPath(new URL('../', import.meta.url))
export const localConfig = join(projectRoot, 'wrangler.local-d1.jsonc')
export const localState = join(projectRoot, '.wrangler', 'phase-2a')

export async function openLocalD1(state = localState) {
  const proxy = await getPlatformProxy({
    configPath: localConfig,
    remoteBindings: false,
    persist: { path: join(state, 'v3') },
  })
  return { db: proxy.env.DB, dispose: () => proxy.dispose() }
}
