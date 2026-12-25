// SPDX-License-Identifier: AGPL-3.0-or-later
import { createContext, use } from 'react'

/** Whether there is a newer version, for the mark in the menu. */
export const NewsContext = createContext(false)
export const useNews = () => use(NewsContext)
