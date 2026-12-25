// SPDX-License-Identifier: AGPL-3.0-or-later
import { createContext, use } from 'react'

/** Shows a short message, or explains an error. */
export type Say = (text: unknown, undo?: () => void) => void
export const ToastContext = createContext<Say>(() => {})
export const useToast = () => use(ToastContext)
