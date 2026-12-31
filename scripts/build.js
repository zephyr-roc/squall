import { cpSync, readdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

for (const dir of ['cloud-functions', 'web', 'server']) {
  for (const file of readdirSync(dir, { recursive: true })) {
    if (file.endsWith('.js')) execFileSync(process.execPath, ['--check', dir + '/' + file])
  }
}
rmSync('dist', { recursive: true, force: true })
cpSync('web', 'dist', { recursive: true })
console.log('Squall • static UI built in dist/')
