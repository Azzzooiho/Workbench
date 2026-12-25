// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Writes THIRD-PARTY.md: everything inside Workbench that others made, with
// its licence. Run "make licenses" after changing dependencies.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const list = []
const texts = (dir) =>
  readdirSync(dir)
    .filter((f) => /^(licen[cs]e|copying|notice)/i.test(f))
    .map((f) => readFileSync(path.join(dir, f), 'utf8').trim())

const lock = JSON.parse(readFileSync('web/package-lock.json', 'utf8')).packages
for (const [k, v] of Object.entries(lock)) {
  const name = k.replace('node_modules/', '')
  if (!k || v.dev || v.optional || /^(@types\/|typescript$|csstype$)/.test(name)) continue
  const dir = path.join('web', k)
  const t = texts(dir)
  if (existsSync(path.join(dir, 'dist'))) t.push(...texts(path.join(dir, 'dist')))
  list.push([name, v.version, `https://www.npmjs.com/package/${name}`, v.license, t])
}
const mods = execFileSync('go', ['list', '-deps', '-f', '{{with .Module}}{{if not .Main}}{{.Path}}|{{.Version}}|{{.Dir}}{{end}}{{end}}', './cmd/workbench'], { encoding: 'utf8' })
for (const m of [...new Set(mods.split('\n').filter(Boolean))].sort()) {
  const [name, version, dir] = m.split('|')
  list.push([name, version, `https://pkg.go.dev/${name}`, '', texts(dir)])
}
list.push(['Go', '', 'https://go.dev', 'BSD-3-Clause', texts(execFileSync('go', ['env', 'GOROOT'], { encoding: 'utf8' }).trim())])

list.push(['sherpa-onnx', 'v2.0.4', 'https://github.com/k2-fsa/sherpa-onnx', 'Apache-2.0', texts('packaging/licenses/sherpa-onnx')])
list.push(['ONNX Runtime', '', 'https://github.com/microsoft/onnxruntime', 'MIT', texts('packaging/licenses/onnxruntime')])

const out = [
  '# What others made',
  '',
  'Workbench is built with the work below. Thank you.',
  '',
  'occt-import-js reads STEP files and contains OpenCascade. Both are used unchanged under the LGPL-2.1, as a separate file (`assets/occt-import-js-*.wasm`). Their source code is at <https://github.com/kovacsv/occt-import-js> and <https://dev.opencascade.org>.',
  '',
  'Speech to text uses the voice model [Parakeet TDT 0.6b v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) by NVIDIA under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), in the form the sherpa-onnx project prepared. It is not part of Workbench: your server downloads it when you turn speech to text on.',
]
for (const [name, version, url, license, t] of list) {
  if (!t.length) throw new Error(`no licence text for ${name}`)
  out.push('', `## ${name} ${version}`.trimEnd(), '', `<${url}>${license ? `, ${license}` : ''}`, '', ...[...new Set(t)].flatMap((x) => ['```text', x.replaceAll('\r', '').replaceAll('```', "'''"), '```', '']).slice(0, -1))
}
writeFileSync('THIRD-PARTY.md', out.join('\n') + '\n')
