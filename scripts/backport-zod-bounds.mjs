import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const renderers = ['@a2ui/react', '@a2ui/web_core']
const roots = new Set([
  require.resolve('zod/package.json'),
  ...renderers.map(renderer => createRequire(require.resolve(renderer)).resolve('zod/package.json')),
])
const dependencies = fileURLToPath(new URL('../node_modules/', import.meta.url))

function replaceOnce(source, before, after) {
  const first = source.indexOf(before)
  if (first === -1 || source.includes(before, first + before.length)) {
    throw new Error('The installed Zod code differs from the reviewed patch.')
  }
  return source.slice(0, first) + after + source.slice(first + before.length)
}

function withinClass(source, name, change) {
  const start = source.indexOf('class ' + name + ' extends ZodType {')
  const end = source.indexOf('\n' + name + '.create =', start)
  if (start === -1 || end === -1) throw new Error('Could not locate Zod class ' + name + '.')
  return source.slice(0, start) + change(source.slice(start, end)) + source.slice(end)
}

function patchV3(source, invalid) {
  const after = '                return ' + invalid + '; // Omnicog: reject the upper bound before parsing elements.\n'
  const arrays = withinClass(source, 'ZodArray', section => {
    const exactBefore = '                status.dirty();\n            }\n        }\n        if (def.minLength !== null) {'
    const exactAfter = '                if (tooBig) return ' + invalid + '; // Omnicog: reject the exact upper bound.\n' + exactBefore
    const maxBefore = '                status.dirty();\n            }\n        }\n        if (ctx.common.async) {'
    return replaceOnce(replaceOnce(section, exactBefore, exactAfter), maxBefore, after + maxBefore.slice(maxBefore.indexOf('\n') + 1))
  })
  return withinClass(arrays, 'ZodSet', section => {
    const before = '                status.dirty();\n            }\n        }\n        const valueType = this._def.valueType;'
    return replaceOnce(section, before, after + before.slice(before.indexOf('\n') + 1))
  })
}

// The 3.25.76 distribution also contains an older v4 core. Like the upstream
// v4 fix, preflight leading built-in size checks before parsing any element.
const preflight = `// Omnicog: backport Zod's collection bounds preflight.
function leadingCollectionCaps(def) {
    const array = def.type === "array";
    if (!array && def.type !== "map" && def.type !== "set")
        return [];
    const minimum = array ? "min_length" : "min_size";
    const maximum = array ? "max_length" : "max_size";
    const exact = array ? "length_equals" : "size_equals";
    const caps = [];
    for (const check of def.checks ?? []) {
        const rule = check._zod.def;
        if (rule.check === minimum)
            continue;
        if (rule.check !== maximum && rule.check !== exact)
            break;
        const bound = rule.maximum ?? rule.length ?? rule.size;
        if (bound >= 0)
            caps.push([bound, check]);
    }
    return caps;
}
function checkCollectionBounds(type, caps, payload, ctx) {
    if (!caps.length || ctx?.skipChecks || ctx?.direction === "backward")
        return false;
    const input = payload.value;
    const size = type === "array" && Array.isArray(input) ? input.length :
        type === "map" && input instanceof Map ? input.size :
        type === "set" && input instanceof Set ? input.size : -1;
    for (const [bound, check] of caps) {
        if (size <= bound || check._zod.def.when?.(payload) === false)
            continue;
        const start = payload.issues.length;
        check._zod.check(payload);
        if (payload.issues.length === start)
            continue;
        // The input is still raw, so later checks cannot safely inspect it.
        payload.issues[start].continue = false;
        return true;
    }
    return false;
}
`

function patchBundledV4(source) {
  const declaration = '    const checks = [...(inst._zod.def.checks ?? [])];'
  const checks = declaration + '\n    const caps = leadingCollectionCaps(def);'
  const parse = '        inst._zod.run = (payload, ctx) => {\n            const result = inst._zod.parse(payload, ctx);'
  const guarded = '        inst._zod.run = (payload, ctx) => {\n' +
    '            if (checkCollectionBounds(def.type, caps, payload, ctx))\n' +
    '                return payload;\n            const result = inst._zod.parse(payload, ctx);'
  const helper = 'function handleArrayResult(result, final, index) {'
  return replaceOnce(replaceOnce(replaceOnce(source, declaration, checks), parse, guarded), helper, preflight + helper)
}

const changes = []
function prepare(path, patch, marker) {
  const source = readFileSync(path, 'utf8')
  if (!source.includes(marker)) changes.push([path, patch(source)])
}

for (const manifest of roots) {
  if (!manifest.startsWith(dependencies)) throw new Error('Install Omnicog’s dependencies in this checkout before applying the Zod backport.')
  const { version } = JSON.parse(readFileSync(manifest, 'utf8'))
  if (!['3.25.76', '4.6.7'].includes(version)) throw new Error('Review the Zod bounds backport for ' + version + '.')
  const root = dirname(manifest)
  for (const suffix of ['js', 'cjs']) {
    const invalid = suffix === 'cjs' ? 'parseUtil_js_1.INVALID' : 'INVALID'
    prepare(join(root, 'v3', 'types.' + suffix), source => patchV3(source, invalid), 'Omnicog: reject the exact upper bound.')
    if (version === '3.25.76') prepare(join(root, 'v4', 'core', 'schemas.' + suffix), patchBundledV4, 'Omnicog: backport Zod')
  }
}

// Validate all patch anchors before changing any of the installations.
for (const [path, source] of changes) {
  const temporary = path + '.patch-' + process.pid
  try {
    writeFileSync(temporary, source, { flag: 'wx' })
    renameSync(temporary, path)
  } finally { rmSync(temporary, { force: true }) }
}
if (changes.length) console.log('Applied the collection bounds backport to ' + changes.length + ' Zod runtime files.')
