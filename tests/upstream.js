import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { download } from '../server/upstream.js'
import { parseNodes } from '../server/nodes.js'

const { GITHUB_SHA, GITHUB_REPOSITORY } = process.env
assert.match(GITHUB_SHA, /^[a-f0-9]{40}$/)
assert.match(GITHUB_REPOSITORY, /^[\w.-]+\/[\w.-]+$/)
for (const [name, count] of [
  ['asia.yaml', 2],
  ['america.json', 1],
]) {
  const file = 'examples/' + name
  const input = 'https://raw.githubusercontent.com/' + GITHUB_REPOSITORY + '/' + GITHUB_SHA + '/' + file
  for (let i = 0; ; i++) {
    try {
      const body = await download(
        { input, ua: 'clash.meta' },
        { SQUALL_ALLOWED_HOSTS: 'raw.githubusercontent.com' }
      )
      assert.equal(body, readFileSync(file, 'utf8'))
      assert.equal(parseNodes(body).nodes.length, count)
      console.log('HTTPS subscription OK:', name)
      break
    } catch (e) {
      if (i >= 2 || e.code === 'ERR_ASSERTION') throw e
      await wait(3000)
    }
  }
}
