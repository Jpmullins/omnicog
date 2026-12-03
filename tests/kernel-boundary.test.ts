import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

test('src/kernel enforces strict clean-room import boundaries (zero UI/Electron/Engine/Store runtime deps)', () => {
  const kernelDir = join(process.cwd(), 'src', 'kernel')
  const files = readdirSync(kernelDir).filter(name => name.endsWith('.ts'))
  assert.ok(files.length >= 9, 'Expected all core kernel modules in src/kernel/')

  const staticFromPattern = /^\s*(?:import|export)\s+(type\s+)?(?:\*(?:\s+as\s+[A-Za-z_$][\w$]*)?|\{[^}]*\}|[A-Za-z_$][\w$]*(?:\s*,\s*(?:\*\s+as\s+[A-Za-z_$][\w$]*|\{[^}]*\}))?)\s+from\s+['"]([^'"]+)['"]/gm
  const sideEffectImportPattern = /^\s*import\s+['"]([^'"]+)['"]/gm
  const dynamicImportPattern = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g
  const requirePattern = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g

  const assertAllowed = (file: string, specifier: string, isTypeOnly: boolean) => {
    if (specifier.startsWith('node:') || specifier === 'zod' || specifier.startsWith('./')) {
      return
    }
    if (file === 'projector.ts' && isTypeOnly && specifier === '../shared/observation.js') {
      return
    }
    assert.fail(`Clean-room boundary violation in src/kernel/${file}: disallowed dependency "${specifier}" (typeOnly=${isTypeOnly})`)
  }

  for (const file of files) {
    const content = readFileSync(join(kernelDir, file), 'utf8')
    for (const match of content.matchAll(staticFromPattern)) {
      assertAllowed(file, match[2], Boolean(match[1]))
    }
    for (const match of content.matchAll(sideEffectImportPattern)) {
      assertAllowed(file, match[1], false)
    }
    for (const match of content.matchAll(dynamicImportPattern)) {
      assertAllowed(file, match[1], false)
    }
    for (const match of content.matchAll(requirePattern)) {
      assertAllowed(file, match[1], false)
    }
  }
})
