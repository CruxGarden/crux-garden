import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Supply your own artwork. The checkout only carries design recipes.
const [, , source, destination] = process.argv
if (!source || !destination) throw Error('Expected a source folder of PNGs and a new output directory')
const recipes = JSON.parse(readFileSync(new URL('collection.json', import.meta.url)))
const found = new Map()
for (const entry of readdirSync(source, { withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.png')) continue
  const file = join(source, entry.name)
  const digest = createHash('sha256').update(readFileSync(file)).digest('hex')
  if (Object.hasOwn(recipes, digest)) found.set(digest, file)
}
const professional = JSON.parse(readFileSync(new URL('professional.json', import.meta.url)))
mkdirSync(destination)
for (const entry of professional) {
  writeFileSync(join(destination, entry.layout + '.json'), JSON.stringify(entry, null, 2) + '\n', { flag: 'wx' })
}
for (const [digest, file] of found) {
  const spec = recipes[digest]
  const stem = join(destination, spec.name.toLowerCase().replaceAll(' ', '-'))
  copyFileSync(file, stem + '.png', constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL)
  if (process.platform === 'darwin') {
    execFileSync('/usr/bin/sips', ['-Z', '440', stem + '.png', '--out', stem + '.thumb.png'])
  }
  writeFileSync(stem + '.json', JSON.stringify({ version: 1, ...spec }, null, 2) + '\n', { flag: 'wx' })
}
console.log(found.size + professional.length + ' local templates assembled')
