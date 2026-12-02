import { useEffect, useState } from 'react'
import { defaultLocalThinking } from '../shared/local-models.js'
import { ArrowLeft, AudioLines, Bot, Cable, Check, ChevronRight, CircleDot, Cpu, Download, ExternalLink, GitFork, Globe2, KeyRound, Plug, Plus, Radio, Slack, Trash2, Workflow } from 'lucide-react'
import type { Command, DesktopBridge, Discovery, Provider, ProviderModel, ProviderRoute, Result, Run } from '../shared/protocol.js'
import { Modal } from './Editor.js'
import { AgUiConnectionPanel } from './AgUiConnection.js'
import { McpSharePanel } from './McpShare.js'
import { WorkerConnections } from './WorkerConnections.js'
import { serverMatchesConnector, useMcpApps } from './McpApps.js'
import type { McpConnector } from './McpApps.js'
import type { WorkerStatus } from '../shared/workers.js'
import type { ChatgptAccount, ChatgptCommand, ChatgptResult } from '../shared/chatgpt-plan.js'
import type { SavedWorkspace } from '../shared/workspace.js'

const options = [
  { kind: 'compatible', label: 'Local or compatible', url: 'http://127.0.0.1:11434/v1', icon: Cpu },
  { kind: 'openai', label: 'OpenAI API', url: 'https://api.openai.com/v1', icon: CircleDot },
  { kind: 'anthropic', label: 'Anthropic API', url: 'https://api.anthropic.com/v1', icon: AudioLines },
  { kind: 'gemini', label: 'Gemini API', url: 'https://generativelanguage.googleapis.com/v1beta', icon: Bot },
] as const

const catalog = [
  { name: 'GitHub', icon: GitFork, description: 'Repositories, issues, and pull requests' },
  { name: 'Google Workspace', icon: Globe2, description: 'Drive files, Docs, and Sheets' },
  { name: 'Linear', icon: Workflow, description: 'Issues and project context' },
  { name: 'Slack', icon: Slack, description: 'Channels and threads' },
]

export function Connections({ providers, workers, runs, workspaces, command, connect, providerModels, savedProvider, desktop, sshHosts, chatgpt, exportPlugin, openPlugin, agUi, mcpShare, connectWorker, startSshWorker, resumeDraft, openRepositories, openConnector }: {
  providers: Provider[]; command: (command: Command) => Promise<Result>; connect: DesktopBridge['connect']; desktop: boolean
  providerModels?: DesktopBridge['providerModels']
  savedProvider?: DesktopBridge['savedProvider']
  workers: WorkerStatus[]
  connectWorker?: DesktopBridge['connectWorker']
  startSshWorker?: DesktopBridge['sshWorker']
  runs: Run[]
  workspaces: SavedWorkspace[]
  sshHosts?: DesktopBridge['sshHosts']
  chatgpt?: DesktopBridge['chatgpt']
  exportPlugin?: DesktopBridge['exportPlugin']
  openPlugin?: DesktopBridge['openPlugin']
  agUi?: DesktopBridge['agUi']
  mcpShare?: DesktopBridge['mcpShare']
  resumeDraft?: () => void
  openRepositories: () => void
  openConnector: (connector: McpConnector) => void
}) {
  const { servers } = useMcpApps()
  const [form, setForm] = useState<typeof options[number] | null>(null)
  const [discovered, setDiscovered] = useState<Discovery[]>([])
  const [preset, setPreset] = useState<Discovery>()
  const [source, setSource] = useState<Provider>()
  const [reconnect, setReconnect] = useState<Provider>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [accounts, setAccounts] = useState<ChatgptAccount[]>([])
  const [modelPicker, setModelPicker] = useState<{ account: ChatgptAccount; models: NonNullable<ChatgptResult['models']> }>()
  const [pluginRun, setPluginRun] = useState('sample')
  const [pluginView, setPluginView] = useState('')
  const [pluginExported, setPluginExported] = useState(false)
  const [acceptDrafts, setAcceptDrafts] = useState(false)
  const modelState = providers.filter(provider => provider.kind === 'openai-plan').map(provider => provider.id + ':' + provider.available + ':' + provider.model).join(',')
  const apiProviders = providers.filter(provider => provider.kind !== 'openai-plan')
  useEffect(() => {
    if (!chatgpt) return
    let live = true
    void chatgpt({ type: 'list' }).then(result => { if (live) setAccounts(result.accounts) }, cause => {
      if (live) setError((cause as Error).message)
    })
    return () => { live = false }
  }, [chatgpt, modelState])
  async function action(work: () => Promise<void>) {
    setNotice('')
    setError('')
    setBusy(true)
    try { await work() }
    catch (cause) { setError((cause as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')) }
    finally { setBusy(false) }
  }
  async function chatgptAction(input: ChatgptCommand) {
    if (!chatgpt) return
    const result = await chatgpt(input)
    setAccounts(result.accounts)
    if (result.message) setNotice(result.message)
    return result
  }
  function signIn(id?: string) {
    if (!chatgpt) return
    setSigningIn(true)
    void action(async () => {
      try { await chatgptAction({ type: 'start', id }) }
      finally { await chatgptAction({ type: 'list' }).catch(() => undefined) }
    }).finally(() => setSigningIn(false))
  }
  function openProvider(option: typeof options[number], endpoint?: Discovery, saved?: Provider) {
    setPreset(endpoint)
    setSource(saved)
    setForm(option)
  }
  return <div className="page-stack">
    <header className="page-hero"><div>{resumeDraft && <button className="plain-link" onClick={resumeDraft}><ArrowLeft size={14} /> Back to draft</button>}
      <h1>Connections</h1><p>Choose where Omnicog runs inference and gets its context.</p></div>
      <button className="quiet" disabled={busy || !desktop} onClick={() => void action(async () => {
        const result = await command({ type: 'discover' })
        setDiscovered(result.discovered ?? [])
        if (!result.discovered?.length) setNotice('No local endpoints responded. You can enter a custom URL.')
      })}><Radio size={16} /> Detect local endpoints</button>
    </header>
    {!desktop && <p className="callout"><KeyRound size={16} /> Open the desktop app to connect live providers.</p>}
    {notice && <p role="status" className="callout"><Check size={16} /> {notice}</p>}
    {error && <p role="alert" className="callout warning">{error}</p>}
    {apiProviders.length > 0 && <section className="panel"><div className="panel-title"><span><Cable size={17} /> Connected providers</span></div>
      {apiProviders.map(provider => <div className="connected-row provider-connection" key={provider.id}>
        <span className="provider-symbol"><Cpu size={18} /></span><div><strong>{provider.name}</strong><small>{provider.model}{provider.available === false && ' · Reconnect required'}</small></div>
        <div className="provider-actions">
        {savedProvider && provider.available === false && <button className="quiet" disabled={busy} onClick={() => setReconnect(provider)}>Reconnect</button>}
        {savedProvider && provider.available !== false && <button className="quiet" disabled={busy} onClick={() => {
          const option = options.find(option => option.kind === provider.kind)
          if (option) openProvider(option, undefined, provider)
        }}>Add model</button>}
        {savedProvider && provider.available !== false &&
          <button className="icon-button" title="Reconnect" aria-label={'Reconnect ' + provider.name} disabled={busy} onClick={() => setReconnect(provider)}><KeyRound size={15} /></button>}
        {provider.available !== false && <button className="quiet" disabled={busy} onClick={() => void action(async () => setNotice((await command({ type: 'testProvider', id: provider.id })).message ?? 'Connected.'))}>Test connection</button>}
        <button className="icon-button" aria-label={'Disconnect ' + provider.name} disabled={busy} onClick={() => void action(async () => {
          await command({ type: 'removeProvider', id: provider.id })
          setNotice('Provider disconnected.')
        })}><Trash2 size={16} /></button>
        </div>
      </div>)}
    </section>}
    {discovered.length > 0 && <section className="panel"><div className="panel-title"><span><Radio size={17} /> Detected endpoints</span></div>
      {discovered.map(item => <button className="artifact-row" key={item.baseUrl} onClick={() => openProvider(options[0], item)}>
        <span className="provider-symbol"><Cpu size={18} /></span><span><strong>{item.name}</strong><small>{item.models.length} models</small></span><ChevronRight size={17} />
      </button>)}
    </section>}
    <section><h2 className="section-heading">Model providers</h2>
      <div className="card-grid">
        <button className="panel connection-card" disabled={!desktop || !chatgpt || busy} onClick={() => signIn()}>
          <span className="provider-symbol"><CircleDot size={21} /></span><strong>{signingIn ? 'Waiting for sign-in…' : 'Continue with ChatGPT'}</strong><Plus size={16} /></button>
        {options.map(option => <button key={option.kind} className="panel connection-card" disabled={!desktop} onClick={() => openProvider(option)}>
        <span className="provider-symbol"><option.icon size={21} /></span><strong>{option.label}</strong><Plus size={16} />
      </button>)}</div>
      {signingIn && <button className="quiet" onClick={() => void chatgpt?.({ type: 'cancel' })}>Cancel sign-in</button>}
    </section>
    {accounts.length > 0 && <section className="panel"><div className="panel-title"><span><CircleDot size={17} /> ChatGPT accounts</span><button className="plain-link" disabled={busy} onClick={() => void action(async () => { await chatgptAction({ type: 'usage' }) })}>Manage usage</button></div>
      {accounts.map(account => <div className="connected-row chatgpt-account" key={account.id}>
        <div><strong>{account.label}</strong><small>{account.status === 'ready' ? account.model ? 'Using ChatGPT plan · ' + account.model : 'Choose a model'
          : account.status === 'consent' ? 'Plan usage needs permission' : 'Sign-in required'}</small></div>
        <div className="chatgpt-account-actions">
          {account.status === 'ready' ? <>
            <button className="quiet" disabled={busy} onClick={() => void action(async () => {
              const result = await chatgptAction({ type: 'models', id: account.id })
              setModelPicker({ account, models: result?.models ?? [] })
            })}>Choose model</button>
            {account.model && <button className="quiet" disabled={busy} onClick={() => void action(async () => {
              const result = await command({ type: 'testProvider', id: account.id })
              setNotice(result.message ?? 'Connected.')
            })}>Test connection</button>}
          </> : <button className="quiet" disabled={busy} onClick={() => signIn(account.id)}>{account.status === 'consent' ? 'Enable plan usage' : 'Reconnect'}</button>}
          {account.canSignOut && <button className="quiet" disabled={busy} onClick={() => void action(async () => { await chatgptAction({ type: 'signOut', id: account.id }) })}>Sign out</button>}
        </div>
      </div>)}
    </section>}
    <section><h2 className="section-heading">Connector catalog</h2>
      <div className="card-grid">{catalog.map(item => {
        const connector = item.name === 'Linear' ? 'linear' : item.name === 'Slack' ? 'slack' : 'google'
        const status = servers.find(server => serverMatchesConnector(server, connector))?.status
        const action = status === 'connected' || status === 'connecting' ? 'Open' : status === 'disconnected' ? 'Reconnect' : 'Connect'
        return <div className="panel catalog-card" key={item.name}>
          <span className="provider-symbol"><item.icon size={20} /></span><strong>{item.name}</strong><small>{item.description}</small>
          {item.name === 'GitHub' ? <button className="quiet" onClick={openRepositories}>Open Repositories</button>
            : <button className="quiet" disabled={!desktop} onClick={() => openConnector(connector)}>{action} {item.name}</button>}
        </div>
      })}</div>
    </section>
    <WorkerConnections workers={workers} connect={connectWorker} startSsh={startSshWorker} command={command} sshHosts={sshHosts} />
    <AgUiConnectionPanel send={agUi} providers={providers.filter(provider => provider.available !== false)} runs={runs} workspaces={workspaces} />
    <section className="panel" aria-label="ChatGPT and MCP sharing">
      <div className="panel-title"><span><Plug size={17} /> ChatGPT and MCP sharing</span><div className="repo-actions">
        <button className="quiet" disabled={!desktop || busy || !exportPlugin} onClick={() => void action(async () => {
          const result = await exportPlugin?.({ runId: runs.some(run => run.id === pluginRun) ? pluginRun : 'sample',
            workspaceId: workspaces.find(view => view.id === pluginView)?.id, acceptDrafts: acceptDrafts || undefined })
          if (result?.directory) {
            setNotice('Local marketplace saved to ' + result.directory)
            setPluginExported(true)
          }
        })}><Download size={15} /> Export marketplace</button>
        {pluginExported && openPlugin && <button className="primary" disabled={!desktop || busy} onClick={() => void action(openPlugin)}><ExternalLink size={15} /> Open in ChatGPT</button>}
      </div></div>
      <div className="ag-ui-fields">
        <p>Choose the swarm and view to share with a compatible client.</p>
        <div className="ag-ui-grant">
          <label>Plugin swarm<select value={runs.some(run => run.id === pluginRun) ? pluginRun : 'sample'} disabled={!desktop || busy} onChange={event => { setPluginRun(event.target.value); setPluginExported(false) }}>
            <option value="sample">Recorded sample</option>
            {runs.filter(run => !run.sample).map(run => <option key={run.id} value={run.id}>{run.definition.name}</option>)}
          </select></label>
          {workspaces.length > 0 && <label>Plugin view<select value={workspaces.some(view => view.id === pluginView) ? pluginView : ''} disabled={!desktop || busy} onChange={event => { setPluginView(event.target.value); setPluginExported(false) }}>
            <option value="">Swarm observer</option>
            {workspaces.map(view => <option key={view.id} value={view.id}>{view.workspace.name}</option>)}
          </select></label>}
        </div>
        <label className="check"><input type="checkbox" checked={acceptDrafts} disabled={!desktop || busy} onChange={event => {
          setAcceptDrafts(event.target.checked); setPluginExported(false)
        }} /> Accept swarm drafts</label>
        {acceptDrafts && <p className="muted">New exports and shares can send drafts to Run history. Review each plan before running it.</p>}
      </div>
      <McpSharePanel send={mcpShare} runs={runs} runId={runs.some(run => run.id === pluginRun) ? pluginRun : 'sample'}
        workspaceId={workspaces.find(view => view.id === pluginView)?.id} acceptDrafts={acceptDrafts} />
    </section>
    {modelPicker && <Modal title="Choose a ChatGPT model" close={() => setModelPicker(undefined)}>
      <form onSubmit={event => {
        event.preventDefault()
        const model = String(new FormData(event.currentTarget).get('model') ?? '')
        if (!model) return
        void action(async () => { await chatgptAction({ type: 'model', id: modelPicker.account.id, model }); setModelPicker(undefined) })
      }}>
        <div className="provider-form">{modelPicker.models.length ? <label>Model<select name="model" defaultValue={modelPicker.account.model ?? modelPicker.models[0].id}>
          {modelPicker.models.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select></label> : <p>This account has no eligible models.</p>}</div>
        <footer className="modal-footer"><button type="button" className="quiet" onClick={() => setModelPicker(undefined)}>Close</button><button className="primary" disabled={busy || !modelPicker.models.length}>Use model</button></footer>
      </form>
    </Modal>}
    {form && <ProviderForm option={form} preset={preset} source={source} sshHosts={source ? undefined : sshHosts}
      onModels={source && savedProvider ? async () => (await savedProvider({ type: 'models', id: source.id })).models ?? [] : providerModels}
      onClose={() => setForm(null)} onConnect={async (provider, key) => {
      const response = source && savedProvider
        ? await savedProvider({ type: 'add', id: source.id, model: provider.model, name: provider.name.trim() || undefined, thinking: provider.thinking ?? 'default' })
        : await connect(provider, key)
      setNotice(response.message ?? 'Provider connected.')
      setForm(null)
    }} />}
    {reconnect && savedProvider && <ReconnectProvider provider={reconnect} close={() => setReconnect(undefined)} save={async key => {
      const response = await savedProvider({ type: 'reconnect', id: reconnect.id, key })
      setNotice(response.message ?? 'Provider connected.')
      setReconnect(undefined)
    }} />}
  </div>
}

function ProviderForm({ option, preset, source, onClose, onConnect, onModels, sshHosts }: {
  option: typeof options[number]; preset?: Discovery; onClose: () => void
  source?: Provider
  onConnect: (provider: Provider, key: string) => Promise<void>
  onModels?: DesktopBridge['providerModels']
  sshHosts?: DesktopBridge['sshHosts']
}) {
  const [error, setError] = useState('')
  const [pending, setPending] = useState<'catalog' | 'connect'>()
  const [overSsh, setOverSsh] = useState(false)
  const [aliases, setAliases] = useState<string[]>([])
  const [model, setModel] = useState(preset?.models[0] ?? '')
  const [catalog, setCatalog] = useState<ProviderModel[]>()
  const [listedModel, setListedModel] = useState(Boolean(preset?.models[0]))
  const [manual, setManual] = useState(false)
  const [baseUrl, setBaseUrl] = useState(preset?.baseUrl ?? option.url)
  const [thinking, setThinking] = useState<'default' | 'disabled' | undefined>(source ? source.thinking ?? 'default' : undefined)
  const showCatalog = Boolean(catalog?.length && !manual)
  const mode = thinking ?? defaultLocalThinking(overSsh ? undefined : preset, baseUrl, model)
  useEffect(() => { void sshHosts?.().then(setAliases, () => undefined) }, [sshHosts])

  function clearCatalog() {
    setCatalog(undefined)
    setError('')
    if (listedModel) {
      setModel('')
      setListedModel(false)
    }
  }

  async function submit(form: HTMLFormElement, connect: boolean) {
    if (pending) return
    const data = new FormData(form)
    const key = String(data.get('key') ?? '')
    const route: ProviderRoute = {
      kind: option.kind, baseUrl: String(data.get('baseUrl') ?? option.url),
      ssh: overSsh ? { host: String(data.get('host') ?? ''), destinationPort: Number(data.get('port')),
        path: String(data.get('path') ?? '/v1') } : undefined,
    }
    setError('')
    try {
      let id = model.trim()
      if (!connect || !id) {
        if (!onModels) throw new Error('Enter a model ID to connect.')
        setPending('catalog')
        const currentModel = source?.kind === 'gemini' ? source.model.replace(/^models\//, '') : source?.model
        const models = (await onModels(route, key)).filter(model => model.id !== currentModel)
        setCatalog(models)
        if (!models.length) throw new Error(source ? 'The catalog has no other models. Enter another model ID directly.' : 'This endpoint returned no available models. Enter a model ID directly if you know it.')
        if (id && !models.some(model => model.id === id)) {
          setManual(true)
          setListedModel(false)
        } else {
          id ||= models.length === 1 ? models[0].id : ''
          setModel(id)
          setManual(false)
          setListedModel(Boolean(id))
        }
        if (!connect || !id) return
      }
      setPending('connect')
      await onConnect({
        ...route, id: crypto.randomUUID(), name: String(data.get('name') ?? ''), model: id,
        thinking: option.kind === 'compatible' &&
          (thinking ?? defaultLocalThinking(overSsh ? undefined : preset, baseUrl, id)) === 'disabled' ? 'disabled' : undefined,
      }, key)
    } catch (cause) { setError((cause as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')) }
    finally { setPending(undefined) }
  }
  return <Modal title={source ? 'Add model · ' + source.name : 'Connect ' + (preset?.name ?? option.label)} close={() => { if (!pending) onClose() }}>
    <form onSubmit={event => { event.preventDefault(); void submit(event.currentTarget, true) }}>
      <fieldset className="provider-form provider-catalog-fields" disabled={Boolean(pending)}>
        <label>Display name<input name="name" defaultValue={source ? '' : preset?.name ?? option.label} placeholder={source ? source.name + ' · model ID' : undefined} required={!source} /></label>
        {source && <p className="muted">Uses the saved connection for {source.name}.</p>}
        {!source && option.kind === 'compatible' && <>
          <label>Connection route<select value={overSsh ? 'ssh' : 'direct'} onChange={event => { setOverSsh(event.target.value === 'ssh'); clearCatalog() }}><option value="direct">Direct URL</option><option value="ssh">SSH tunnel</option></select></label>
          {overSsh ? <><label>SSH host<input name="host" list="ssh-aliases" placeholder="Host alias or user@hostname" onChange={clearCatalog} required /><datalist id="ssh-aliases">{aliases.map(alias => <option value={alias} key={alias} />)}</datalist></label>
            <label>Remote endpoint port<input name="port" type="number" min={1} max={65535} defaultValue={11434} onChange={clearCatalog} required /></label>
            <label>Endpoint path<input name="path" defaultValue="/v1" onChange={clearCatalog} required /></label></>
            : <label>Endpoint URL<input name="baseUrl" type="url" value={baseUrl} onChange={event => { setBaseUrl(event.target.value); clearCatalog() }} required /></label>}
        </>}
        {!source && <label>API key {option.kind === 'compatible' && <span className="muted">(optional)</span>}<input name="key" type="password" autoComplete="off" onChange={clearCatalog} required={option.kind !== 'compatible'} /></label>}
        {showCatalog ? <label>Available models<select value={model} onChange={event => { setModel(event.target.value); setListedModel(true); setError('') }}>
          <option value="" disabled>Choose a model</option>
          {catalog?.map(item => <option key={item.id} value={item.id}>{item.label && item.label !== item.id ? item.label + ' · ' + item.id : item.id}</option>)}
        </select></label> : <label>Model ID<input name="model" list="discovered-models" value={model} onChange={event => { setModel(event.target.value); setListedModel(false); setError('') }} />
          <datalist id="discovered-models">{!overSsh && preset?.baseUrl === baseUrl && preset.models.map(item => <option value={item} key={item} />)}</datalist></label>}
        {onModels && <div className="catalog-actions">
          <button type="button" className="quiet" onClick={event => { if (event.currentTarget.form) void submit(event.currentTarget.form, false) }}>
            {pending === 'catalog' ? 'Loading models…' : catalog?.length ? 'Refresh models' : 'Load models'}
          </button>
          {catalog?.length ? <button type="button" className="plain-link" onClick={() => {
            if (manual && !catalog.some(item => item.id === model)) setModel('')
            setManual(!manual)
            setError('')
          }}>{showCatalog ? 'Enter model ID' : 'Choose from catalog'}</button> : null}
        </div>}
        {option.kind === 'compatible' && <details open={mode === 'disabled' || undefined}><summary>Model options</summary>
          <label>Thinking mode<select aria-label="Thinking mode" value={mode} onChange={event => setThinking(event.target.value as 'default' | 'disabled')}>
            <option value="default">Server default</option><option value="disabled">Direct responses (vLLM / Qwen)</option>
          </select></label>
        </details>}
        {error && <p role="alert" className="callout warning">{error}</p>}
      </fieldset>
      <footer className="modal-footer"><button type="button" className="quiet" onClick={onClose} disabled={Boolean(pending)}>Cancel</button>
        <button className="primary" disabled={Boolean(pending) || Boolean(showCatalog && !model)}>{pending === 'connect' ? 'Connecting…' : source ? 'Add model' : 'Connect'}<ChevronRight size={16} /></button></footer>
    </form>
  </Modal>
}

function ReconnectProvider({ provider, close, save }: { provider: Provider; close: () => void; save: (key: string) => Promise<void> }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  return <Modal title={'Reconnect ' + provider.name} close={() => { if (!pending) close() }}>
    <form onSubmit={async event => {
      event.preventDefault()
      if (pending) return
      const key = String(new FormData(event.currentTarget).get('key') ?? '')
      setPending(true)
      setError('')
      try { await save(key) }
      catch (cause) { setError((cause as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')) }
      finally { setPending(false) }
    }}>
      <div className="provider-form">
        <p className="muted">{provider.model}</p>
        <label>API key<input name="key" type="password" autoComplete="off" placeholder="Use saved key" disabled={pending} /></label>
        {error && <p role="alert" className="callout warning">{error}</p>}
      </div>
      <footer className="modal-footer"><button className="quiet" type="button" disabled={pending} onClick={close}>Cancel</button>
        <button className="primary" disabled={pending}>{pending ? 'Reconnecting…' : 'Reconnect'}</button></footer>
    </form>
  </Modal>
}
