// SPDX-License-Identifier: AGPL-3.0-or-later
import { Problem } from '../api'

/** Makes a photo smaller. This also leaves out the place where it was taken. */
export async function shrink(file: Blob): Promise<Blob> {
  const img = await createImageBitmap(file).catch((e: unknown) => {
    throw new Problem('not_a_photo', String(e))
  })
  const k = Math.min(1, 2000 / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = Math.round(img.width * k)
  c.height = Math.round(img.height * k)
  c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height)
  img.close()
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Problem('not_a_photo'))), 'image/jpeg', 0.85))
}
