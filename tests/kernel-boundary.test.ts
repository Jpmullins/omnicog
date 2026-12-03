import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

test('src/kernel enforces strict clean-room import boundaries (zero UI/Electron/Engine/Store runtime deps)', () => {
  const kernelDir = join(process.cwd(), 'src', 'kernel')
  const files = readdirSync(kernelDir).filter(name => name.endsWith('.ts'))
  assert.ok(files.length >= 9, 'Expected all core kernel modules in src/kernel/')

  const importPattern = /^\s*import\s+(type\s+)?(?:[\s\S]*?)\s+from\s+['"]([^'"]+)['"]/gm
  for (const file of files) {
    const content = readFileSync(join(kernelDir, file), 'utf8')
    for (const match of content.matchAll(importPattern)) {
      const isTypeOnly = Boolean(match[1])
      const specifier = match[2]

      if (specifier.startsWith('node:') || specifier === 'zod' || specifier.startsWith('./')) {
        continue
      }
      if (file === 'projector.ts' && isTypeOnly && specifier === '../shared/observation.js') {
        continue
      }
      assert.fail(`Clean-room boundary violation in src/kernel/${file}: disallowed import "${specifier}" (typeOnly=${isTypeOnly})`)
    }
  }
})
