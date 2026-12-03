import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowDownToLine, ArrowRight, BookOpen, ChevronDown, ChevronRight, CircleHelp, CirclePause, Clock3, CloudOff,
  DraftingCompass, FileText, FolderOpen, GitBranch, Globe2, Layers3, LayoutTemplate, Network, PanelRight, Pencil, Play, Plus,
  MessageSquare, Plug, Puzzle, Radio, Search, ShieldCheck, SlidersHorizontal, Square, Workflow as WorkflowIcon, X,
} from 'lucide-react'
import type { Command, Definition, DesktopBridge, Result, Run, Snapshot, SwarmSource } from '../shared/protocol.js'
import { sourceCountLimit, sourcesTextLimit } from '../shared/protocol.js'
import type { SelectedRepository } from '../shared/coding.js'
import type { RemoteExecution } from '../shared/workers.js'
import type { SwarmTopology } from '../shared/topology.js'
import type { ResearchConfig } from '../shared/research.js'
import type { AssignmentModels, LaneModel } from '../shared/assignment-models.js'
import { assignmentWorkers, canChangeReviewModel } from '../shared/assignment-models.js'
import { teamSettingsFromRun } from '../shared/swarm-setup.js'
import type { SwarmTeamSettings } from '../shared/swarm-setup.js'
import { sample, starterTemplates } from '../shared/templates.js'
import { discoveredProviders } from '../shared/local-models.js'
import { Artifacts, Blocked, Graph, Status, Timeline } from './Swarm.js'
import { download, Editor, Inspector, Modal } from './Editor.js'
import { Connections } from './Connections.js'
import { BrowserPane } from './BrowserPane.js'
import { ResearchSources } from './Research.js'
import { ToolEvidence } from './ToolEvidence.js'
import { ReplayNotice } from './ReplayTransport.js'
import { Repositories } from './Repositories.js'
import { SwarmRoom } from './SwarmRoom.js'
import type { CsvAttachment } from './SwarmRoom.js'
import { Observe } from './Observe.js'
import { Institution } from './Institution.js'
import { Institutions } from './Institutions.js'
import { LiveSources, useLiveSources } from './LiveSources.js'
import { Workspaces } from './Workspaces.js'
import { McpAppsPage, McpAppsProvider, McpEvidenceContext } from './McpApps.js'
import type { McpConnector } from './McpApps.js'
import { CodeChanges } from './CodeChanges.js'
import { AssignmentModelSettings } from './AssignmentModelSettings.js'
import { SwarmSetupDialog, SwarmSetups } from './SwarmSetups.js'
import type { SetupAction } from './SwarmSetups.js'
import { observationAt, observeRun } from '../shared/observation.js'
import { InstitutionControl } from '../shared/institution-client.js'
import { readSwarmRecording, recordingBytes, swarmRecording } from '../shared/recording.js'
import type { SwarmRecording } from '../shared/recording.js'
import type { RecordingTab, WorkbenchLocation } from '../shared/workbench-session.js'
import '@fontsource-variable/plus-jakarta-sans'
import '@fontsource-variable/jetbrains-mono'
import './styles.css'
import './workbench.css'

declare global { interface Window { omnicog?: DesktopBridge } }

const initial: Snapshot = { runs: [sample], providers: [], templates: starterTemplates, workspaces: [], workers: [] }
const browserInstitution = document.querySelector('meta[name="omnicog-institution-service"][content="same-origin"]')
  ? new InstitutionControl(location.origin) : undefined
const sendBrowserInstitution: DesktopBridge['institutionControl'] | undefined = browserInstitution
  ? command => browserInstitution.command(command) : undefined
const mainNav = [
  { id: 'swarms', title: 'Swarms', icon: Network },
  { id: 'live', title: 'Live swarms', icon: Radio },
  { id: 'institutions', title: 'Institutions', icon: ShieldCheck },
  { id: 'templates', title: 'Templates', icon: Layers3 },
  { id: 'repositories', title: 'Repositories', icon: GitBranch },
  { id: 'apps', title: 'MCP Apps', icon: Puzzle },
  { id: 'connections', title: 'Connections', icon: Plug },
] as const
const tabs = [
  { id: 'observe', label: 'Observe', icon: Radio },
  { id: 'institution', label: 'Institution', icon: ShieldCheck },
  { id: 'workspaces', label: 'Custom views', icon: LayoutTemplate },
  { id: 'room', label: 'Full conversation', icon: MessageSquare },
  { id: 'graph', label: 'Network', icon: Network },
  { id: 'timeline', label: 'Timeline', icon: Clock3 },
  { id: 'artifacts', label: 'Artifacts', icon: FileText },
  { id: 'sources', label: 'Evidence', icon: BookOpen },
  { id: 'changes', label: 'Code changes', icon: GitBranch },
] as const
type Page = typeof mainNav[number]['id']
type Tab = typeof tabs[number]['id']
type Edit = { definition?: Definition; run?: Run }
type OpenRecording = RecordingTab & { file?: SwarmRecording }
type WorkbenchStartup = { snapshot: Snapshot; location?: WorkbenchLocation; recordings: OpenRecording[]; problem?: string }
const quickShortcut = /Mac/.test(navigator.userAgent) ? '⌘ K' : 'Ctrl K'

function App({ startup }: { startup: WorkbenchStartup }) {
  const desktop = window.omnicog
  const restored = startup.location
  const [data, setData] = useState(startup.snapshot)
  const [page, setPage] = useState<Page>(restored?.page ?? 'swarms')
  const [tab, setTab] = useState<Tab>(restored?.tab ?? 'observe')
  const [selected, setSelected] = useState(restored?.selected ?? sample.id)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [inspected, setInspected] = useState<string | null>(null)
  const [palette, setPalette] = useState(false)
  const [search, setSearch] = useState('')
  const [paletteIndex, setPaletteIndex] = useState(0)
  const [popup, setPopup] = useState<'runs' | 'views' | 'tools' | null>(null)
  const [browserOpen, setBrowserOpen] = useState(restored?.browser ?? false)
  const [conversationOpen, setConversationOpen] = useState(restored?.conversation ?? false)
  const [boardOpen, setBoardOpen] = useState(restored?.board ?? false)
  const [workspaceOpened, setWorkspaceOpened] = useState(restored?.tab === 'workspaces')
  const [replayTime, setReplayTime] = useState<number | null>(restored?.cursor ?? null)
  const [watchAgent, setWatchAgent] = useState(restored?.agent)
  const [lane, setLane] = useState(restored?.lane ?? '')
  const [boardChannel, setBoardChannel] = useState(restored?.channel)
  const [boardThread, setBoardThread] = useState(restored?.thread)
  const [layoutId, setLayoutId] = useState(restored?.layout)
  const [starting, setStarting] = useState(false)
  const [draft, setDraft] = useState('')
  const [draftNumber, setDraftNumber] = useState(0)
  const [mcpDraftId, setMcpDraftId] = useState<string>()
  const [draftProviderId, setDraftProviderId] = useState('')
  const [reconnectResearch, setReconnectResearch] = useState(false)
  const [preparingFollowUp, setPreparingFollowUp] = useState(false)
  const [repository, setRepository] = useState<SelectedRepository>()
  const [dataset, setDataset] = useState<CsvAttachment>()
  const [sources, setSources] = useState<SwarmSource[]>([])
  const [execution, setExecution] = useState<RemoteExecution>()
  const [assignmentModels, setAssignmentModels] = useState<AssignmentModels>()
  const [reviewSettings, setReviewSettings] = useState<{ runId: string; revision: number }>()
  const [teamSize, setTeamSize] = useState<number>()
  const [topology, setTopology] = useState<SwarmTopology>()
  const [workerLanes, setWorkerLanes] = useState<(string | null)[]>()
  const [laneModels, setLaneModels] = useState<LaneModel[]>()
  const [setupAction, setSetupAction] = useState<SetupAction>()
  const [setupSaved, setSetupSaved] = useState(false)
  const [mcpConnector, setMcpConnector] = useState<McpConnector>()
  const [research, setResearch] = useState<ResearchConfig | null>()
  const [liveMcpTool, setLiveMcpTool] = useState<string>()
  const [researchTab, setResearchTab] = useState<string>()
  const [help, setHelp] = useState(false)
  const [confirmStop, setConfirmStop] = useState(false)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [controlling, setControlling] = useState(false)
  const [recordings, setRecordings] = useState(startup.recordings)
  const [recordingProblem, setRecordingProblem] = useState(startup.problem ?? '')
  const [reading, setReading] = useState(false)
  const recordingInput = useRef<HTMLInputElement>(null)
  const recordingSequence = useRef(0)
  const followUpSequence = useRef(0)
  const snapshots = useRef(0)
  const browserTrigger = useRef<HTMLElement | null>(null)
  const run = data.runs.find(candidate => candidate.id === selected) ?? data.runs.at(-1) ?? sample
  const recording = recordings.find((entry): entry is OpenRecording & { file: SwarmRecording } =>
    entry.id === selected && Boolean(entry.file))
  const observation = useMemo(() => {
    const observed = recording ? { ...recording.file.observation, source: 'recorded' as const } :
      observeRun(run, new Map(data.providers.map(provider => [provider.id, provider.model])))
    return boardChannel && observed.channels.some(channel => channel.id === boardChannel)
      ? { ...observed, currentChannel: boardChannel } : observed
  }, [recording, boardChannel, run, data.providers])
  const displayed = useMemo(() => replayTime === null ? observation : observationAt(observation, replayTime), [observation, replayTime])
  const thread = useMemo(() => boardThread ? {
    id: boardThread,
    messages: displayed.messages.filter(post => post.id === boardThread || post.thread === boardThread),
  } : undefined, [boardThread, displayed.messages])
  const inRun = page === 'swarms' && !starting
  const inObservatory = inRun && tab === 'observe'
  const live = useLiveSources(desktop, page === 'live', restored?.live)
  const attached = page === 'live' ? live.observed : undefined
  const immersive = inObservatory || Boolean(attached && !live.custom)
  const observing = attached ?? (inRun ? observation : undefined)
  const replaying = (attached ? live.cursor : replayTime) !== null
  const delayed = Boolean(attached && !live.result.ended && (live.result.error || live.pollError))
  const currentLive = observing?.live && !replaying && !delayed
  const runLabel = replaying ? 'Replay' : delayed ? 'Delayed' : currentLive ? 'Live'
    : attached ? (live.result.ended ? 'Last capture' : 'Released') : recording || run.sample ? 'Recorded' : run.status === 'complete' ? 'Completed' : run.status
  const agentCount = attached ? live.displayed?.agents.length ?? 0 : recording?.file.observation.source === 'legion' ? displayed.agents.length
    : displayed.agents.filter(agent => agent.kind === 'worker' || agent.kind === 'verifier').length
  const attachedSources = recording ? recording.file.sources : run.definition.sources
  const hasEvidence = Boolean(observation.research || observation.mcpReceipts?.length || attachedSources?.length)
  const visibleTabs = recording ? tabs.filter(item => ['observe', 'workspaces'].includes(item.id) ||
    (item.id === 'sources' && hasEvidence) || (item.id === 'institution' && observation.institution)) : tabs.filter(item =>
    (item.id !== 'institution' || observation.institution) && (item.id !== 'changes' || run.repository) &&
    (item.id !== 'sources' || hasEvidence) && (item.id !== 'graph' || !run.mode))
  const openPlanUsage = desktop ? () => { void desktop.chatgpt({ type: 'usage' }).catch(cause => setError((cause as Error).message)) } : undefined

  useEffect(() => {
    if (!desktop?.workbench || starting) return
    void desktop.workbench({ type: 'location', location: {
      page, selected, tab, cursor: replayTime, agent: watchAgent, lane, channel: boardChannel, thread: boardThread,
      layout: layoutId, board: boardOpen, conversation: conversationOpen, browser: browserOpen, live: live.location,
    } }).catch(() => undefined)
  }, [desktop, starting, page, selected, tab, replayTime, watchAgent, lane, boardChannel, boardThread,
    layoutId, boardOpen, conversationOpen, browserOpen, live.location])

  const refresh = useCallback(async () => {
    if (!desktop) return
    const sequence = ++snapshots.current
    const next = await desktop.snapshot()
    if (sequence !== snapshots.current) return
    setData(next)
    setReady(true)
  }, [desktop])

  const discoverLocal = useCallback(async () => {
    const result = await desktop?.command({ type: 'discover' })
    return discoveredProviders(result?.discovered ?? [])
  }, [desktop])

  useEffect(() => {
    if (!desktop) return
    let finished = false
    async function poll() {
      try { await refresh() }
      catch { if (!finished) setReady(false) }
    }
    void poll()
    const unwatch = desktop.watchState(() => { void poll() })
    const timer = setInterval(() => { void poll() }, 6500)
    return () => { finished = true; unwatch(); clearInterval(timer) }
  }, [desktop, refresh])

  const command = async (input: Command): Promise<Result> => {
    if (desktop) {
      const result = await desktop.command(input, input.type === 'launchSwarm' && input.research?.signedIn ? researchTab : undefined)
      await refresh()
      return result
    }
    if (input.type === 'saveTemplate') {
      setData(current => ({ ...current, templates: [...current.templates.filter(template => template.name !== input.definition.name), input.definition] }))
      return { message: 'Template saved in this preview.' }
    }
    if (input.type === 'saveWorkspace') {
      const id = input.id ?? globalThis.crypto.randomUUID()
      setData(current => ({ ...current, workspaces: [{ id, workspace: input.workspace }, ...current.workspaces.filter(item => item.id !== id)] }))
      return { workspaceId: id }
    }
    if (input.type === 'removeWorkspace') {
      setData(current => ({ ...current, workspaces: current.workspaces.filter(item => item.id !== input.id) }))
      return {}
    }
    throw new Error('Open the desktop app to run this operation.')
  }

  async function connect(provider: Parameters<DesktopBridge['connect']>[0], key: string) {
    if (!desktop) throw new Error('Open the desktop app to connect a provider.')
    const result = await desktop.connect(provider, key)
    await refresh()
    return result
  }

  async function savedProvider(input: Parameters<DesktopBridge['savedProvider']>[0]) {
    if (!desktop) throw new Error('Open the desktop app to manage a provider.')
    const result = await desktop.savedProvider(input)
    if (input.type !== 'models') await refresh()
    return result
  }

  function selectRun(id: string) {
    followUpSequence.current++
    setPreparingFollowUp(false)
    setReviewSettings(undefined)
    if (inRun && selected === id) { setPopup(null); return }
    setPage('swarms')
    setSelected(id)
    setTab('observe')
    setPopup(null)
    setStarting(false)
    setDraft('')
    setRepository(undefined)
    setDataset(undefined)
    setSources([])
    setExecution(undefined)
    setAssignmentModels(undefined)
    setTeamSize(undefined)
    setTopology(undefined)
    clearStoredLanes()
    setSetupSaved(false)
    setResearch(undefined)
    setLiveMcpTool(undefined)
    setResearchTab(undefined)
    setWatchAgent(undefined)
    setLane('')
    setBoardChannel(undefined)
    setBoardThread(undefined)
    setLayoutId(undefined)
    setReplayTime(null)
    setBoardOpen(false)
    setConversationOpen(false)
    setWorkspaceOpened(false)
    setInspected(null)
    setError('')
  }

  const selectBoardChannel = useCallback((id: string) => {
    setBoardChannel(id)
    setBoardThread(undefined)
  }, [])

  function openRecording() {
    setPopup(null)
    recordingInput.current?.click()
  }

  function showRecording(entry: RecordingTab, file: SwarmRecording) {
    setRecordings(current => [{ ...entry, file }, ...current.filter(item => item.id !== entry.id)])
    selectRun(entry.id)
    if (file.observation.institution) setTab('institution')
    setBoardOpen(true)
  }

  async function openInstitutionExample() {
    setReading(true)
    try {
      const [{ default: journal }, { projectOrganizationJournal }] = await Promise.all([
        import('../../research/experiments/csv-reproduction/clean.jsonl?raw'), import('../runtime/org-observation.js'),
      ])
      const observation = projectOrganizationJournal(journal)
      showRecording({ id: 'recording-institution-example', title: observation.title }, swarmRecording(observation))
    } catch (cause) { setRecordingProblem((cause as Error).message) }
    finally { setReading(false) }
  }

  async function importRecording(file: File) {
    setReading(true)
    try {
      if (file.size > recordingBytes) throw new Error('Recording files can be at most 32 MiB.')
      const journal = file.name.toLowerCase().endsWith('.jsonl')
      const text = journal ? new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) : await file.text()
      let value: SwarmRecording
      let entry: RecordingTab | undefined
      if (journal && desktop?.workbench) {
        const imported = await desktop.workbench({ type: 'importJournal', text })
        if (!imported.text) throw new Error('The journal could not be converted.')
        value = readSwarmRecording(imported.text)
        entry = imported.recording
      } else {
        if (journal) {
          const { projectOrganizationJournal } = await import('../runtime/org-observation.js')
          value = swarmRecording(projectOrganizationJournal(text))
        } else value = readSwarmRecording(text)
        const title = value.observation.title.slice(0, 512)
        entry = desktop?.workbench ? (await desktop.workbench({ type: 'import', text, title })).recording
          : { id: 'recording-' + ++recordingSequence.current, title }
      }
      if (!entry) throw new Error('The recording could not be opened.')
      showRecording(entry, value)
    } catch (cause) { setRecordingProblem((cause as Error).message) }
    finally { setReading(false) }
  }

  async function visitRun(id: string) {
    const entry = recordings.find(candidate => candidate.id === id)
    if (!entry || entry.file) { selectRun(id); return }
    if (!desktop?.workbench || reading) return
    const revision = ++followUpSequence.current
    setReading(true)
    setPopup(null)
    try {
      const { text } = await desktop.workbench({ type: 'read', id })
      if (revision !== followUpSequence.current) return
      if (text === undefined) throw new Error('This recording is no longer open.')
      const file = readSwarmRecording(text)
      setRecordings(current => current.map(item => item.id === id ? { ...item, file } : item))
      selectRun(id)
    } catch (cause) {
      if (revision === followUpSequence.current) setRecordingProblem((cause as Error).message)
    } finally { setReading(false) }
  }

  async function exportRecording() {
    setPopup(null)
    try {
      let file = recording?.file
      if (attached && desktop) {
        const capture = await desktop.observe({ type: 'capture', id: attached.id })
        if (!capture.observation) throw new Error('The attachment has no observation to save.')
        file = swarmRecording(capture.observation)
      }
      file ??= swarmRecording(observation, run.definition)
      const json = JSON.stringify(file)
      if (new Blob([json]).size > recordingBytes) throw new Error('This recording exceeds the 32 MiB file limit.')
      download(file.observation.title + '.swarm-recording.json', json, 'application/json')
    } catch (cause) {
      setRecordingProblem(cause instanceof Error && cause.name !== 'ZodError' ? cause.message : 'This swarm has unsupported recording data.')
    }
  }

  async function closeRecording() {
    if (!recording) return
    const revision = followUpSequence.current
    try {
      await desktop?.workbench?.({ type: 'close', id: recording.id })
      setRecordings(current => current.filter(entry => entry.id !== recording.id))
      if (revision === followUpSequence.current) selectRun(data.runs.at(-1)?.id ?? sample.id)
    } catch (cause) { setRecordingProblem((cause as Error).message) }
  }

  const selectMember = (id: string) => setInspected(id === 'all' ? 'coordinator' : id)
  function navigate(target: Page) {
    followUpSequence.current++
    setPreparingFollowUp(false)
    setPage(target)
    setPopup(null)
    setSetupSaved(false)
    setMcpConnector(undefined)
    setError('')
  }

  function clearStoredLanes() {
    setWorkerLanes(undefined)
    setLaneModels(undefined)
  }

  function newSwarm(prompt = '', options: Partial<SwarmTeamSettings> & { repository?: SelectedRepository; dataset?: CsvAttachment; sources?: SwarmSource[]; research?: ResearchConfig | null; researchTab?: string; reconnectResearch?: boolean; liveMcpTool?: string; mcpDraftId?: string } = {}) {
    followUpSequence.current++
    setPreparingFollowUp(false)
    setPage('swarms')
    setPopup(null)
    setStarting(true)
    setDraft(prompt)
    setMcpDraftId(options.mcpDraftId)
    setDraftNumber(number => number + 1)
    setDraftProviderId(options.providerId ?? '')
    setReconnectResearch(Boolean(options.reconnectResearch))
    setRepository(options.repository)
    setDataset(options.dataset)
    setSources(options.sources ?? [])
    setExecution(options.execution)
    setAssignmentModels(options.assignmentModels)
    setTeamSize(options.teamSize)
    setTopology(options.topology)
    setWorkerLanes(options.workerLanes)
    setLaneModels(options.laneModels)
    setSetupSaved(false)
    setResearch(options.research)
    setLiveMcpTool(options.liveMcpTool)
    setResearchTab(options.researchTab)
    setTab('room')
    setError('')
  }

  function attachEvidence(source: SwarmSource, defaultObjective = '') {
    if (!starting) { newSwarm(defaultObjective, { sources: [source] }); return }
    const alreadyAttached = sources.some(item => item.name === source.name && item.text === source.text &&
      item.provenance?.capturedAt === source.provenance?.capturedAt)
    if (!alreadyAttached) {
      if (sources.length >= sourceCountLimit) return 'Remove a source from the swarm draft to attach another.'
      if (sources.reduce((size, item) => size + item.text.length, source.text.length) > sourcesTextLimit) {
        return 'These sources exceed the swarm attachment limit. Remove a source and try again.'
      }
      setSources(current => [...current, source])
    }
    if (defaultObjective) setDraft(current => current.trim() ? current : defaultObjective)
    navigate('swarms')
    setTab('room')
  }

  function connectForSwarm(prompt: string) {
    if (starting) setDraft(prompt)
    else newSwarm(prompt)
    navigate('connections')
  }

  async function followUpSwarm(original: Run) {
    const sequence = ++followUpSequence.current
    setPopup(null)
    setError('')
    if (original.repository) setPreparingFollowUp(true)
    try {
      const repository = original.repository ? (await command({ type: 'inspectSwarmRepository', runId: original.id })).repository : undefined
      if (sequence !== followUpSequence.current) return
      if (original.repository && !repository) throw new Error('The run’s coding repository is unavailable.')
      newSwarm(original.definition.objective, {
        ...teamSettingsFromRun(original), sources: original.definition.sources, repository,
        dataset: original.dataset && { sourceRunId: original.id, name: original.dataset.name, rows: original.dataset.rows.length },
        research: original.research && (original.research.signedIn ? null : { seeds: original.research.seeds, interactive: original.research.interactive }),
        reconnectResearch: original.research?.signedIn,
        liveMcpTool: original.mcpTool?.id,
      })
    } catch (cause) {
      if (sequence === followUpSequence.current) {
        setPreparingFollowUp(false)
        setError((cause as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      }
    }
  }

  async function openSource(url: string) {
    if (!desktop) throw new Error('Open the desktop app to view this page.')
    await desktop.browser({ type: 'open', url })
    showBrowser()
  }

  function showBrowser() {
    if (!browserOpen) browserTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setPopup(null)
    setBrowserOpen(true)
  }

  function hideBrowser() {
    setPopup(null)
    setBrowserOpen(false)
    const trigger = browserTrigger.current
    browserTrigger.current = null
    requestAnimationFrame(() => {
      if (trigger?.isConnected) trigger.focus()
      else document.querySelector<HTMLElement>('.workbench-actions [aria-label="Tools"]')?.focus()
    })
  }

  function attachPage(url: string, id?: string) {
    const previous = page === 'swarms' && starting && research && Boolean(research.signedIn) === Boolean(id) ? research : undefined
    const sameSession = id ? researchTab === id && previous?.seeds.every(seed => new URL(seed).origin === new URL(url).origin) : true
    const next: ResearchConfig = {
      seeds: [...new Set([url, ...(sameSession ? previous?.seeds ?? [] : [])])].slice(0, 8),
      interactive: id ? true : previous?.interactive, signedIn: id ? true : undefined,
      submitForms: sameSession ? previous?.submitForms : undefined,
    }
    if (page === 'swarms' && starting) {
      setDataset(undefined)
      setResearch(next)
      setResearchTab(id)
    } else newSwarm('', { research: next, researchTab: id })
    setBrowserOpen(false)
  }

  function selectView(view: Tab) {
    if (view === 'workspaces') setWorkspaceOpened(true)
    setTab(view)
    setPopup(null)
  }

  function showBoard() {
    selectView('observe')
    setBoardOpen(value => !inObservatory || !value)
  }

  const connectWorker: DesktopBridge['connectWorker'] | undefined = desktop && ready ? async (config, token) => {
    const result = await desktop.connectWorker(config, token)
    await refresh()
    return result
  } : undefined

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearch('')
        setPaletteIndex(0)
        setPalette(current => !current)
      }
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'b' && desktop) {
        event.preventDefault()
        if (browserOpen) hideBrowser()
        else showBrowser()
      }
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        if (popup) setPopup(null)
        else if (browserOpen) hideBrowser()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [desktop, browserOpen, popup])

  async function control(action: 'pause' | 'resume' | 'cancel') {
    if (recording) return
    setControlling(true)
    setError('')
    try {
      await command({ type: 'control', runId: run.id, action })
      setConfirmStop(false)
    } catch (cause) { setError((cause as Error).message) }
    finally { setControlling(false) }
  }

  const commands = [
    { title: 'New swarm', key: 'new', icon: Plus, action: () => newSwarm() },
    { title: 'Open recording', key: 'open-recording', icon: FolderOpen, action: openRecording },
    ...(desktop ? [{ title: 'Open browser panel', key: 'browser', icon: Globe2, action: showBrowser }] : []),
    ...mainNav.map(item => ({ title: item.title, key: item.id, icon: item.icon, action: () => navigate(item.id) })),
    ...recordings.map(item => ({ title: item.title, key: item.id, icon: Clock3, action: () => { void visitRun(item.id) } })),
    ...data.runs.map(item => ({ title: item.definition.name, key: 'run-' + item.id, icon: Network, action: () => selectRun(item.id) })),
  ].filter(item => item.title.toLowerCase().includes(search.trim().toLowerCase()))

  function executeCommand(index: number) {
    if (!commands[index]) return
    setPalette(false)
    commands[index].action()
  }

  return <McpEvidenceContext.Provider value={attachEvidence}><div className={'workbench' + (immersive ? ' is-observatory' : '')}>
    <input ref={recordingInput} type="file" hidden aria-label="Recording file" accept=".json,.jsonl,application/json,application/jsonl" onChange={event => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file && !reading) void importRecording(file)
    }} />
    <header className="workbench-header">
      <button className="workbench-brand" aria-label="Run history" aria-expanded={popup === 'runs'} onClick={() => setPopup(value => value === 'runs' ? null : 'runs')}>
        <WorkflowIcon size={22} strokeWidth={1.65} /><span>Omnicog</span><ChevronDown size={12} />
      </button>
      <div className="workbench-context">
        <h1 title={inRun ? recording ? recording.file.objective : run.definition.objective : undefined}>{attached?.title ?? (inRun ? observation.title : page === 'swarms' ? 'New swarm' : mainNav.find(item => item.id === page)?.title)}</h1>
        {observing && <><span className={'run-mode' + (currentLive ? ' live' : '')}><i />{runLabel}</span>
          <span className="workbench-agent-count">{agentCount.toLocaleString()} {agentCount === 1 ? 'agent' : 'agents'}</span></>}
      </div>
      <div className="workbench-actions">
        {inRun && <>
          {!inObservatory && <button className="workbench-control" onClick={() => selectView('observe')} title="Open observatory"><Radio size={16} /><span>Observe</span></button>}
          {inObservatory && !recording && <button className="workbench-control" aria-label="Conversation" aria-expanded={conversationOpen} onClick={() => setConversationOpen(value => !value)} title="Conversation"><MessageSquare size={16} /><span>Conversation</span></button>}
          <button className="workbench-control" aria-label="Board" aria-expanded={inObservatory && boardOpen} onClick={showBoard} title="Message board"><PanelRight size={16} /><span>Board</span></button>
          <button className="workbench-control" aria-label="Views" aria-expanded={popup === 'views'} onClick={() => setPopup(value => value === 'views' ? null : 'views')} title="Views"><LayoutTemplate size={16} /><span>Views</span></button>
          {!recording && run.status === 'running' && <button className="workbench-control workbench-icon" aria-label="Pause" disabled={controlling} onClick={() => void control('pause')} title="Pause swarm"><CirclePause size={17} /></button>}
          {!recording && run.status === 'paused' && <button className="workbench-control workbench-icon" aria-label="Resume" disabled={controlling} onClick={() => void control('resume')} title="Resume swarm"><Play size={16} /></button>}
          {!recording && !replaying && canChangeReviewModel(run) && <button className="workbench-control" aria-label="Review model"
            title="Change the review model" onClick={() => setReviewSettings({ runId: run.id, revision: run.revision })}><ShieldCheck size={16} /><span>Review model</span></button>}
        </>}
        {attached && <>
          {live.custom && <button className="workbench-control" aria-label="Observe" onClick={live.showObservatory} title="Open observatory"><Radio size={16} /><span>Observe</span></button>}
          <button className="workbench-control" aria-label="Board" aria-expanded={!live.custom && live.board} onClick={live.showBoard} title="Message board"><PanelRight size={16} /><span>Board</span></button>
          <button className="workbench-control" aria-label="Views" aria-expanded={popup === 'views'} onClick={() => setPopup(value => value === 'views' ? null : 'views')} title="Views"><LayoutTemplate size={16} /><span>Views</span></button>
        </>}
        <button className="workbench-control" aria-label="Tools" aria-expanded={popup === 'tools'} onClick={() => setPopup(value => value === 'tools' ? null : 'tools')} title="Tools"><SlidersHorizontal size={16} /><span>Tools</span></button>
      </div>
      {popup && <button className="workbench-scrim" aria-label="Dismiss menu" onClick={() => setPopup(null)} />}
      {popup === 'runs' && <section className="workbench-popover workbench-runs" aria-label="Run history">
        <button className="workbench-menu-action" onClick={() => newSwarm()}><Plus size={17} /> New swarm</button>
        <button className="workbench-menu-action" disabled={reading} onClick={openRecording}><FolderOpen size={16} /> Open recording</button>
        <div className="workbench-history">
          {data.mcpDrafts?.map(item => <div className="workbench-draft-row" key={item.id}>
            <button className="workbench-menu-action history-run" onClick={() => newSwarm(item.objective, {
              mcpDraftId: item.id, topology: item.topology, teamSize: item.teamSize,
            })}><FileText size={16} /><span><span className="workbench-draft-title">{item.objective.slice(0, 120)}</span><small>{item.origin === 'plugin' ? 'Local plugin draft' : 'MCP draft'}</small></span></button>
            <button className="icon-button" aria-label="Dismiss MCP draft" onClick={() => void command({ type: 'dismissMcpDraft', id: item.id })
              .catch(cause => setError((cause as Error).message))}><X size={15} /></button>
          </div>)}
          {live.observed && <button className="workbench-menu-action history-run" aria-current={attached ? 'page' : undefined} onClick={() => navigate('live')}><Radio size={16} /><span>{live.observed.title}<small>Legion attachment</small></span></button>}
          {recordings.map(entry => <button className="workbench-menu-action history-run" key={entry.id} aria-current={inRun && selected === entry.id ? 'page' : undefined}
            onClick={() => void visitRun(entry.id)}><Clock3 size={16} /><span>{entry.title}<small>Recording</small></span></button>)}
          {data.runs.map(candidate => <button className="workbench-menu-action history-run" key={candidate.id} aria-current={inRun && candidate.id === run.id ? 'page' : undefined}
            onClick={() => selectRun(candidate.id)}><Network size={16} /><span>{candidate.definition.name}<small>{candidate.sample ? 'Recorded sample' : candidate.status}</small></span></button>)}
        </div>
        <div className="workbench-menu-footer"><span className="workspace-state"><i className={ready ? 'live' : ''} />{ready ? 'Runtime connected' : desktop ? 'Connecting to runtime' : 'Offline sample'}</span></div>
      </section>}
      {popup === 'views' && <nav className="workbench-popover workbench-views" aria-label="Swarm views">
        {attached ? <>
          <button className="workbench-menu-action" aria-current={!live.custom ? 'page' : undefined} onClick={() => { live.showObservatory(); setPopup(null) }}><Radio size={16} /> Observe</button>
          <button className="workbench-menu-action" aria-current={live.custom ? 'page' : undefined} onClick={() => { live.showCustom(); setPopup(null) }}><LayoutTemplate size={16} /> Custom views</button>
        </> : visibleTabs.map(item => <button className="workbench-menu-action" key={item.id} aria-current={tab === item.id ? 'page' : undefined} onClick={() => selectView(item.id)}><item.icon size={16} />{item.label}</button>)}
      </nav>}
      {popup === 'tools' && <nav className="workbench-popover workbench-tools" aria-label="Tools">
        {desktop && <button className="workbench-menu-action" onClick={browserOpen ? hideBrowser : showBrowser}><Globe2 size={16} />{browserOpen ? 'Dismiss browser' : 'Browser'}</button>}
        {mainNav.filter(item => item.id !== 'swarms' || page !== 'swarms').map(item => <button className="workbench-menu-action" key={item.id} aria-current={page === item.id ? 'page' : undefined} onClick={() => navigate(item.id)}><item.icon size={16} />{item.title}</button>)}
        <button className="workbench-menu-action" onClick={() => { setPopup(null); setSearch(''); setPaletteIndex(0); setPalette(true) }}><Search size={16} /> Quick switch <kbd>{quickShortcut}</kbd></button>
        {inRun && <div className="workbench-menu-footer">
          <button className="workbench-menu-action" onClick={() => void exportRecording()}><ArrowDownToLine size={16} /> Save recording</button>
          {recording && <button className="workbench-menu-action" onClick={() => void closeRecording()}><Square size={14} /> Close recording</button>}
          {!recording && <>
          {(run.mode || run.dataset) && ['complete', 'canceled'].includes(run.status) && <button className="workbench-menu-action" disabled={preparingFollowUp} onClick={() => void followUpSwarm(run)}><MessageSquare size={16} /> Follow up</button>}
          {desktop && ready && !run.sample && run.providerId && (run.mode || run.dataset) && <button className="workbench-menu-action" onClick={() => {
            setPopup(null)
            setSetupAction({ type: 'save', runId: run.id, name: run.definition.name })
          }}><Layers3 size={16} /> Save team setup</button>}
          {!run.mode && !run.dataset && <button className="workbench-menu-action" onClick={() => { setPopup(null); setEdit({ definition: run.definition, run: ['running', 'paused'].includes(run.status) ? run : undefined }) }}><Pencil size={16} />{['running', 'paused'].includes(run.status) ? 'Edit workflow' : 'Use as template'}</button>}
          {['running', 'paused'].includes(run.status) && <button className="workbench-menu-action" onClick={() => { setPopup(null); setConfirmStop(true) }}><Square size={14} /> Cancel run</button>}
          <button className="workbench-menu-action" onClick={() => { setPopup(null); download(run.definition.name + '.run.json', JSON.stringify(run, null, 2), 'application/json') }}><ArrowDownToLine size={16} /> Export run</button>
          </>}
        </div>}
        {page === 'live' && desktop && <div className="workbench-menu-footer">
          {attached && <button className="workbench-menu-action" disabled={live.working} onClick={() => void exportRecording()}><ArrowDownToLine size={16} /> Save recording</button>}
          {(live.result.sources.length > 1 || (live.result.ended && live.result.sources.length > 0)) && <label className="workbench-source-picker">Legion swarm<select aria-label="Select Legion swarm" value={live.result.ended ? '' : attached?.id ?? ''} disabled={live.working} onChange={event => { void live.submit({ type: 'select', id: event.target.value }); setPopup(null) }}>
            {live.result.ended && <option value="" disabled>Choose a live swarm</option>}
            {live.result.sources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}
          </select></label>}
          <button className="workbench-menu-action" disabled={live.working} onClick={() => { live.openConnection(); setPopup(null) }}><Plug size={16} />{live.connected ? 'Change connection' : 'Connect live swarm'}</button>
          {live.connected && <button className="workbench-menu-action" disabled={live.working} onClick={() => { void live.submit({ type: 'disconnect' }); setPopup(null) }}><Square size={14} /> Disconnect</button>}
        </div>}
        <button className="workbench-menu-action" onClick={() => { setPopup(null); setHelp(true) }}><CircleHelp size={16} /> Help</button>
      </nav>}
    </header>
    <div className={'workbench-body' + (browserOpen ? ' has-browser' : '')}>
      <main className={'workbench-main' + (immersive ? ' immersive' : '')}>
      <div className={immersive ? 'observatory-space' : 'content'}>
        {page === 'swarms' && starting && <div className="new-swarm">
          <SwarmRoom key={draftNumber} starting canReview={Boolean(desktop && ready)} draft={{ objective: draft, setObjective: setDraft, providerId: draftProviderId, setProvider: setDraftProviderId, reconnectResearch, mcpDraftId }} providers={data.providers} workers={data.workers} command={command} onRun={selectRun} onConnect={connectForSwarm} onReport={selectMember} onBoard={showBoard} onPlanUsage={openPlanUsage}
            discoverLocal={desktop && ready ? discoverLocal : undefined} connectLocal={desktop && ready ? provider => connect(provider, '') : undefined}
            dataset={dataset} onDataset={desktop && ready ? input => {
              setDataset(input)
              if (input) { setResearch(undefined); setResearchTab(undefined); clearStoredLanes() }
            } : undefined}
            sources={sources} onRemoveSource={index => setSources(current => current.filter((_, position) => position !== index))}
            assignmentModels={assignmentModels} onAssignmentModels={setAssignmentModels} swarmPlanning={data.swarmPlanning}
            selectedRepository={repository} onRepository={source => {
              setRepository(source)
              if (source) { setExecution(undefined); setLiveMcpTool(undefined); setLaneModels(undefined) }
            }} chooseRepository={desktop?.chooseCodingRepository} execution={execution} onExecution={setExecution} teamSize={teamSize} onTeamSize={setTeamSize} topology={topology} onTopology={setTopology}
            workerLanes={workerLanes} laneModels={laneModels} onClearLanes={clearStoredLanes} research={research} onResearch={desktop && ready ? setResearch : undefined}
            liveMcpTool={liveMcpTool} onLiveMcpTool={desktop && ready ? setLiveMcpTool : undefined} />
        </div>}
        {inRun && <div className={'run-workspace' + (inObservatory ? ' is-immersive' : ' page-stack')}>
          <div className="run-alerts">{!recording && <Blocked run={run} />}{preparingFollowUp && <p className="callout" role="status">Checking the coding repository…</p>}{error && <p className="callout warning" role="alert">{error}</p>}
            {setupSaved && <div className="callout team-setup-actions" role="status">
              Team setup saved.
              <button className="plain-link" onClick={() => navigate('templates')}>Open Team setups</button>
              <button className="icon-button" aria-label="Dismiss setup confirmation" onClick={() => setSetupSaved(false)}><X size={14} /></button>
            </div>}
          </div>
          <div className="observatory-canvas" hidden={!inObservatory}>
            <Observe key={recording?.id ?? run.id} data={observation} active={inObservatory} run={recording ? undefined : run} command={recording ? undefined : command}
              openTranscript={!recording && replayTime === null ? selectMember : undefined} openPage={recording ? undefined : openSource}
              onChannel={selectBoardChannel} onThread={setBoardThread} loadedThread={thread}
              laneFilter={{ lane, select: setLane }}
              observatory={{ cursor: replayTime, seek: setReplayTime, agent: watchAgent, select: setWatchAgent, board: boardOpen,
                openBoard: () => setBoardOpen(true), closeBoard: () => setBoardOpen(false) }} />
          </div>
          {tab === 'institution' && <Institution history={observation} displayed={displayed} position={{ cursor: replayTime, seek: setReplayTime }} />}
          {workspaceOpened && <div hidden={tab !== 'workspaces'}>
            <Workspaces key={recording?.id ?? run.id} observation={displayed} offline={Boolean(recording)} selection={{ agent: watchAgent, select: setWatchAgent }}
              initialWorkspaceId={layoutId} onWorkspaceSelection={setLayoutId}
              timeline={{ history: observation, cursor: replayTime, seek: setReplayTime, active: tab === 'workspaces' }}
              openPage={!recording && replayTime === null ? openSource : undefined} providers={recording ? [] : data.providers} saved={data.workspaces}
              onChannel={recording && tab === 'workspaces' ? selectBoardChannel : undefined} onThread={recording ? setBoardThread : undefined} loadedThread={thread}
              run={recording ? undefined : run} command={command} openAgent={!recording && replayTime === null ? selectMember : undefined} connect={() => navigate('connections')} />
          </div>}
          {!recording && <div className={inObservatory ? 'conversation-drawer' : 'full-conversation'} hidden={tab !== 'room' && !(inObservatory && conversationOpen)}>
            <SwarmRoom key={run.id} run={run} providers={data.providers} workers={data.workers} command={command} onRun={selectRun} onConnect={connectForSwarm} onReport={selectMember}
              onBoard={showBoard} onPlanUsage={openPlanUsage} compact={inObservatory} revealed={tab === 'room' || (inObservatory && conversationOpen)}
              onClose={() => setConversationOpen(false)} onExpand={() => selectView('room')}
              focus={{ agent: watchAgent, select: setWatchAgent }} replayTime={replayTime} openPage={replayTime === null ? openSource : undefined} />
          </div>}
          {tab === 'graph' && <Graph run={run} onSelect={selectMember} key={run.id} />}
          {tab === 'timeline' && <Timeline run={run} onSelect={selectMember} />}
          {tab === 'artifacts' && <Artifacts run={run} onSelect={selectMember} />}
          {tab === 'sources' && <ReplayNotice cursor={replayTime} seek={setReplayTime} live={observation.live} />}
          {tab === 'sources' && displayed.research && <ResearchSources key={recording?.id ?? run.id} research={displayed.research} agents={displayed.agents} open={!recording && replayTime === null ? openSource : undefined} />}
          {tab === 'sources' && observation.mcpReceipts?.length ? <ToolEvidence key={recording?.id ?? run.id} receipts={displayed.mcpReceipts} agents={displayed.agents} /> : null}
          {tab === 'sources' && Boolean(attachedSources?.length) && <section className="panel">
            <div className="panel-title"><span><FileText size={16} /> Attached sources</span></div>
            <div className="inspector">{attachedSources?.map((item, index) => <details key={index}>
              <summary>{item.name}</summary>
              {item.provenance?.kind === 'mcp' && <p className="muted">{item.provenance.server} · {item.provenance.tool} · {new Date(item.provenance.capturedAt).toLocaleString()}</p>}
              {item.provenance?.kind === 'github-issue' && <p className="muted">GitHub issue · Captured {new Date(item.provenance.capturedAt).toLocaleString()}</p>}
              <pre>{item.text}</pre>
            </details>)}</div>
          </section>}
          {tab === 'changes' && run.repository && <CodeChanges key={run.id} run={run} command={command} git={desktop?.git} openRepositories={() => navigate('repositories')} />}
        </div>}
        {page === 'templates' && <div className="page-stack">
          <header className="page-hero"><div><h1>Templates</h1></div><button className="primary" onClick={() => setEdit({})}><Plus size={17} /> New workflow</button></header>
          <SwarmSetups setups={data.swarmSetups ?? []} providers={data.providers} edit={setSetupAction} useSetup={setup => newSwarm('', setup.settings)} />
          <h2 className="section-heading">Workflow templates</h2>
          <div className="card-grid">{data.templates.map(template => <button className="panel template-card" key={template.name} onClick={() => setEdit({ definition: template })}>
            <span className="provider-symbol"><DraftingCompass size={22} /></span><h2>{template.name}</h2><p>{template.objective}</p><span className="template-foot">{template.tasks.length} tasks<ArrowRight size={17} /></span>
          </button>)}</div>
        </div>}
        {page === 'connections' && <Connections command={command} connect={connect} providerModels={desktop?.providerModels} savedProvider={desktop ? savedProvider : undefined} providers={data.providers} workers={data.workers} connectWorker={connectWorker} startSshWorker={ready ? desktop?.sshWorker : undefined} runs={data.runs} workspaces={data.workspaces} agUi={ready ? desktop?.agUi : undefined} mcpShare={ready ? desktop?.mcpShare : undefined} desktop={Boolean(desktop && ready)} sshHosts={desktop?.sshHosts} exportPlugin={desktop?.exportPlugin} openPlugin={desktop?.openPlugin} chatgpt={desktop?.chatgpt} resumeDraft={starting ? () => navigate('swarms') : undefined} openRepositories={() => navigate('repositories')}
          openConnector={connector => { navigate('apps'); setMcpConnector(connector) }} />}
        {page === 'repositories' && <Repositories desktop={desktop} useIssueInSwarm={source => attachEvidence(source,
          'Use the attached GitHub issue to explain the request, what the selected discussion establishes, and what remains open. Cite the source links and distinguish proposals from decisions.',
        )} reviewInSwarm={source => newSwarm(
          'Review the attached GitHub pull request changes for correctness, regressions, and test coverage. Cite files and changed lines in the supplied patches. State the scope of the review, report supported findings, and identify any questions the patch leaves open.', { sources: [source] },
        )} />}
        {page === 'apps' && <McpAppsPage connector={mcpConnector} />}
        <div hidden={page !== 'institutions'}><Institutions send={desktop ? desktop.institutionControl : sendBrowserInstitution} active={page === 'institutions'}
          browser={desktop ? undefined : { openRecording, openExample: openInstitutionExample, reading }} /></div>
        <LiveSources live={live} visible={page === 'live'} desktop={desktop} providers={data.providers} saved={data.workspaces} command={command} connect={() => navigate('connections')} />
      </div>
      </main>
      {browserOpen && <BrowserPane desktop={desktop} obscured={Boolean(popup || edit || help || palette || inspected || confirmStop || recordingProblem)}
        onClose={hideBrowser} onResearch={page === 'swarms' && starting && repository ? undefined : attachPage} attach={page === 'swarms' && starting} />}
    </div>
    {palette && <Modal title="Quick switch" close={() => setPalette(false)}><div className="palette">
      <label className="palette-search"><Search size={17} /><input autoFocus aria-label="Search navigation" value={search} placeholder="Find a view or run" onChange={event => { setSearch(event.target.value); setPaletteIndex(0) }} onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); executeCommand(paletteIndex) }
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && commands.length) {
          event.preventDefault()
          setPaletteIndex(index => (index + commands.length + (event.key === 'ArrowDown' ? 1 : -1)) % commands.length)
        }
      }} /></label>
      <div>{commands.map((item, index) => <button className={'inspector-task' + (paletteIndex === index ? ' command-selected' : '')} key={item.key} onPointerMove={() => setPaletteIndex(index)} onClick={() => executeCommand(index)}><item.icon size={16} />{item.title}<ChevronRight size={14} /></button>)}</div>
      {!commands.length && <p className="muted">No matching views or runs.</p>}
    </div></Modal>}
    {edit && <Editor initial={edit.definition} run={edit.run} providers={data.providers} workers={data.workers} command={command} close={() => setEdit(null)} onStart={id => { selectRun(id); setEdit(null) }} />}
    {recordingProblem && <Modal title="Recording unavailable" close={() => setRecordingProblem('')}><p className="inspector" role="alert">{recordingProblem}</p></Modal>}
    {inspected && <Inspector run={run} id={inspected} close={() => setInspected(null)} command={command} />}
    {help && <Modal title="Omnicog workspace" close={() => setHelp(false)}><div className="inspector help">
      <p><BookOpen size={18} /> Open a named agent from the roster to read its messages and send guidance.</p>
      <p><Plug size={18} /> Connect a provider and describe a goal. The coordinator recruits the team.</p>
      <p><CloudOff size={18} /> Run history lives on this machine. Running a model sends the objective and task context to the provider selected for that task.</p>
    </div></Modal>}
    {setupAction && <SwarmSetupDialog action={setupAction} command={command} close={() => setSetupAction(undefined)} saved={() => {
      if (setupAction.type === 'save') setSetupSaved(true)
      setSetupAction(undefined)
    }} />}
    {inRun && reviewSettings?.runId === run.id && <AssignmentModelSettings reviewOnly providers={data.providers} workers={data.workers} models={run.assignmentModels}
      execution={run.execution && { ...run.execution, workers: assignmentWorkers(run, { role: 'worker' }) ?? [] }}
      close={() => setReviewSettings(undefined)} save={async models => {
        await command({ type: 'swarmReviewer', ...reviewSettings, reviewer: models?.reviewer })
        setReviewSettings(undefined)
        setError('')
      }} />}
    {confirmStop && <Modal title="Cancel this run?" close={() => setConfirmStop(false)}><div className="inspector">Completed reports stay in the run history.</div>{error && <p className="callout warning" role="alert">{error}</p>}<footer className="modal-footer"><button className="quiet" onClick={() => setConfirmStop(false)}>Keep run</button><button disabled={controlling} className="primary" onClick={() => void control('cancel')}>Cancel run</button></footer></Modal>}
  </div></McpEvidenceContext.Provider>
}

const root = createRoot(document.getElementById('root')!)

async function startWorkbench() {
  const desktop = window.omnicog
  const startup: WorkbenchStartup = { snapshot: initial, recordings: [] }
  const session = (await desktop?.workbench?.({ type: 'status' }).catch(() => undefined))?.session
  if (desktop && session) {
    startup.problem = session.problem
    startup.recordings = session.recordings
    const location = session.location
    if (location) {
      root.render(<main className="workbench-restoring" role="status">Restoring workspace…</main>)
      const recording = startup.recordings.find(entry => entry.id === location.selected)
      const snapshot = desktop.snapshot().catch(() => initial)
      if (recording) {
        try {
          const { text } = await desktop.workbench({ type: 'read', id: recording.id })
          if (text === undefined) throw new Error('This recording is no longer open.')
          recording.file = readSwarmRecording(text)
        } catch (cause) { startup.problem = (cause as Error).message }
      }
      startup.snapshot = await snapshot
      startup.location = recording?.file || startup.snapshot.runs.some(run => run.id === location.selected)
        ? location : { ...location, selected: sample.id, tab: 'observe', cursor: null, lane: '', agent: undefined,
          channel: undefined, thread: undefined, layout: undefined, board: false, conversation: false }
    }
  }
  root.render(<StrictMode><McpAppsProvider desktop={desktop}><App startup={startup} /></McpAppsProvider></StrictMode>)
}

void startWorkbench()
