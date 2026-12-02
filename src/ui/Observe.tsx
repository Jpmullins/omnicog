import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight, ChevronRight, CircleAlert, FileText, Filter, Globe, Hash, MessageSquare,
  Radio, Search, Send, Users, X,
} from 'lucide-react'
import { mcpReceiptsAt, observedAgentsAt, researchAt } from '../shared/observation.js'
import type { Observation, ObservedMessage, ObservedState, ObserverResult } from '../shared/observation.js'
import type { Command, Result, Run } from '../shared/protocol.js'
import { replayActivity } from '../shared/replay-activity.js'
import { ResearchSources } from './Research.js'
import { ToolEvidence } from './ToolEvidence.js'
import { ReplayMessageTime, ReplayTransport, useReplayJump } from './ReplayTransport.js'
import type { ReplayPosition } from './ReplayTransport.js'

const MapView = lazy(() => import('./SwarmMap.js'))
const statusName: Record<ObservedState, string> = {
  running: 'Working', waiting: 'Standing by', queued: 'Queued', blocked: 'Needs attention', interrupted: 'Interrupted',
  offline: 'Offline', unknown: 'Unknown', complete: 'Complete', retired: 'Retired',
}
const stateClass = (state: ObservedState) => state === 'running' ? 'working'
  : ['blocked', 'interrupted', 'offline'].includes(state) ? 'attention'
  : state === 'complete' ? 'done' : 'waiting'
const elapsed = (value: number) => new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(value)
const count = (value: number) => new Intl.NumberFormat().format(value)

export type ObservationPosition = ReplayPosition & {
  agent?: string; select: (agent?: string) => void;
}
export type ObservatoryState = ObservationPosition & {
  board: boolean; closeBoard: () => void;
}
export type EarlierMessages = { load: () => void; pending: boolean }

export function Observe({ data, run, command, openTranscript, openPage, onChannel, onThread, loadedThread, earlierMessages, boardError, stale, observatory, position, laneFilter, active = true }: {
  data: Observation
  run?: Run
  command?: (input: Command) => Promise<Result>
  openTranscript?: (id: string) => void
  openPage?: (url: string) => Promise<void>
  onChannel?: (id: string) => void
  onThread?: (id?: string) => void
  loadedThread?: ObserverResult['thread']
  earlierMessages?: EarlierMessages
  boardError?: string
  stale?: boolean
  observatory?: ObservatoryState
  position?: ObservationPosition
  laneFilter?: { lane: string; select: (lane: string) => void }
  active?: boolean
}) {
  const activity = useMemo(() => replayActivity(data), [data])
  const { end } = activity
  const [localCursor, setLocalCursor] = useState<number | null>(null)
  const shared = observatory ?? position
  const cursor = shared ? shared.cursor : localCursor
  const setCursor = shared?.seek ?? setLocalCursor
  const { revision, jump } = useReplayJump(setCursor)
  const [localAgent, setLocalAgent] = useState<string>()
  const selected = shared ? shared.agent : localAgent
  const setSelected = shared?.select ?? setLocalAgent
  const [localLane, setLocalLane] = useState('')
  const selectedLane = laneFilter?.lane ?? localLane
  const setLane = laneFilter?.select ?? setLocalLane
  const [tab, setTab] = useState<'board' | 'members' | 'browser'>('board')
  const [query, setQuery] = useState('')
  const [follow, setFollow] = useState(true)
  const [channel, setChannel] = useState<string>()
  const [onlySelected, setOnlySelected] = useState(false)
  const [localThread, setLocalThread] = useState<string>()
  const thread = onThread ? loadedThread?.id : localThread
  const [messageLimit, setMessageLimit] = useState(100)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendStatus, setSendStatus] = useState('')
  const board = useRef<HTMLDivElement>(null)
  const current = cursor ?? end
  const snapshot = useMemo(() => cursor === null ? data.agents : observedAgentsAt(data, current),
    [cursor, data.agents, data.departedAgents, data.states, current])
  const roster = cursor !== null && data.departedAgents?.length ? snapshot : data.agents
  const names = useMemo(() => new Map(roster.map(agent => [agent.id, agent.name])), [roster])
  const lanes = [...new Set(roster.map(item => item.group))].sort()
  const lane = lanes.includes(selectedLane) ? selectedLane : ''
  const filteredAgents = useMemo(() => lane ? snapshot.filter(agent => agent.group === lane) : snapshot, [snapshot, lane])
  const events = useMemo(() => data.messages.filter(message => message.at <= current), [data.messages, current])
  const recent = useMemo(() => events.slice(-80), [events])
  const threadRoots = useMemo(() => new Set(events.flatMap(message => message.thread ? [message.thread] : [])), [events])
  const displayChannel = (onChannel ? data.currentChannel : channel ?? data.currentChannel) ?? data.messages.at(-1)?.channel ?? data.channels.find(room => room.name === 'general')?.id ?? data.channels[0]?.id
  const search = query.trim().toLowerCase()
  const selectedAgent = snapshot.find(agent => agent.id === selected)
  const research = data.research && (cursor === null ? data.research : researchAt(data.research, current))
  const toolActivity = data.mcpReceipts && (cursor === null ? data.mcpReceipts : mcpReceiptsAt(data.mcpReceipts, current))
  const boardEvents = thread && loadedThread?.id === thread ? loadedThread.messages.filter(message => message.at <= current) : events
  const opener = thread && boardEvents.find(message => message.id === thread && message.channel === displayChannel)
  const related = useMemo(() => boardEvents.filter(message =>
    (!displayChannel || message.channel === displayChannel)
    && (!onlySelected || !selected || message.from === selected || message.to === selected)
    && (!thread || (message.id !== thread && message.thread === thread))
    && (!search || (message.author + ' ' + message.text).toLowerCase().includes(search))), [displayChannel, boardEvents, onlySelected, search, selected, thread])
  const matches = filteredAgents.filter(agent => !search || [agent.name, agent.group, agent.state, agent.model].some(v => v?.toLowerCase().includes(search)))
  const working = filteredAgents.filter(agent => agent.state === 'running').length
  const needsAttention = filteredAgents.filter(agent => stateClass(agent.state) === 'attention').length
  const standingBy = filteredAgents.filter(agent => ['waiting', 'queued'].includes(agent.state)).length
  const canMessage = cursor === null && Boolean(run?.mode === 'swarm' && !run.sample && command && ['running', 'paused'].includes(run.status)
    && (selected === 'coordinator' || (selected && run.tasks[selected] && run.tasks[selected].status !== 'retired')))

  useEffect(() => {
    if (follow && board.current && tab === 'board') board.current.scrollTop = board.current.scrollHeight
  }, [follow, related.at(-1)?.id, tab, thread, displayChannel, observatory?.board])

  useEffect(() => {
    if (revision && board.current) board.current.scrollTop = board.current.scrollHeight
  }, [revision])

  function replayPost(at: number) {
    setQuery('')
    jump(at)
  }

  function changeChannel(id: string) {
    setChannel(id)
    setLocalThread(undefined)
    setMessageLimit(100)
    onChannel?.(id)
  }

  function showThread(id?: string) {
    setLocalThread(id)
    setMessageLimit(100)
    if (id) setOnlySelected(false)
    onThread?.(id)
  }

  function selectAgent(id: string) {
    setSelected(selected === id ? undefined : id)
    setSendStatus('')
    setDraft('')
  }

  function renderPost(message: ObservedMessage) {
    return <ObservedPost key={message.id} message={message} cursor={cursor} onReplay={replayPost}
      active={message.from === selected} selectable={names.has(message.from)} recipient={message.to && (names.get(message.to) ?? message.to)}
      onAgent={() => selectAgent(message.from)} onThread={!thread && (message.thread || threadRoots.has(message.id) || data.source === 'legion')
        ? () => showThread(message.thread ?? message.id) : undefined} />
  }

  async function send() {
    if (!draft.trim() || !selected || !run || !command || !canMessage) return
    setSending(true)
    setSendStatus('')
    try {
      await command({ type: 'swarmMessage', runId: run.id, recipient: selected, message: draft })
      setDraft('')
      setSendStatus('Message sent.')
    } catch (error) {
      setSendStatus((error as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally { setSending(false) }
  }

  const liveName = stale ? 'Connection delayed' : cursor !== null ? 'Replay'
    : data.source === 'recorded' ? 'Recorded run' : data.live ? 'Live' : 'Run history'
  const colorClass = !stale && cursor === null && data.live ? 'is-live' : ''

  return <div className={'observation' + (observatory ? ' observation-theater' : '') + (observatory?.board ? ' is-board-open' : '')}>
    <section className="observation-stage" aria-label="Swarm observation">
      {!observatory && <><div className="observation-stage-head">
        <div className="observation-stage-title"><Globe size={19} /><div><h2>Swarm view</h2><span>Agents and handoffs</span></div></div>
        <span className={'observation-status ' + colorClass}><i />{liveName}</span>
      </div>
      <div className="observation-stats" aria-label="Swarm state counts">
        <button aria-label="Show all lanes" className="observation-count" onClick={() => setLane('')}><span>Members</span><strong>{count(filteredAgents.length)}</strong></button>
        <div className="observation-count"><span><i className="working" />Working</span><strong>{count(working)}</strong></div>
        <div className="observation-count"><span><i className="waiting" />Standing by</span><strong>{count(standingBy)}</strong></div>
        <div className="observation-count"><span><i className="attention" />Needs attention</span><strong>{count(needsAttention)}</strong></div>
      </div></>}
      <div className="observation-viewport">
        <Suspense fallback={<div className="map-empty">Loading swarm map…</div>}>
          <MapView roster={roster} visible={filteredAgents} messages={recent} selected={selected} lane={lane || undefined} onSelect={selectAgent} immersive={Boolean(observatory)} />
        </Suspense>
        {!filteredAgents.length && <div className="map-empty">No agents in this view.</div>}
        <label className="map-filter"><Filter size={14} /><select aria-label="Filter swarm by lane" value={lane} onChange={event => { setLane(event.target.value); setSelected(undefined) }}>
          <option value="">All lanes</option>{lanes.map(name => <option key={name}>{name}</option>)}
        </select></label>
      </div>
      {active && <ReplayTransport activity={activity} revision={revision} position={{ cursor, seek: setCursor }}
        live={data.live} stale={stale} showMode={Boolean(observatory)} />}
      {data.stats && cursor === null && <div className="observed-runtime">
        <span>{count(data.stats.workers)} workers</span><span>{count(data.stats.queued)} pending prompts</span>
        {data.stats.cost !== undefined && <span>{data.stats.cost.toLocaleString(undefined, { style: 'currency', currency: 'USD' })} run cost</span>}
      </div>}
    </section>
    <aside className="observation-sidebar" aria-label="Swarm board and members" hidden={Boolean(observatory && !observatory.board)}>
      <div className="observation-sidebar-head">
        <button onClick={() => { setTab('board'); setQuery('') }} aria-pressed={tab === 'board'}><MessageSquare size={16} /> Message board</button>
        <button onClick={() => { setTab('members'); setQuery('') }} aria-pressed={tab === 'members'}><Users size={16} /> Members</button>
        {(research || Boolean(data.mcpReceipts?.length)) && <button onClick={() => setTab('browser')} aria-pressed={tab === 'browser'}><FileText size={16} /> Evidence</button>}
        {observatory && <button className="close-observation-board" aria-label="Close board" onClick={observatory.closeBoard}><X size={16} /></button>}
      </div>
      {selectedAgent && <div className="observed-selected">
        <span className={'member-light ' + stateClass(selectedAgent.state)} />
        <div>
          <strong>{selectedAgent.name}</strong>
          <small>{selectedAgent.group} · {statusName[selectedAgent.state]}{selectedAgent.model ? ' · ' + selectedAgent.model : ''}</small>
          {selectedAgent.executor && <small>Worker {selectedAgent.executor}</small>}
          {selectedAgent.detail && <small>{selectedAgent.detail}</small>}
          {selectedAgent.heartbeat && <small>Last heartbeat {elapsed(selectedAgent.heartbeat)}</small>}
        </div>
        {openTranscript && selectedAgent.id !== 'you' && <button className="icon-button" aria-label={'Open ' + selectedAgent.name + ' transcript'} title="Open transcript" onClick={() => openTranscript(selectedAgent.id)}><ArrowUpRight size={16} /></button>}
        <button className="icon-button" aria-label="Clear selected agent" title="Clear selected agent" onClick={() => setSelected(undefined)}><X size={15} /></button>
      </div>}
      {tab !== 'browser' && <div className="observation-board-controls">
        <label className="searchbox"><Search size={15} /><input
          aria-label={tab === 'board' ? 'Search observed messages' : 'Search observed members'}
          placeholder={tab === 'board' ? 'Search messages…' : 'Find a member…'} value={query} onChange={event => setQuery(event.target.value)} /></label>
        {tab === 'board' && <button className={'quiet ' + (follow ? 'selected' : '')} onClick={() => setFollow(!follow)} aria-pressed={follow}><Radio size={14} /> Follow</button>}
      </div>}
      {tab === 'board' && <div className="board-channel-row">
        {data.channels.length > 0 && <label><Hash size={14} /><select aria-label="Message board channel" value={displayChannel} onChange={event => changeChannel(event.target.value)}>{data.channels.map(room => <option value={room.id} key={room.id}>{room.name}</option>)}</select></label>}
        {selectedAgent && <button className="plain-link" onClick={() => setOnlySelected(!onlySelected)} aria-pressed={onlySelected}>{onlySelected ? 'Show everyone' : 'Filter to this agent'}</button>}
        {thread && <button className="plain-link" onClick={() => showThread()}>Close thread <X size={13} /></button>}
      </div>}
      {tab === 'board' && opener && <div className="observed-thread-opener" role="region" aria-label="Thread opener">{renderPost(opener)}</div>}
      {tab === 'board' ? <div className="observed-board" ref={board} aria-label="Observed message feed">
        {boardError && <p className="callout warning" role="alert">{boardError}</p>}
        {!related.length && <p className="empty">{data.source === 'legion' && !data.channels.length
          ? 'Connect Msgboard to observe channels and messages.' : thread ? 'No replies match this view.' : 'No messages match this view.'}</p>}
        {related.length > messageLimit ? <button className="plain-link" onClick={() => { setFollow(false); setMessageLimit(limit => limit + 100) }}>Show earlier messages</button>
          : earlierMessages && <button className="plain-link" disabled={earlierMessages.pending} onClick={() => {
            setFollow(false)
            setMessageLimit(limit => limit + 100)
            earlierMessages.load()
          }}>{earlierMessages.pending ? 'Loading earlier messages…' : 'Load earlier from Msgboard'}</button>}
        {related.slice(-messageLimit).map(renderPost)}
      </div> : tab === 'browser' ? <div className="observed-board observed-browser" aria-label="Swarm evidence">
        {research && <ResearchSources compact research={research} agents={snapshot} open={cursor === null ? openPage : undefined} focus={selectedAgent?.kind ? selectedAgent.id : undefined} />}
        {data.mcpReceipts?.length ? <ToolEvidence compact receipts={toolActivity} agents={snapshot} focus={selectedAgent?.kind ? selectedAgent.id : undefined} /> : null}
      </div> : <div className="observed-board" aria-label="Observed agents">
        {matches.slice(0, 160).map(agent => <button className={'observed-member ' + (selected === agent.id ? 'selected' : '')} key={agent.id} onClick={() => selectAgent(agent.id)}>
          <span className={'member-light ' + stateClass(agent.state)} /><span><strong>{agent.name}</strong><small>{agent.group} · {statusName[agent.state]}</small></span><ChevronRight size={15} />
        </button>)}
        {!matches.length && <p className="empty">No members match this view.</p>}
        {matches.length > 160 && <p className="empty">Showing 160 of {count(matches.length)} members. Search to find a specific agent.</p>}
      </div>}
      {canMessage && selectedAgent && <form className="observed-compose" onSubmit={event => { event.preventDefault(); void send() }}>
        <input aria-label={'Message ' + selectedAgent.name} placeholder={'Message ' + selectedAgent.name + '…'} value={draft} onChange={event => setDraft(event.target.value)} />
        <button className="primary" disabled={sending || !draft.trim()} aria-label="Send swarm message"><Send size={15} /></button>
        {sendStatus && <p role="status">{sendStatus}</p>}
      </form>}
    </aside>
    {cursor === null && Boolean(data.stats?.alerts?.length) && <section className="observed-alerts" aria-label="Controller alerts">
      <h3><CircleAlert size={16} /> Controller alerts</h3>
      {data.stats?.alerts?.map((alert, index) => <p key={index}>{alert}</p>)}
    </section>}
  </div>
}

function ObservedPost({ message, cursor, active, selectable, recipient, onAgent, onThread, onReplay }: {
  message: ObservedMessage; cursor: number | null; active: boolean; selectable: boolean; recipient?: string
  onAgent: () => void; onThread?: () => void; onReplay: (at: number) => void
}) {
  return <article className={'observed-post ' + (active ? 'selected' : '')}>
    <header>{selectable ? <button className="text-button" onClick={onAgent}>{message.author}</button> : <strong>{message.author}</strong>}
      {recipient && <span title={recipient}>→ {recipient}</span>}
      <ReplayMessageTime at={message.at} author={message.author} current={cursor === message.at} jump={onReplay} />
    </header>
    <p>{message.text}</p>
    {onThread && <button className="plain-link" onClick={onThread}>{message.thread ? 'View thread' : 'Open thread'} <ChevronRight size={13} /></button>}
  </article>
}
