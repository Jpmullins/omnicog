import { useState } from 'react'
import type { FormEvent } from 'react'
import type { AssignmentModels } from '../shared/assignment-models.js'
import type { Provider } from '../shared/protocol.js'
import type { RemoteExecution, WorkerStatus } from '../shared/workers.js'
import { Modal } from './Modal.js'

export function AssignmentModelSettings({ providers, workers, execution, models, save, close }: {
  providers: Provider[]; workers: WorkerStatus[]; execution?: RemoteExecution; models?: AssignmentModels
  save: (models?: AssignmentModels) => void; close: () => void
}) {
  const configured = models?.reviewer
  const [work, setWork] = useState(models?.workerProviderId ?? '')
  const [review, setReview] = useState(configured?.kind === 'provider' ? 'provider:' + configured.providerId
    : configured?.kind === 'worker' ? 'worker:' + configured.workerId : '')
  const [error, setError] = useState('')
  const missingWorkerModel = work && !providers.some(provider => provider.id === work)
  const missingReviewer = review && !providers.some(provider => 'provider:' + provider.id === review)
    && !workers.some(worker => 'worker:' + worker.id === review)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const reviewer: AssignmentModels['reviewer'] = review.startsWith('worker:') ? { kind: 'worker', workerId: review.slice(7) }
      : review.startsWith('provider:') ? { kind: 'provider', providerId: review.slice(9) } : undefined
    if (reviewer?.kind === 'worker' && execution?.workers.length === 1 && execution.workers[0] === reviewer.workerId) {
      setError('Choose a different review executor or add another worker to the work pool.')
      return
    }
    save(work || reviewer ? { workerProviderId: work || undefined, reviewer } : undefined)
  }

  return <Modal title="Assignment models" close={close}>
    <form onSubmit={submit}>
      <div className="provider-form">
        <label>Worker model<select value={execution ? '' : work} disabled={Boolean(execution)} onChange={event => setWork(event.target.value)}>
          <option value="">{execution ? 'Models from the execution pool' : 'Use coordinator model'}</option>
          {missingWorkerModel && <option disabled value={work}>Previous worker model unavailable</option>}
          {providers.map(provider => <option disabled={provider.available === false} key={provider.id} value={provider.id}>{provider.name} · {provider.model}</option>)}
        </select></label>
        <label>Review model<select value={review} onChange={event => { setReview(event.target.value); setError('') }}>
          <option value="">{execution ? 'Use the execution pool' : 'Use coordinator model'}</option>
          {missingReviewer && <option disabled value={review}>Previous review connection unavailable</option>}
          <optgroup label="Model connections">{providers.map(provider => <option disabled={provider.available === false}
            key={provider.id} value={'provider:' + provider.id}>{provider.name} · {provider.model}</option>)}</optgroup>
          {workers.length > 0 && <optgroup label="Paired executors">{workers.map(worker => <option disabled={!worker.online}
            key={worker.id} value={'worker:' + worker.id}>{worker.name} · {worker.model}</option>)}</optgroup>}
        </select></label>
        {review.startsWith('worker:') && <p className="muted">The selected executor is reserved for reviews.</p>}
        {error && <p className="callout warning" role="alert">{error}</p>}
      </div>
      <footer className="modal-footer"><button className="quiet" type="button" onClick={close}>Cancel</button><button className="primary">Apply</button></footer>
    </form>
  </Modal>
}
