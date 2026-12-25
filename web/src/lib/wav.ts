// SPDX-License-Identifier: AGPL-3.0-or-later

const RATE = 16000

/** The one kind of file the speech program reads: 16-bit mono WAV at 16 kHz. */
export function wav(samples: Float32Array): ArrayBuffer {
  const b = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const word = (at: number, s: string) => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)))
  word(0, 'RIFF')
  b.setUint32(4, 36 + samples.length * 2, true)
  word(8, 'WAVEfmt ')
  b.setUint32(16, 16, true)
  b.setUint16(20, 1, true)
  b.setUint16(22, 1, true)
  b.setUint32(24, RATE, true)
  b.setUint32(28, RATE * 2, true)
  b.setUint16(32, 2, true)
  b.setUint16(34, 16, true)
  word(36, 'data')
  b.setUint32(40, samples.length * 2, true)
  samples.forEach((s, i) => b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true))
  return b.buffer
}

/** Reads any recording this browser can play, and how long it is. */
export async function decode(sound: Blob): Promise<{ wav: Blob; seconds: number }> {
  const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await sound.arrayBuffer())
  const mono = audio.getChannelData(0)
  for (let c = 1; c < audio.numberOfChannels; c++) {
    const more = audio.getChannelData(c)
    for (let i = 0; i < mono.length; i++) mono[i] = (mono[i]! * c + more[i]!) / (c + 1)
  }
  return { wav: new Blob([wav(mono)]), seconds: audio.duration }
}
