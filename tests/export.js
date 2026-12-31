import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compose } from '../server/compose.js'
import { sample, extra, profile } from './sample.js'
for (const format of ['clash', 'singbox']) {
  const result = compose(profile, [sample, extra], format)
  if (result.count !== 9) throw Error('Expected all nine sample nodes')
  writeFileSync(join(process.argv[2], format + '.' + result.ext), result.output)
}
