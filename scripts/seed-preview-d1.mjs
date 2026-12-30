import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { localConfig, openLocalD1, projectRoot } from './local-d1.mjs'
import { seedPreviewFixtures } from './preview-fixtures.mjs'

const state = join(projectRoot, '.wrangler', 'phase-2b-preview')
execFileSync(process.execPath, [
  join(projectRoot, 'node_modules/wrangler/bin/wrangler.js'),
  'd1', 'migrations', 'apply', 'DB', '--local', '--config', localConfig, '--persist-to', state, '--force',
], { cwd: projectRoot, stdio: 'inherit' })

const local = await openLocalD1(state)
try {
  await seedPreviewFixtures(local.db)
  console.log('Fictional preview fixtures are ready in .wrangler/phase-2b-preview.')
} finally {
  await local.dispose()
}
