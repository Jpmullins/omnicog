import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'

export function Modal({ title, children, close, wide = false }: { title: string; children: ReactNode; close: () => void; wide?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => { element?.close() }
  }, [])
  return <dialog ref={dialog} className={wide ? 'modal wide' : 'modal'} aria-label={title} onCancel={event => { event.preventDefault(); close() }}>
    <header className="modal-head"><h2>{title}</h2><button onClick={close} className="icon-button" aria-label="Close dialog"><X size={19} /></button></header>
    {children}
  </dialog>
}
