#!/usr/bin/env node
import { emitKeypressEvents } from 'node:readline'
import type { Result, Run, Snapshot } from '../shared/protocol.js'
import { call } from './transport.js'

function terminalText(value: string): string {
  return value.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
}

function showBoard(run: Run, position?: number): void {
  const messages = position === undefined ? run.messages : run.messages.slice(0, position + 1)
  console.log(terminalText(run.definition.name) + '  [' + run.status + ']  ' + run.messages.length + ' posts\n')
  console.log('MEMBERS')
  for (const task of run.definition.tasks) console.log('  ' + run.tasks[task.id].status.padEnd(12) + terminalText(task.agent ?? task.title))
  console.log('\nBOARD')
  for (const entry of (position === undefined ? messages : messages.slice(-5))) {
    const active = run.messages[position ?? -1]?.id === entry.id
    console.log(terminalText((active ? '› ' : '  ') + entry.from + ' → ' + entry.to + '  ' + entry.text.split('\n')[0].slice(0, 95)))
  }
  if (position !== undefined) {
    console.log('\nMESSAGE\n' + terminalText(run.messages[position]?.text ?? 'No messages yet.'))
    console.log('\n↑/↓ move   f follow   q quit')
  }
}

async function board(id: string, watch: boolean): Promise<void> {
  async function read() {
    const run = (await call<Snapshot>('/snapshot')).runs.find(item => item.id === id)
    if (!run) throw new Error('Unknown swarm run.')
    return run
  }
  let run = await read()
  if (!watch || !process.stdin.isTTY || !process.stdout.isTTY) {
    showBoard(run)
    return
  }
  let follow = true
  let selected = 0
  let stopped = false
  const draw = () => {
    if (stopped) return
    process.stdout.write('\u001b[2J\u001b[H')
    if (follow) selected = Math.max(0, run.messages.length - 1)
    showBoard(run, selected)
  }
  emitKeypressEvents(process.stdin)
  process.stdin.setRawMode(true)
  process.stdin.resume()
  const timer = setInterval(() => {
    void read().then(current => { run = current; draw() }, () => undefined)
  }, 850)
  function finish() {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    process.stdin.setRawMode(false)
    process.stdin.pause()
    process.stdin.off('keypress', keypress)
  }
  function keypress(value: string, key: { name?: string; ctrl?: boolean }) {
    if (value === 'q' || (key.ctrl && key.name === 'c')) finish()
    if (value === 'f') follow = !follow
    if (key.name === 'up' || key.name === 'down') {
      follow = false
      selected = Math.min(Math.max(0, run.messages.length - 1), Math.max(0, selected + (key.name === 'up' ? -1 : 1)))
    }
    draw()
  }
  process.stdin.on('keypress', keypress)
  draw()
}

  const [, , command, ...args] = process.argv
  const isDaemonRpc = command === 'runs' || command === 'board' || command === 'control'
    || (command === 'org' && (args[0] === 'public-key' || args[0] === 'trace'))
  try {
    if (command === 'mcp') {
      await (await import('./mcp.js')).runMcp()
    } else if (command === 'worker') {
      await (await import('./worker-cli.js')).runWorker(args)
    } else if (command === 'bench') {
      const { report, output } = await (await import('../bench/cli.js')).runBenchCli(args)
      console.log(output)
      if (!report.allPassed) process.exitCode = 1
    } else if (command === 'org') {
      const sub = args[0]
      if (sub === 'backup') {
        const { parseArgs } = await import('node:util')
        const { resolve } = await import('node:path')
        const parsed = parseArgs({ args: args.slice(1), strict: true, allowPositionals: true })
        if (parsed.positionals.length !== 2) throw new Error('Usage: omnicog org backup <storeDir> <destinationDir>')
        const { backupOrgStore } = await import('./org-backup.js')
        const res = await backupOrgStore(resolve(parsed.positionals[0]), resolve(parsed.positionals[1]))
        console.log(JSON.stringify(res, null, 2))
      } else if (sub === 'restore') {
        const { parseArgs } = await import('node:util')
        const { resolve } = await import('node:path')
        const parsed = parseArgs({
          args: args.slice(1),
          strict: true,
          allowPositionals: true,
          options: { 'manifest-sha256': { type: 'string' } },
        })
        if (parsed.positionals.length !== 2) {
          throw new Error('Usage: omnicog org restore <backupDir> <targetDir> [--manifest-sha256 <64-hex>]')
        }
        const expectedManifestSha256 = parsed.values['manifest-sha256']
        if (expectedManifestSha256 !== undefined && !/^[0-9a-f]{64}$/i.test(expectedManifestSha256)) {
          throw new Error('--manifest-sha256 must be a 64-character hex SHA-256 digest.')
        }
        const { restoreOrgStore } = await import('./org-backup.js')
        const res = await restoreOrgStore(resolve(parsed.positionals[0]), resolve(parsed.positionals[1]), { expectedManifestSha256 })
        console.log(JSON.stringify(res, null, 2))
      } else if (sub === 'public-key') {
        if (args.length !== 1) throw new Error('Usage: omnicog org public-key')
        const pub = await call<{ keyId: string; publicKeyPem: string }>('/orgs/public-key')
        console.log(JSON.stringify(pub, null, 2))
      } else if (sub === 'trace') {
        if (args.length !== 2) throw new Error('Usage: omnicog org trace <runId>')
        const trace = await call('/orgs/runs/' + encodeURIComponent(args[1]) + '/trace')
        console.log(JSON.stringify(trace, null, 2))
      } else {
        const output = await (await import('../bench/cli.js')).runOrgCli(args)
        console.log(output)
      }
    } else if (command === 'board') {
      await board(args.find(argument => !argument.startsWith('--')) ?? 'sample', args.includes('--watch'))
    } else if (command === 'runs') {
      const { runs } = await call<Snapshot>('/snapshot')
      for (const run of runs) console.log(run.id + '\t' + run.status + '\t' + terminalText(run.definition.name))
    } else if (command === 'control' && ['pause', 'resume', 'cancel'].includes(args[0]) && args[1]) {
      const result = await call<Result>('/command', { type: 'control', runId: args[1], action: args[0] })
      console.log(result.runId)
    } else {
      console.log('omnicog runs\nomnicog board [run-id] [--watch]\nomnicog control pause|resume|cancel <run-id>\nomnicog bench <exp0|exp1|exp2|exp3|all> [--seed N] [--trials N] [--format json|markdown] [--out path]\nomnicog org charters|verify-ledger <events.jsonl> [--run <runId>]|public-key|trace <runId>|backup <storeDir> <destDir>|restore <backupDir> <targetDir> [--manifest-sha256 <hex>]\nomnicog mcp\nomnicog worker --help')
    }
  } catch (cause) {
    const failure = cause as NodeJS.ErrnoException
    console.error(isDaemonRpc && (failure.code === 'ENOENT' || failure.code === 'ECONNREFUSED')
      ? 'Start the Omnicog desktop app to use the local runtime.' : failure.message)
    process.exitCode = 1
  }
