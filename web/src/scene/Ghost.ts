// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import { fetchView, type Part } from '../api'
import { isSolid, pieceState } from '../lib/progress'
import { isDark } from '../lib/theme'
import { decodeView } from '../model/view'
import type { End } from './place'

interface Piece {
  part: Part
  i: number
  placed: boolean
  box: THREE.Box3
  plane: THREE.Plane
  mat: THREE.MeshStandardMaterial
  solid: THREE.Mesh
  ghost: THREE.Mesh
  shown: boolean
}
export interface Held {
  part: number
  i: number
}
/** A hole that was tapped: on the part being placed, or on another one. */
export interface Picked extends End {
  own: boolean
}
interface Skin {
  ghost: string
  rim: number
  fill: number
  plain: string
  soft: string
  key: string
  ambient: number
  sky: string
  low: string
  shade: number
}

const skin = (dark: boolean): Skin =>
  dark
    ? { ghost: '#ffcf96', rim: 0.62, fill: 0.035, plain: '#efe2cb', soft: '#ee7d31', key: '#ffd29a', ambient: 1.1, sky: '#ffe0ba', low: '#4a2412', shade: 0.55 }
    : { ghost: '#7c4a22', rim: 0.75, fill: 0.06, plain: '#46505a', soft: '#c9581a', key: '#fff1da', ambient: 1.9, sky: '#ffffff', low: '#b08a62', shade: 0.35 }
const PICK = '#ff9a3d'
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const ghostMaterial = (color: string, rim: number, fill: number) =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { c: { value: new THREE.Color(color) }, rim: { value: rim }, fill: { value: fill } },
    vertexShader: 'varying vec3 p;void main(){vec4 m=modelViewMatrix*vec4(position,1.);p=m.xyz;gl_Position=projectionMatrix*m;}',
    fragmentShader:
      'varying vec3 p;uniform vec3 c;uniform float rim,fill;void main(){vec3 n=normalize(cross(dFdx(p),dFdy(p)));float f=pow(1.-abs(dot(n,normalize(-p))),2.2);gl_FragColor=vec4(c,fill+rim*f*.55);\n#include <colorspace_fragment>\n}',
  })

const geometries = new Map<number, Promise<THREE.BufferGeometry>>()
function geometry(view: number): Promise<THREE.BufferGeometry> {
  let g = geometries.get(view)
  if (!g) {
    g = fetchView(view).then((buf) => {
      const m = decodeView(buf)
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(m.points, 3))
      geo.setIndex(new THREE.BufferAttribute(m.index, 1))
      geo.computeBoundingBox()
      geo.computeBoundingSphere()
      return geo
    })
    g.catch(() => geometries.delete(view))
    geometries.set(view, g)
  }
  return g
}

/** What decides which pieces exist and where; states are not part of it. */
const layout = (parts: Part[]) => JSON.stringify(parts.map((p) => [p.id, p.quantity, p.versions[0]?.viewId, p.color, p.material, p.placements]))

/** The see-through model that becomes solid piece by piece. */
export class Ghost {
  onPick: (part: number) => void = () => {}
  onHole: (h: Picked) => void = () => {}
  onMoved: (m: THREE.Matrix4) => void = () => {}

  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  private camera = new THREE.PerspectiveCamera(28, 1, 1, 10000)
  private orbit: OrbitControls
  private gizmo: TransformControls
  private grip = new THREE.Object3D()
  private scene = new THREE.Scene()
  private look = skin(isDark())
  private ghostMat!: THREE.ShaderMaterial
  private pickMat!: THREE.ShaderMaterial
  private pieces: Piece[] = []
  private geo = new Map<number, THREE.BufferGeometry>()
  private parts: Part[] = []
  private selected = 0
  private key = ''
  private frame = 0
  private aimed = false
  private held: (Held & { m: THREE.Matrix4 }) | null = null
  private dots: THREE.Mesh[] = []
  private dotFor: 'own' | 'other' | null = null
  private dotRadius = 0
  private resize: ResizeObserver
  private turn = 0

  constructor(private box: HTMLElement) {
    const el = this.renderer.domElement
    box.prepend(el)
    this.renderer.localClippingEnabled = true
    this.camera.up.set(0, 0, 1)
    this.orbit = new OrbitControls(this.camera, el)
    this.orbit.maxPolarAngle = Math.PI * 0.95
    this.orbit.addEventListener('change', this.draw)
    this.gizmo = new TransformControls(this.camera, el)
    this.gizmo.setSize(0.8)
    this.gizmo.addEventListener('change', this.draw)
    this.gizmo.addEventListener('dragging-changed', (e) => {
      this.orbit.enabled = !e.value
      if (!e.value && this.held) this.onMoved(this.gripToMatrix())
    })
    this.gizmo.addEventListener('objectChange', () => {
      if (this.held) this.apply(this.gripToMatrix())
    })
    let down: [number, number] | null = null
    el.addEventListener('pointerdown', (e) => (down = e.isPrimary ? [e.clientX, e.clientY] : null))
    el.addEventListener('pointerup', (e) => {
      if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 7) this.tap(e)
      down = null
    })
    this.resize = new ResizeObserver(() => this.fit())
    this.resize.observe(box)
  }

  /** Says who wants to know about taps and moves. */
  listen(to: Partial<Pick<Ghost, 'onPick' | 'onHole' | 'onMoved'>>) {
    Object.assign(this, to)
  }

  /** Shows these parts. Pieces that became solid since last time rise up. */
  async show(parts: Part[], selected: number) {
    const key = layout(parts)
    const before = new Set(this.pieces.filter((p) => p.shown).map((p) => `${p.part.id}/${p.i}`))
    const first = this.key === ''
    this.parts = parts
    this.selected = selected
    if (key !== this.key) {
      this.key = key
      const turn = ++this.turn
      const list = await Promise.all(parts.map((p) => geometry(p.versions[0]!.viewId)))
      if (turn !== this.turn) return
      this.geo = new Map(list.map((g, i) => [parts[i]!.id, g]))
      this.build()
      if (!this.aimed) this.aim()
    } else for (const x of this.pieces) x.part = parts.find((p) => p.id === x.part.id)!
    for (const x of this.pieces) {
      const rise = !first && !before.has(`${x.part.id}/${x.i}`) && isSolid(pieceState(x.part, x.i))
      this.settle(x)
      if (rise) this.rise(x)
    }
    this.draw()
  }

  private clear() {
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) for (const m of [o.material].flat() as THREE.Material[]) {
        ;(m as THREE.MeshBasicMaterial).map?.dispose()
        m.dispose()
      }
    })
    this.scene.clear()
    this.dots = []
  }

  private build() {
    this.clear()
    const s = (this.look = skin(isDark()))
    this.scene.add(new THREE.HemisphereLight(s.sky, s.low, s.ambient))
    const key = new THREE.DirectionalLight(s.key, 3.2)
    key.position.set(-300, -420, 620)
    const back = new THREE.DirectionalLight(s.sky, 0.7)
    back.position.set(400, 300, 200)
    this.scene.add(key, back, this.grip)
    this.ghostMat = ghostMaterial(s.ghost, s.rim, s.fill)
    this.pickMat = ghostMaterial(PICK, 1.1, 0.22)
    this.pieces = []
    for (const part of this.parts) {
      const g = this.geo.get(part.id)!
      for (let i = 0; i < part.quantity; i++) {
        const plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e6)
        const color = part.color || (part.material === 'TPU' ? s.soft : s.plain)
        const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.72, flatShading: true, side: THREE.DoubleSide, clippingPlanes: [plane] })
        const solid = new THREE.Mesh(g, mat)
        const ghost = new THREE.Mesh(g, this.ghostMat)
        solid.matrixAutoUpdate = ghost.matrixAutoUpdate = false
        this.scene.add(solid, ghost)
        const piece: Piece = { part, i, placed: i < part.placements.length, box: new THREE.Box3(), plane, mat, solid, ghost, shown: false }
        ghost.userData.piece = piece
        this.pieces.push(piece)
        if (piece.placed) this.put(piece, new THREE.Matrix4().fromArray(part.placements[i]!))
      }
    }
    this.lineUpLoose()
    if (this.held) {
      const h = this.piece(this.held)
      if (h) this.put(h, this.held.m)
      this.scene.add(this.gizmo.getHelper())
      this.makeDots()
    }
    const all = this.bounds()
    const size = all.getSize(new THREE.Vector3())
    const mid = all.getCenter(new THREE.Vector3())
    const shade = shadow(size, s.shade)
    shade.position.set(mid.x, mid.y, all.min.z - size.length() * 0.002)
    this.scene.add(shade)
  }

  /** Pieces without a place stand in rows in front of the rest. */
  private lineUpLoose() {
    const loose = this.pieces.filter((p) => !p.placed)
    if (!loose.length) return
    const placed = this.bounds(true)
    const some = !placed.isEmpty()
    const sizes = loose.map((p) => p.solid.geometry.boundingBox!.getSize(new THREE.Vector3()))
    const area = sizes.reduce((a, s) => a + (s.x + 8) * (s.y + 8), 0)
    const width = Math.max(some ? placed.max.x - placed.min.x : 0, Math.sqrt(area) * 1.4, ...sizes.map((s) => s.x))
    const left = some ? (placed.min.x + placed.max.x) / 2 - width / 2 : 0
    const floor = some ? placed.min.z : 0
    let x = 0
    let y = some ? placed.min.y - 25 : 0
    let deep = 0
    loose.forEach((p, i) => {
      const s = sizes[i]!
      if (x > 0 && x + s.x > width) {
        x = 0
        y -= deep + 8
        deep = 0
      }
      const lo = p.solid.geometry.boundingBox!.min
      this.put(p, new THREE.Matrix4().makeTranslation(left + x - lo.x, y - s.y - lo.y, floor - lo.z))
      x += s.x + 8
      deep = Math.max(deep, s.y)
    })
  }

  private put(p: Piece, m: THREE.Matrix4) {
    for (const o of [p.solid, p.ghost]) {
      o.matrix.copy(m)
      o.updateMatrixWorld(true)
    }
    p.box.copy(p.solid.geometry.boundingBox!).applyMatrix4(m)
  }

  private bounds(placedOnly = false) {
    const b = new THREE.Box3()
    for (const p of this.pieces) if (p.placed || !placedOnly) b.union(p.box)
    return b
  }

  private settle(p: Piece) {
    const s = pieceState(p.part, p.i)
    const on = p.part.id === this.selected
    const held = this.held?.part === p.part.id && this.held.i === p.i
    p.shown = isSolid(s)
    p.solid.visible = s !== 'todo'
    p.plane.constant = s === 'printing' ? p.box.min.z + (p.box.max.z - p.box.min.z) * 0.45 : 1e6
    p.ghost.visible = !p.shown || held
    p.ghost.material = on || held ? this.pickMat : this.ghostMat
    p.mat.emissive.set(on ? PICK : '#000')
    p.mat.emissiveIntensity = on ? 0.38 : 0
  }

  /** The piece fills from the bottom up, like a print, with a glow that fades. */
  private rise(p: Piece) {
    if (calm()) return
    const start = performance.now()
    const base = p.mat.emissiveIntensity
    p.ghost.visible = true
    const step = (now: number) => {
      if (!this.pieces.includes(p)) return
      const k = Math.min(1, Math.max(0, now - start) / 750)
      p.plane.constant = p.box.min.z + (p.box.max.z - p.box.min.z) * (1 - (1 - k) ** 3) + 0.5
      p.mat.emissive.set(PICK)
      p.mat.emissiveIntensity = Math.max(base, 0.95 * (1 - k))
      if (k < 1) requestAnimationFrame(step)
      else this.settle(p)
      this.draw()
    }
    requestAnimationFrame(step)
  }

  /** Points the camera at everything. */
  aim(camera = this.camera, target: THREE.Vector3 | null = this.orbit.target) {
    const b = this.bounds()
    if (b.isEmpty()) return
    const size = b.getSize(new THREE.Vector3())
    const mid = b.getCenter(new THREE.Vector3())
    const tall = Math.tan((camera.fov * Math.PI) / 360)
    const wide = tall * camera.aspect
    const d = new THREE.Vector3(-0.72, -1, 0.52).normalize()
    const x = new THREE.Vector3(0, 0, 1).cross(d).normalize()
    const y = d.clone().cross(x)
    let far = 0
    for (let i = 0; i < 8; i++) {
      const c = new THREE.Vector3(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5).multiply(size)
      far = Math.max(far, c.dot(d) + Math.max(Math.abs(c.dot(x)) / wide, Math.abs(c.dot(y)) / tall))
    }
    const r = size.length() / 2
    camera.near = Math.max(0.1, r / 100)
    camera.far = r * 60
    camera.position.copy(mid).addScaledVector(d, far * 1.03)
    camera.lookAt(mid)
    camera.updateProjectionMatrix()
    if (target) {
      target.copy(mid)
      this.orbit.minDistance = r * 0.1
      this.orbit.maxDistance = r * 12
      this.orbit.update()
    }
    this.aimed = true
    this.draw()
  }

  private draw = () => {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0
      this.renderer.render(this.scene, this.camera)
    })
  }

  private fit() {
    const w = this.box.clientWidth
    const h = this.box.clientHeight
    if (!w || !h) return
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.render(this.scene, this.camera)
  }

  /** The device switched between light and dark. */
  repaint() {
    this.key = ''
    void this.show(this.parts, this.selected)
  }

  private tap(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect()
    const at = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2)
    if (this.held) {
      // Fingers are wide: take the dot nearest to the tap.
      let best: THREE.Mesh | null = null
      let near = 26
      const v = new THREE.Vector3()
      for (const d of this.dots) {
        v.copy(d.position).project(this.camera)
        const far = Math.hypot(((v.x - at.x) * r.width) / 2, ((v.y - at.y) * r.height) / 2) + v.z * 0.01
        if (far < near) [best, near] = [d, far]
      }
      if (best) this.onHole({ ...(best.userData.end as End), own: this.dotFor === 'own' })
      return
    }
    const ray = new THREE.Raycaster()
    ray.setFromCamera(at, this.camera)
    const hit = ray.intersectObjects(this.pieces.map((p) => p.ghost), false)[0]
    if (hit) this.onPick((hit.object.userData.piece as Piece).part.id)
  }

  private piece = (h: Held) => this.pieces.find((p) => p.part.id === h.part && p.i === h.i)

  /** Starts, moves or ends placing one piece. */
  hold(h: Held | null, m?: THREE.Matrix4): THREE.Matrix4 | null {
    if (!h) {
      this.held = null
      this.gizmo.detach()
      this.scene.remove(this.gizmo.getHelper())
      this.dotFor = null
      this.makeDots()
      this.key = ''
      void this.show(this.parts, this.selected)
      return null
    }
    const p = this.piece(h)
    if (!p) return null
    const now = m ?? p.solid.matrix.clone()
    this.held = { ...h, m: now }
    this.put(p, now)
    const mid = p.box.getCenter(new THREE.Vector3())
    this.grip.matrixAutoUpdate = true
    this.grip.position.copy(mid)
    this.grip.quaternion.identity()
    this.grip.updateMatrixWorld()
    this.grip.userData.base = now.clone().premultiply(new THREE.Matrix4().makeTranslation(mid.clone().negate()))
    this.settle(p)
    this.makeDots()
    this.draw()
    return now
  }

  private gripToMatrix() {
    this.grip.updateMatrix()
    return this.grip.matrix.clone().multiply(this.grip.userData.base as THREE.Matrix4)
  }

  private apply(m: THREE.Matrix4) {
    const p = this.held && this.piece(this.held)
    if (!p) return
    this.held!.m = m
    this.put(p, m)
    this.settle(p)
    this.makeDots()
    this.draw()
  }

  /** Handles for moving by hand, or none. */
  handles(mode: 'translate' | 'rotate' | null) {
    if (!mode || !this.held) {
      this.gizmo.detach()
      this.scene.remove(this.gizmo.getHelper())
    } else {
      this.gizmo.setMode(mode)
      this.gizmo.attach(this.grip)
      this.scene.add(this.gizmo.getHelper())
    }
    this.draw()
  }

  /** Shows the holes to choose from: of the held piece, or of all placed ones. */
  holes(which: 'own' | 'other' | null, radius = 0) {
    this.dotFor = which
    this.dotRadius = radius
    this.makeDots()
    this.draw()
  }

  private makeDots() {
    for (const d of this.dots) {
      this.scene.remove(d)
      ;(d.material as THREE.Material).dispose()
    }
    this.dots = []
    if (!this.held || !this.dotFor) return
    const from = this.dotFor === 'own' ? [this.piece(this.held)!] : this.pieces.filter((p) => p.placed && p !== this.piece(this.held!))
    const least = this.bounds().getSize(new THREE.Vector3()).length() / 220
    for (const p of from) {
      if (!p) continue
      const m = p.solid.matrix
      for (const h of p.part.versions[0]?.holes ?? []) {
        // A screw goes through a wide hole into a narrower one.
        if (this.dotRadius && (h.r < this.dotRadius * 0.55 || h.r > this.dotRadius * 1.8)) continue
        const lo = new THREE.Vector3(...(h.lo as [number, number, number])).applyMatrix4(m)
        const hi = new THREE.Vector3(...(h.hi as [number, number, number])).applyMatrix4(m)
        for (const [a, b] of [[lo, hi], [hi, lo]] as const) {
          const mat = new THREE.MeshBasicMaterial({ color: this.dotFor === 'own' ? '#ffd84d' : '#5fd0ff', depthTest: false, transparent: true, opacity: 0.9 })
          const dot = new THREE.Mesh(ball, mat)
          dot.position.copy(a)
          dot.scale.setScalar(Math.max(h.r * 0.8, least))
          dot.renderOrder = 5
          dot.userData.end = { at: a.clone(), out: a.clone().sub(b).normalize(), depth: a.distanceTo(b), r: h.r } satisfies End
          this.dots.push(dot)
          this.scene.add(dot)
        }
      }
    }
  }

  /** Pictures for the home page, in the light and the dark look. */
  pictures(w = 900, h = 560): { light: Blob; dark: Blob } | null {
    if (!this.pieces.length || this.held) return null
    const size = this.renderer.getSize(new THREE.Vector2())
    const camera = new THREE.PerspectiveCamera(28, w / h, 1, 10000)
    camera.up.set(0, 0, 1)
    this.aim(camera, null)
    const was = this.selected
    this.selected = 0
    const out = {} as { light: Blob; dark: Blob }
    for (const theme of ['light', 'dark'] as const) {
      const s = skin(theme === 'dark')
      const saved = this.scene.children.filter((c) => c instanceof THREE.HemisphereLight || c instanceof THREE.DirectionalLight).map((c) => [c, c.color.clone(), c.intensity] as const)
      const [hemi, key] = saved
      ;(hemi![0] as THREE.HemisphereLight).color.set(s.sky)
      hemi![0].intensity = s.ambient
      ;(key![0] as THREE.DirectionalLight).color.set(s.key)
      const low = (hemi![0] as THREE.HemisphereLight).groundColor.clone()
      ;(hemi![0] as THREE.HemisphereLight).groundColor.set(s.low)
      const u = this.ghostMat.uniforms
      ;(u.c!.value as THREE.Color).set(s.ghost)
      u.rim!.value = s.rim
      u.fill!.value = s.fill
      for (const p of this.pieces) {
        this.settle(p)
        p.mat.color.set(p.part.color || (p.part.material === 'TPU' ? s.soft : s.plain))
      }
      this.renderer.setPixelRatio(1)
      this.renderer.setSize(w, h, false)
      this.renderer.render(this.scene, camera)
      out[theme] = toBlob(this.renderer.domElement.toDataURL('image/webp', 0.88))
      for (const [l, c, i] of saved) {
        l.color.copy(c)
        l.intensity = i
      }
      ;(hemi![0] as THREE.HemisphereLight).groundColor.copy(low)
    }
    const s = this.look
    ;(this.ghostMat.uniforms.c!.value as THREE.Color).set(s.ghost)
    this.ghostMat.uniforms.rim!.value = s.rim
    this.ghostMat.uniforms.fill!.value = s.fill
    this.selected = was
    for (const p of this.pieces) {
      p.mat.color.set(p.part.color || (p.part.material === 'TPU' ? s.soft : s.plain))
      this.settle(p)
    }
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.setSize(size.x, size.y)
    this.renderer.render(this.scene, this.camera)
    return out
  }

  dispose() {
    this.turn++
    cancelAnimationFrame(this.frame)
    this.resize.disconnect()
    this.orbit.dispose()
    this.gizmo.dispose()
    this.clear()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
  }
}

const ball = new THREE.SphereGeometry(1, 16, 12)

function toBlob(url: string): Blob {
  const [head, data] = url.split(',')
  return new Blob([Uint8Array.from(atob(data!), (c) => c.charCodeAt(0))], { type: /data:([^;]+)/.exec(head!)![1]! })
}

function shadow(size: THREE.Vector3, strength: number) {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const x = c.getContext('2d')!
  const g = x.createRadialGradient(64, 64, 8, 64, 64, 64)
  g.addColorStop(0, `rgba(0,0,0,${strength})`)
  g.addColorStop(0.55, `rgba(0,0,0,${strength * 0.55})`)
  g.addColorStop(1, 'rgba(0,0,0,0)')
  x.fillStyle = g
  x.fillRect(0, 0, 128, 128)
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }))
  m.scale.set(size.x * 1.35, size.y * 1.5, 1)
  return m
}
