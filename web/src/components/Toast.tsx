// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { t } from '../lib/i18n'
import { ErrorText } from './bits'
import { ToastContext, type Say } from './useToast'

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ text?: string; undo?: () => void; error?: unknown } | null>(null)
  const timer = useRef(0)
  const say: Say = useCallback((text, undo) => {
    clearTimeout(timer.current)
    setToast(typeof text === 'string' ? { text, undo } : { error: text })
    timer.current = window.setTimeout(() => setToast(null), typeof text === 'string' ? 5000 : 12000)
  }, [])
  return (
    <ToastContext value={say}>
      {children}
      <div className={toast ? 'toast on' : 'toast'} role="status">
        {toast?.text}
        {toast?.error ? <ErrorText error={toast.error} /> : null}
        {toast?.undo && (
          <button
            onClick={() => {
              toast.undo?.()
              setToast(null)
            }}
          >
            {t('common:undo')}
          </button>
        )}
      </div>
    </ToastContext>
  )
}
