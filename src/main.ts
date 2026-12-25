import * as THREE from 'three'
import './style.css'

/* 金黄扁平三角可丽饼图片素材（替换页面所有 waffle emoji） */
const CREPE_ICON_URL = `${import.meta.env.BASE_URL}crepe-cone.svg`
const GOLD_COIN_URL = `${import.meta.env.BASE_URL}gold-coin.svg`

/* ============================== 数据 ============================== */

type IngredientId = 'chocolate' | 'cream' | 'banana' | 'strawberry' | 'ham' | 'cheese'

interface Ingredient { id: IngredientId; label: string; emoji: string }
interface Recipe { id: string; name: string; needs: IngredientId[]; price: number; emoji: string }
interface Level {
  name: string; desc: string; activePans: number; spawn: number;
  patience: number;
}

const INGREDIENTS: Ingredient[] = [
  { id: 'chocolate', label: '巧克力', emoji: '🍫' },
  { id: 'cream', label: '奶油', emoji: '🍦' },
  { id: 'banana', label: '香蕉', emoji: '🍌' },
  { id: 'strawberry', label: '草莓', emoji: '🍓' },
  { id: 'ham', label: '火腿', emoji: '🥓' },
  { id: 'cheese', label: '芝士', emoji: '🧀' },
]
const ING_MAP = new Map(INGREDIENTS.map((i) => [i.id, i]))

const RECIPES: Recipe[] = [
  { id: 'plain', name: '原味糖霜', needs: [], price: 8, emoji: '' },
  { id: 'banana_choc', name: '香蕉巧克力', needs: ['banana', 'chocolate'], price: 14, emoji: '🍌' },
  { id: 'straw_cream', name: '草莓奶油', needs: ['strawberry', 'cream'], price: 14, emoji: '🍓' },
  { id: 'ham_cheese', name: '火腿芝士', needs: ['ham', 'cheese'], price: 15, emoji: '🧀' },
  { id: 'choc_straw', name: '巧克力草莓', needs: ['chocolate', 'strawberry'], price: 13, emoji: '🍫' },
  { id: 'cream_banana', name: '奶油香蕉', needs: ['cream', 'banana'], price: 13, emoji: '🍦' },
  { id: 'choc', name: '巧克力', needs: ['chocolate'], price: 10, emoji: '🍫' },
  { id: 'strawberry', name: '草莓', needs: ['strawberry'], price: 10, emoji: '🍓' },
  { id: 'straw_banana_cream', name: '草莓蕉奶油', needs: ['strawberry', 'banana', 'cream'], price: 21, emoji: '🍓' },
  { id: 'banana_choc_cream', name: '香蕉巧奶油', needs: ['banana', 'chocolate', 'cream'], price: 21, emoji: '🍌' },
]
const RECIPE_MAP = new Map(RECIPES.map((r) => [r.id, r]))

/* 单日营业：无时间限制，口碑耗尽才打烊（配方与 VIP 随营业时间逐步解锁） */
const DAY_CONFIG: Level = {
  name: '今日营业', desc: '3口锅', activePans: 3, spawn: 12, patience: 38,
}

const PAN_X = [-2.7, 0, 2.7]
const PAN_Z = 0.55

/* 计时设计（秒） */
const PERFECT_MIN = 3.4
const PERFECT_MAX = 5.6
const BURNT1 = 7.4
const READY2 = 3.2
const BURNT2 = 9.5

/* ============================== 存档 ============================== */

interface Save { best: number }
function loadSave(): Save {
  try {
    const raw = localStorage.getItem('crepe-rush-save')
    if (raw) {
      const s = JSON.parse(raw) as { best?: unknown }
      if (typeof s.best === 'number') return { best: s.best }
      // 旧版三天存档迁移：取三天最佳中的最高值
      if (Array.isArray(s.best)) return { best: Math.max(0, ...(s.best as number[])) }
    }
  } catch { /* ignore */ }
  return { best: 0 }
}
const saveData = loadSave()
function persist() { try { localStorage.setItem('crepe-rush-save', JSON.stringify(saveData)) } catch { /* ignore */ } }

/* ============================== 音效（WebAudio 合成） ============================== */

class AudioEngine {
  ctx: AudioContext | null = null
  master: GainNode | null = null
  sizzleGain: GainNode | null = null
  private sizzleLevel = -1

  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return }
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.ctx = new AC()
      this.master = this.ctx.createGain()
      this.master.gain.value = 0.55
      this.master.connect(this.ctx.destination)
      // 持续煎糊声：白噪声 + 带通滤波
      const len = this.ctx.sampleRate * 2
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
      const data = buf.getChannelData(0)
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
      const src = this.ctx.createBufferSource()
      src.buffer = buf; src.loop = true
      const bp = this.ctx.createBiquadFilter()
      bp.type = 'bandpass'; bp.frequency.value = 4200; bp.Q.value = 0.6
      this.sizzleGain = this.ctx.createGain(); this.sizzleGain.gain.value = 0
      src.connect(bp); bp.connect(this.sizzleGain); this.sizzleGain.connect(this.master)
      src.start()
    } catch { this.ctx = null }
  }

  setSizzle(level: number) {
    if (!this.ctx || !this.sizzleGain || Math.abs(level - this.sizzleLevel) < 0.04) return
    this.sizzleLevel = level
    this.sizzleGain.gain.setTargetAtTime(level * 0.16, this.ctx.currentTime, 0.15)
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, delay = 0, slideTo?: number) {
    if (!this.ctx || !this.master) return
    const t0 = this.ctx.currentTime + delay
    const osc = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    osc.type = type; osc.frequency.setValueAtTime(freq, t0)
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur)
    g.gain.setValueAtTime(vol, t0)
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur)
    osc.connect(g); g.connect(this.master)
    osc.start(t0); osc.stop(t0 + dur + 0.05)
  }

  private noise(dur: number, freq: number, vol: number, delay = 0) {
    if (!this.ctx || !this.master) return
    const t0 = this.ctx.currentTime + delay
    const len = Math.floor(this.ctx.sampleRate * dur)
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
    const d = buf.getChannelData(0)
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1
    const src = this.ctx.createBufferSource(); src.buffer = buf
    const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.8
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur)
    src.connect(f); f.connect(g); g.connect(this.master); src.start(t0)
  }

  click() { this.tone(700, 0.07, 'square', 0.12) }
  pour() { this.noise(0.5, 1800, 0.25); this.tone(300, 0.3, 'sine', 0.1, 0, 500) }
  flip(perfect: boolean) {
    this.noise(0.18, 900, 0.2)
    if (perfect) { this.tone(880, 0.12, 'sine', 0.2, 0.05); this.tone(1318, 0.2, 'sine', 0.2, 0.14) }
    else this.tone(500, 0.12, 'sine', 0.12, 0.05, 700)
  }
  plop() { this.tone(340, 0.12, 'sine', 0.22, 0, 160) }
  fold() { this.noise(0.25, 1200, 0.22); this.tone(660, 0.1, 'triangle', 0.12, 0.08) }
  serve(perfect: boolean) {
    this.tone(1046, 0.1, 'square', 0.14)
    this.tone(1568, 0.18, 'square', 0.14, 0.09)
    if (perfect) this.tone(2093, 0.25, 'sine', 0.16, 0.18)
  }
  burn() { [0, 0.16, 0.32].forEach((d) => this.tone(220, 0.14, 'sawtooth', 0.16, d, 140)) }
  discard() { this.noise(0.3, 600, 0.25); this.tone(200, 0.2, 'triangle', 0.15, 0, 90) }
  expire() { this.tone(440, 0.2, 'triangle', 0.2, 0, 220); this.tone(330, 0.3, 'triangle', 0.18, 0.16, 165) }
  tick() { this.tone(1100, 0.05, 'square', 0.08) }
  newOrder() { this.tone(1318, 0.09, 'sine', 0.12); this.tone(1760, 0.14, 'sine', 0.12, 0.08) }
  fanfare() { [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.18, i * 0.12)) }
}
const audio = new AudioEngine()
function vibrate(p: number | number[]) { try { navigator.vibrate?.(p) } catch { /* ignore */ } }

/* ============================== DOM ============================== */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const stageEl = $<HTMLElement>('stage')
const ordersEl = $<HTMLElement>('orders')
const hintEl = $<HTMLElement>('hintBar')
const timerText = $<HTMLElement>('timerText')
const timerPill = $('timerPill')
const coinText = $<HTMLElement>('coinText')
const comboText = $<HTMLElement>('comboText')
const comboPill = $('comboPill')
const heartText = $<HTMLElement>('heartText')
const bannerEl = $<HTMLElement>('banner')
const floatsEl = $<HTMLElement>('floats')
const trashBtn = $<HTMLButtonElement>('trashBtn')
const ingredientsEl = $<HTMLElement>('ingredients')
const startOverlay = $('startOverlay')
const endOverlay = $('endOverlay')
const dragGhost = $('dragGhost')
const appEl = $<HTMLElement>('app')
const spotlightEl = $('spotlight')
const guideOverlay = $('guideOverlay')
const trainingDoneOverlay = $('trainingDoneOverlay')
const guideExitBtn = $<HTMLButtonElement>('guideExitBtn')

function setHint(text: string, urgent = false) {
  if (hintEl.textContent !== text) hintEl.textContent = text
  hintEl.style.background = urgent ? 'rgba(185,28,28,.92)' : 'rgba(58,36,21,.85)'
}

let bannerTimer = 0
function showBanner(text: string, ms = 1600) {
  bannerEl.innerHTML = text.replaceAll(String.fromCharCode(0x1fa99), `<img class="inline-icon" src="${GOLD_COIN_URL}" alt="">`)
  bannerEl.hidden = false
  window.clearTimeout(bannerTimer)
  bannerTimer = window.setTimeout(() => { bannerEl.hidden = true }, ms)
}

function spawnFloat(text: string, x: number, y: number, color = '#fbbf24') {
  const el = document.createElement('div')
  el.className = 'float-text'
  el.innerHTML = text.replaceAll(String.fromCharCode(0x1fa99), `<img class="inline-icon" src="${GOLD_COIN_URL}" alt="">`)
  el.style.left = `${x}px`; el.style.top = `${y}px`; el.style.color = color
  floatsEl.appendChild(el)
  window.setTimeout(() => el.remove(), 1050)
}

/* ============================== Three.js 场景 ============================== */

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h
  const ctx = cv.getContext('2d')!
  draw(ctx)
  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  return tex
}

const woodTex = canvasTexture(512, 256, (c) => {
  c.fillStyle = '#9c6a36'; c.fillRect(0, 0, 512, 256)
  for (let y = 0; y < 256; y += 42) {
    c.fillStyle = `rgba(${120 + Math.random() * 40},${70 + Math.random() * 25},25,.55)`
    c.fillRect(0, y, 512, 3)
  }
  for (let i = 0; i < 260; i++) {
    c.strokeStyle = `rgba(70,40,12,${Math.random() * 0.18})`
    c.lineWidth = 1 + Math.random() * 1.5
    const y = Math.random() * 256
    c.beginPath(); c.moveTo(Math.random() * 200, y)
    c.lineTo(200 + Math.random() * 312, y + (Math.random() - 0.5) * 5); c.stroke()
  }
})
const tileTex = canvasTexture(256, 256, (c) => {
  c.fillStyle = '#f3e3c2'; c.fillRect(0, 0, 256, 256)
  c.strokeStyle = '#d9bc8c'; c.lineWidth = 3
  for (let i = 0; i <= 256; i += 64) {
    c.beginPath(); c.moveTo(i, 0); c.lineTo(i, 256); c.stroke()
    c.beginPath(); c.moveTo(0, i); c.lineTo(256, i); c.stroke()
  }
})
tileTex.repeat.set(4, 2)
const signTex = canvasTexture(512, 160, (c) => {
  c.fillStyle = '#5b3a1e'; c.fillRect(0, 0, 512, 160)
  c.strokeStyle = '#f5c86b'; c.lineWidth = 6; c.strokeRect(10, 10, 492, 140)
  c.fillStyle = '#ffd98a'; c.font = 'bold 64px sans-serif'; c.textAlign = 'center'
  c.fillText('CREPE 可丽饼', 256, 102)
})
// 招牌加载到素材图后重绘：左侧放三角可丽饼图，文字右移
const signImg = new Image()
signImg.onload = () => {
  const cv = signTex.image as HTMLCanvasElement
  const c = cv.getContext('2d')
  if (!c) return
  c.fillStyle = '#5b3a1e'; c.fillRect(0, 0, 512, 160)
  c.strokeStyle = '#f5c86b'; c.lineWidth = 6; c.strokeRect(10, 10, 492, 140)
  c.drawImage(signImg, 20, 14, 112, 132)
  c.fillStyle = '#ffd98a'; c.font = 'bold 48px sans-serif'; c.textAlign = 'left'
  c.fillText('CREPE 可丽饼', 146, 100)
  signTex.needsUpdate = true
}
signImg.src = CREPE_ICON_URL
const steamTex = canvasTexture(128, 128, (c) => {
  const g = c.createRadialGradient(64, 64, 4, 64, 64, 62)
  g.addColorStop(0, 'rgba(255,255,255,.85)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  c.fillStyle = g; c.fillRect(0, 0, 128, 128)
})
steamTex.wrapS = steamTex.wrapT = THREE.ClampToEdgeWrapping

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.12
stageEl.appendChild(renderer.domElement)

const scene = new THREE.Scene()
scene.background = new THREE.Color(0xf2ddba)
scene.fog = new THREE.Fog(0xf2ddba, 14, 26)

const camera = new THREE.PerspectiveCamera(42, 0.5, 0.1, 100)
camera.position.set(0, 7.4, 8.2)
camera.lookAt(0, 0, 0.35)

const hemi = new THREE.HemisphereLight(0xfff2dd, 0x8a5a33, 0.95)
scene.add(hemi)
const sun = new THREE.DirectionalLight(0xffe6bb, 2.4)
sun.position.set(4.5, 9, 5)
sun.castShadow = true
sun.shadow.mapSize.set(1024, 1024)
sun.shadow.camera.left = -6; sun.shadow.camera.right = 6
sun.shadow.camera.top = 6; sun.shadow.camera.bottom = -4
sun.shadow.bias = -0.0004
scene.add(sun)
scene.add(new THREE.AmbientLight(0xffe9cc, 0.35))

/* --- 环境 --- */
{
  const counter = new THREE.Mesh(
    new THREE.BoxGeometry(11, 0.55, 10.5),
    new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.75, metalness: 0.05 }),
  )
  woodTex.repeat.set(2, 1)
  counter.position.set(0, -0.28, 1.9)
  counter.receiveShadow = true
  scene.add(counter)

  const wall = new THREE.Mesh(
    new THREE.PlaneGeometry(15, 7),
    new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.9 }),
  )
  wall.position.set(0, 3.1, -3.1)
  wall.receiveShadow = true
  scene.add(wall)

  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 1.44),
    new THREE.MeshBasicMaterial({ map: signTex }),
  )
  sign.position.set(0, 4.35, -3.05)
  scene.add(sign)

  // 后方配料碗
  const bowlFill = [0xfde68a, 0xef4444, 0xfacc15]
  bowlFill.forEach((col, i) => {
    const x = -1.7 + i * 1.7
    const bowl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.52, 0.34, 0.3, 20),
      new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.3, metalness: 0.8 }),
    )
    bowl.position.set(x, 0.15, -1.55)
    bowl.castShadow = true; bowl.receiveShadow = true
    scene.add(bowl)
    const fill = new THREE.Mesh(
      new THREE.SphereGeometry(0.42, 16, 10),
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.55 }),
    )
    fill.scale.y = 0.35
    fill.position.set(x, 0.3, -1.55)
    scene.add(fill)
  })

  // 面糊瓶 + 酱瓶装饰
  const bottle = new THREE.Group()
  const bb = new THREE.Mesh(
    new THREE.CylinderGeometry(0.34, 0.38, 1.05, 16),
    new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.5 }),
  )
  bb.position.y = 0.53; bb.castShadow = true
  const nozzle = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 0.4, 14),
    new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 }),
  )
  nozzle.position.y = 1.22; nozzle.castShadow = true
  bottle.add(bb, nozzle)
  bottle.position.set(-4.15, 0, -0.9)
  scene.add(bottle)

  const sauceCols = [0x7c2d12, 0xb91c1c, 0x65a30d]
  sauceCols.forEach((col, i) => {
    const g = new THREE.Group()
    const b = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.23, 0.7, 14),
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.3 }),
    )
    b.position.y = 0.35; b.castShadow = true
    const cap = new THREE.Mesh(
      new THREE.ConeGeometry(0.11, 0.24, 12),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }),
    )
    cap.position.y = 0.8
    g.add(b, cap)
    g.position.set(3.7 + i * 0.55, 0, -1.0)
    scene.add(g)
  })

  // 面粉堆
  ;[[-3.9, 1.9], [4.1, 1.6]].forEach(([x, z]) => {
    const pile = new THREE.Mesh(
      new THREE.SphereGeometry(0.42, 14, 10),
      new THREE.MeshStandardMaterial({ color: 0xfffbeb, roughness: 1 }),
    )
    pile.scale.y = 0.32
    pile.position.set(x, 0.02, z)
    pile.receiveShadow = true
    scene.add(pile)
  })
}

/* --- 煎锅与可丽饼 --- */

const MAT = {
  iron: new THREE.MeshStandardMaterial({ color: 0x292524, roughness: 0.45, metalness: 0.75 }),
  ironInner: new THREE.MeshStandardMaterial({ color: 0x44403c, roughness: 0.35, metalness: 0.8 }),
  steel: new THREE.MeshStandardMaterial({ color: 0xa8a29e, roughness: 0.25, metalness: 0.9 }),
  choc: new THREE.MeshStandardMaterial({ color: 0x5b2c12, roughness: 0.22 }),
  cream: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 }),
  banana: new THREE.MeshStandardMaterial({ color: 0xffd23e, roughness: 0.6 }),
  straw: new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.35 }),
  leaf: new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.6 }),
  ham: new THREE.MeshStandardMaterial({ color: 0xf27d93, roughness: 0.55 }),
  cheese: new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.5 }),
  paper: new THREE.MeshStandardMaterial({ color: 0xb08954, roughness: 0.95, side: THREE.DoubleSide }),
  strawPale: new THREE.MeshStandardMaterial({ color: 0xfda4af, roughness: 0.5 }),
  bananaPale: new THREE.MeshStandardMaterial({ color: 0xf9ecc0, roughness: 0.65 }),
  bubble: new THREE.MeshStandardMaterial({ color: 0xfceed0, roughness: 0.9 }),
}

function buildTopping(id: IngredientId): THREE.Group {
  const g = new THREE.Group()
  const add = (m: THREE.Mesh, x: number, y: number, z: number, ry = 0) => {
    m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = true; g.add(m); return m
  }
  switch (id) {
    case 'chocolate': {
      // 巧克力酱在馅料排上淋出锯齿纹，并顺着饼面滴向中心
      const pts: THREE.Vector3[] = []
      for (let i = 0; i <= 6; i++) pts.push(new THREE.Vector3(-0.55 + i * (1.1 / 6), 0.1, i % 2 === 0 ? -0.52 : -0.3))
      const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 36, 0.052, 8), MAT.choc)
      add(tube, 0, 0, 0)
      for (let i = 0; i < 5; i++) {
        const d = add(new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), MAT.choc), -0.44 + i * 0.22, 0.07, -0.02)
        d.scale.set(0.8, 0.45, 2.4)
      }
      break
    }
    case 'cream': {
      // 奶油挤成一排靠边
      ;[-0.44, 0, 0.44].forEach((x, i) => {
        const c1 = add(new THREE.Mesh(new THREE.ConeGeometry(0.21, 0.18, 16), MAT.cream), x, 0.12, -0.3, i * 0.5)
        const c2 = add(new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.15, 14), MAT.cream), x, 0.26, -0.3, i * 0.9)
        c1.scale.z = 0.85; c2.scale.z = 0.85
      })
      break
    }
    case 'banana': {
      ;[-0.48, -0.16, 0.16, 0.48].forEach((x, i) => {
        const s = add(new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.06, 14), MAT.banana), x, 0.07, -0.3, -0.2 + i * 0.15)
        s.rotation.x = 0.25
      })
      break
    }
    case 'strawberry': {
      const offs = [[-0.42, -0.5], [0, -0.54], [0.42, -0.5]] as Array<[number, number]>
      offs.forEach(([x, z]) => {
        const s = add(new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 12), MAT.straw), x, 0.1, z)
        s.scale.set(1, 0.75, 1.25)
        s.rotation.x = -0.35
        const leaf = add(new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.1, 8), MAT.leaf), x, 0.2, z)
        leaf.scale.y = 0.6
      })
      break
    }
    case 'ham': {
      add(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.34), MAT.ham), -0.24, 0.06, -0.32, 0.4)
      add(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.34), MAT.ham), 0.28, 0.06, -0.26, -0.5)
      break
    }
    case 'cheese': {
      add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.045, 0.32), MAT.cheese), -0.18, 0.07, -0.24, 0.7)
      add(new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.045, 0.3), MAT.cheese), 0.26, 0.07, -0.22, 0.2)
      break
    }
  }
  return g
}

interface PanVisual {
  group: THREE.Group
  crepeGroup: THREE.Group
  flatMesh: THREE.Mesh
  foldedGroup: THREE.Group
  finishedMesh: THREE.Mesh
  spreader: THREE.Group
  toppingGroup: THREE.Group
  bubbles: THREE.Group
  ring: THREE.Mesh
  ringMat: THREE.MeshStandardMaterial
  lid: THREE.Group
  crepeMat: THREE.MeshStandardMaterial
  smoke: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial; age: number; life: number; seed: number }>
  anim: { kind: 'pour' | 'flip' | 'fold' | 'pop' | ''; t: number; dur: number }
}

/* 成品 SVG（对照参考图）：按实际馅料动态合成，锅上展示与拖拽上餐共用同一张图等比例缩放 */
function buildFinishedCrepeSVG(toppings: Iterable<IngredientId>): string {
  const set = new Set(toppings)
  const has = (id: IngredientId) => set.has(id)
  const star = (x: number, y: number, sc = 1) =>
    `<g transform="translate(${x} ${y}) scale(${sc})"><path d="M0,-17 L5,-5 L17,-5 L7,3 L11,14 L0,7 L-11,14 L-7,3 L-17,-5 L-5,-5 Z" fill="#eccb85" opacity="0.85"/><circle r="3.5" fill="#c9a45c"/></g>`
  const banana = has('banana') ? `
    <ellipse cx="150" cy="168" rx="80" ry="66" transform="rotate(-12 150 168)" fill="#f8ebc0" stroke="#e6cf9a" stroke-width="3"/>
    <ellipse cx="288" cy="140" rx="70" ry="58" transform="rotate(6 288 140)" fill="#f8ebc0" stroke="#e6cf9a" stroke-width="3"/>
    <ellipse cx="408" cy="168" rx="72" ry="60" transform="rotate(14 408 168)" fill="#f8ebc0" stroke="#e6cf9a" stroke-width="3"/>
    ${star(150, 168)}${star(288, 140, 0.9)}${star(408, 168, 0.95)}` : ''
  const strawberrySlice = (x: number, y: number, rot: number) => `
    <g transform="translate(${x} ${y}) rotate(${rot})">
      <path d="M0,-66 C36,-52 52,-8 42,30 C34,62 10,78 -3,74 C-30,66 -48,28 -44,-18 C-40,-46 -20,-62 0,-66 Z" fill="url(#straw)"/>
      <path d="M0,-44 C22,-34 30,-2 24,22 C19,40 6,50 -1,47 C-18,42 -27,16 -24,-10 C-21,-28 -11,-40 0,-44 Z" fill="#ffb3ab" opacity="0.75"/>
      <circle cx="-16" cy="-26" r="3" fill="#ffe3a3"/><circle cx="14" cy="-18" r="3" fill="#ffe3a3"/><circle cx="-8" cy="8" r="3" fill="#ffe3a3"/><circle cx="16" cy="20" r="3" fill="#ffe3a3"/><circle cx="-20" cy="24" r="3" fill="#ffe3a3"/>
      <path d="M-12,-64 C-4,-74 12,-74 18,-62 C8,-56 -6,-56 -12,-64 Z" fill="#3da35d"/>
    </g>`
  const strawberry = has('strawberry') ? strawberrySlice(168, 158, -18) + strawberrySlice(288, 138, 0) + strawberrySlice(408, 162, 20) : ''
  const cream = has('cream') ? `
    <g fill="#ffffff" stroke="#ead9b8" stroke-width="2.5">
      <circle cx="118" cy="196" r="30"/><circle cx="192" cy="210" r="34"/><circle cx="278" cy="212" r="34"/><circle cx="362" cy="204" r="32"/><circle cx="438" cy="190" r="28"/>
    </g>` : ''
  const cheese = has('cheese') ? `
    <g transform="translate(448 138) rotate(16)">
      <rect x="-40" y="-36" width="80" height="72" rx="12" fill="#ffd23e" stroke="#d99a16" stroke-width="3"/>
      <circle cx="-16" cy="-10" r="7" fill="#e0a81c"/><circle cx="14" cy="12" r="9" fill="#e0a81c"/><circle cx="18" cy="-18" r="5" fill="#e0a81c"/>
    </g>` : ''
  const hamSlice = (x: number, y: number, rot: number) => `<g transform="translate(${x} ${y}) rotate(${rot})"><path d="M-42,0 C-42,-24 -14,-34 8,-26 C34,-18 44,4 30,22 C14,40 -30,38 -40,18 Z" fill="#f58aa0" stroke="#d95f7c" stroke-width="3"/><path d="M-22,-6 C-6,-16 14,-12 22,0" fill="none" stroke="#ffd3dd" stroke-width="5" stroke-linecap="round"/></g>`
  const ham = has('ham') ? hamSlice(98, 200, -18) + hamSlice(466, 192, 15) : ''
  const chocolate = has('chocolate') ? `
    <g fill="none" stroke="#3a1a08" stroke-linecap="round">
      <path d="M92,158 C160,122 225,168 292,132 C350,104 420,126 468,162" stroke-width="15"/>
      <path d="M132,212 C205,178 300,228 385,190" stroke-width="13"/>
      <path d="M205,238 C200,258 203,272 212,282" stroke-width="10"/>
      <path d="M300,242 C296,262 300,276 308,285" stroke-width="10"/>
      <path d="M385,232 C382,250 386,262 393,270" stroke-width="9"/>
    </g>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 560" width="560" height="560">
  <defs>
    <linearGradient id="body" x1="0" y1="0" x2="0.7" y2="1">
      <stop offset="0" stop-color="#f8cd55"/><stop offset="0.45" stop-color="#eda62f"/><stop offset="1" stop-color="#c97e1a"/>
    </linearGradient>
    <linearGradient id="side" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#dd9226"/><stop offset="1" stop-color="#9a5a12"/>
    </linearGradient>
    <linearGradient id="inner" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#8a4d10"/><stop offset="0.55" stop-color="#6f3a08"/><stop offset="1" stop-color="#a8661a"/>
    </linearGradient>
    <linearGradient id="straw" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ff6b5e"/><stop offset="1" stop-color="#d81f26"/>
    </linearGradient>
    <clipPath id="openClip"><path d="M18,118 C110,40 370,20 542,92 C505,180 390,215 280,210 C165,205 65,165 18,118 Z"/></clipPath>
  </defs>
  <path d="M18,118 L542,92 C520,230 450,410 330,520 C305,546 282,556 262,548 C180,470 70,280 18,118 Z" fill="url(#side)" stroke="#7a4410" stroke-width="3" stroke-linejoin="round"/>
  <path d="M18,118 C110,52 360,28 542,92 C500,168 390,205 280,200 C170,195 70,165 18,118 Z" fill="url(#inner)"/>
  <path d="M24,112 C120,48 360,32 538,90" fill="none" stroke="#ffe9ad" stroke-width="5" stroke-linecap="round" opacity="0.9"/>
  <g clip-path="url(#openClip)">${banana}${strawberry}${cheese}${ham}${cream}</g>
  <path d="M18,118 C80,240 170,420 258,548 C275,560 295,552 305,528 C345,420 360,300 330,205 C260,160 120,128 18,118 Z" fill="url(#body)" stroke="#8a4d10" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="M330,205 C360,300 345,420 305,528 C295,552 275,560 258,548 C300,430 320,310 322,215 Z" fill="#b5722a" opacity="0.5"/>
  <path d="M322,212 C350,310 340,425 300,532" fill="none" stroke="#ffe9ad" stroke-width="5" stroke-linecap="round" opacity="0.85"/>
  <ellipse cx="150" cy="300" rx="26" ry="72" fill="#ffffff" opacity="0.14" transform="rotate(-14 150 300)"/>
  ${chocolate}
  <ellipse cx="278" cy="505" rx="24" ry="34" fill="#6b3a0e" transform="rotate(14 278 505)"/>
  <ellipse cx="278" cy="512" rx="14" ry="24" fill="#452407" transform="rotate(14 278 512)"/>
</svg>`
}

interface FinishedArt { texture?: THREE.CanvasTexture; dataUrl?: string }
const finishedArtCache = new Map<string, FinishedArt>()
const finishedKeys = ['', '', '']
function finishedArtKey(toppings: Iterable<IngredientId>): string {
  const key = [...toppings].sort().join('+')
  return key || 'plain'
}
function applyFinishedTexture(panIdx: number, art: FinishedArt) {
  if (!art.texture) return
  const mat = panVisuals[panIdx].finishedMesh.material as THREE.MeshBasicMaterial
  mat.map = art.texture
  mat.needsUpdate = true
}
function getFinishedArt(toppings: Iterable<IngredientId>): FinishedArt {
  const key = finishedArtKey(toppings)
  const existing = finishedArtCache.get(key)
  if (existing) return existing
  const list = [...toppings]
  const art: FinishedArt = {}
  finishedArtCache.set(key, art)
  const svg = buildFinishedCrepeSVG(new Set(list))
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  const img = new Image()
  img.onload = () => {
    const cv = document.createElement('canvas')
    cv.width = 560; cv.height = 560
    const c = cv.getContext('2d')
    if (c) {
      c.drawImage(img, 0, 0, 560, 560)
      const tex = new THREE.CanvasTexture(cv)
      tex.colorSpace = THREE.SRGBColorSpace
      tex.anisotropy = 4
      art.texture = tex
      art.dataUrl = cv.toDataURL('image/png')
      panVisuals.forEach((_, i) => { if (finishedKeys[i] === key) applyFinishedTexture(i, art) })
    }
    URL.revokeObjectURL(url)
  }
  img.src = url
  return art
}

function makePanVisual(x: number, z: number, angle: number): PanVisual {
  const group = new THREE.Group()
  group.position.set(x, 0, z)
  group.scale.setScalar(0.92)

  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.28, 1.18, 0.18, 28), MAT.iron)
  base.position.y = 0.09; base.castShadow = true; base.receiveShadow = true
  const inner = new THREE.Mesh(new THREE.CylinderGeometry(1.08, 1.08, 0.06, 28), MAT.ironInner)
  inner.position.y = 0.19; inner.receiveShadow = true
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.07, 10, 36), MAT.steel)
  rim.rotation.x = Math.PI / 2; rim.position.y = 0.2; rim.castShadow = true
  const handle = new THREE.Group()
  const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.09, 1.35), MAT.iron)
  hBar.position.z = 0.68; hBar.castShadow = true
  handle.add(hBar)
  handle.position.set(0, 0.12, 1.24)
  handle.rotation.y = angle
  group.add(base, inner, rim, handle)

  const ringMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15, emissive: 0xfacc15, emissiveIntensity: 1.4, roughness: 0.4,
  })
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.48, 0.06, 10, 40), ringMat)
  ring.rotation.x = Math.PI / 2
  ring.position.y = 0.07
  ring.visible = false
  group.add(ring)

  // 锁定锅盖（未解锁天数使用）
  const lid = new THREE.Group()
  const lidTop = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.22, 0.22, 28), MAT.steel)
  lidTop.position.y = 0.3; lidTop.castShadow = true
  const knob = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 14, 10),
    new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.5 }),
  )
  knob.position.y = 0.48
  lid.add(lidTop, knob)
  lid.visible = false
  group.add(lid)

  // 可丽饼本体
  const crepeMat = new THREE.MeshStandardMaterial({ color: 0xf6e7c1, roughness: 0.85, side: THREE.DoubleSide })
  const crepeGroup = new THREE.Group()
  crepeGroup.position.y = 0.26
  const flatMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.98, 0.98, 0.07, 28), crepeMat)
  flatMesh.castShadow = true; flatMesh.receiveShadow = true
  crepeGroup.add(flatMesh)

  const bubbles = new THREE.Group()
  for (let i = 0; i < 7; i++) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.05 + (i % 3) * 0.025, 8, 6), MAT.bubble)
    const a = i * 2.4
    b.position.set(Math.cos(a) * (0.3 + (i % 4) * 0.16), 0.045, Math.sin(a) * (0.3 + (i % 4) * 0.16))
    b.scale.y = 0.5
    bubbles.add(b)
  }
  crepeGroup.add(bubbles)

  // 成品 SVG 面片（与拖拽上餐共用同一张动态 SVG，等比例缩放）
  const foldedGroup = new THREE.Group()
  const finishedMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.05, 2.05),
    new THREE.MeshBasicMaterial({ transparent: true, toneMapped: false, alphaTest: 0.02, side: THREE.DoubleSide }),
  )
  finishedMesh.position.y = 1.05
  foldedGroup.add(finishedMesh)
  foldedGroup.rotation.x = -0.28
  foldedGroup.visible = false
  crepeGroup.add(foldedGroup)

  const toppingGroup = new THREE.Group()
  crepeGroup.add(toppingGroup)
  crepeGroup.visible = false
  group.add(crepeGroup)

  // 摊饼铲：倒糊时绕着面糊画圈摊平
  const spreader = new THREE.Group()
  const spDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.06, 18), MAT.steel)
  spDisc.castShadow = true
  const spHandle = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.05, 0.62), MAT.steel)
  spHandle.position.set(0, 0.05, 0.52)
  spHandle.rotation.x = -0.25
  spreader.add(spDisc, spHandle)
  spreader.visible = false
  group.add(spreader)

  // 蒸汽 / 烟雾粒子
  const smoke: PanVisual['smoke'] = []
  for (let i = 0; i < 7; i++) {
    const mat = new THREE.SpriteMaterial({ map: steamTex, transparent: true, opacity: 0, depthWrite: false })
    const sprite = new THREE.Sprite(mat)
    sprite.position.set(0, 0.5, 0)
    group.add(sprite)
    smoke.push({ sprite, mat, age: Math.random() * 2, life: 1.6 + Math.random(), seed: Math.random() * 10 })
  }

  scene.add(group)
  return {
    group, crepeGroup, flatMesh, foldedGroup, finishedMesh, spreader, toppingGroup, bubbles, ring, ringMat, lid,
    crepeMat, smoke, anim: { kind: '', t: 0, dur: 0.4 },
  }
}

const panVisuals = PAN_X.map((x, i) => makePanVisual(x, PAN_Z, [-0.3, 0, 0.3][i]))

function rebuildToppings(vi: PanVisual, ids: IngredientId[], folded: boolean) {
  vi.toppingGroup.clear()
  vi.toppingGroup.rotation.x = folded ? -0.28 : 0
  vi.toppingGroup.scale.setScalar(1)
  if (folded) {
    // 成品馅料画进 SVG 纹理（与拖拽浮标共用同一张图）
    const panIdx = panVisuals.indexOf(vi)
    finishedKeys[panIdx] = finishedArtKey(ids)
    const art = getFinishedArt(ids)
    const mat = vi.finishedMesh.material as THREE.MeshBasicMaterial
    mat.map = art.texture ?? null
    mat.needsUpdate = true
    return
  }
  ids.forEach((id) => vi.toppingGroup.add(buildTopping(id)))
}

/* 尺寸适配 */
function fitRenderer() {
  const w = stageEl.clientWidth, h = stageEl.clientHeight
  if (w === 0 || h === 0) return
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  if (camera.aspect < 0.8) { camera.position.set(0, 10.2, 10.0); camera.fov = 51 }
  else { camera.position.set(0, 7.2, 8.0); camera.fov = 42 }
  camera.lookAt(0, 0, 0.5)
  camera.updateProjectionMatrix()
}
new ResizeObserver(fitRenderer).observe(stageEl)
fitRenderer()

const _v = new THREE.Vector3()
function panScreenPos(i: number): { x: number; y: number } {
  const rect = stageEl.getBoundingClientRect()
  _v.set(PAN_X[i], 0.4, PAN_Z).project(camera)
  return { x: ((_v.x + 1) / 2) * rect.width, y: ((1 - _v.y) / 2) * rect.height }
}
function panFloatPos(i: number, dy = -50) {
  const p = panScreenPos(i)
  return { x: p.x, y: Math.max(24, p.y + dy) }
}
function inTrash(clientX: number, clientY: number): boolean {
  const r = trashBtn.getBoundingClientRect()
  return clientX >= r.left - 20 && clientX <= r.right + 20 && clientY >= r.top - 20 && clientY <= r.bottom + 20
}

function orderAt(clientX: number, clientY: number): number {
  // 扩大命中区（±24px），重叠时取离卡片中心最近的一张
  let best = -1
  let bestD = Infinity
  for (const o of orders) {
    const r = o.card.getBoundingClientRect()
    if (clientX >= r.left - 24 && clientX <= r.right + 24 && clientY >= r.top - 24 && clientY <= r.bottom + 24) {
      const d = Math.hypot(clientX - (r.left + r.width / 2), clientY - (r.top + r.height / 2))
      if (d < bestD) { bestD = d; best = o.id }
    }
  }
  return best
}

/* 拖拽落点：按浮标里成品图的中心算（浮标在手指上方偏移，手对准图松手即可命中） */
function dragDropPoint(e: PointerEvent): { x: number; y: number } {
  if (!dragGhost.hidden && dragGhost.classList.contains('carrying')) {
    const r = dragGhost.getBoundingClientRect()
    if (r.width > 0) return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }
  return { x: e.clientX, y: e.clientY }
}

function panAt(clientX: number, clientY: number): number {
  const rect = stageEl.getBoundingClientRect()
  const x = clientX - rect.left, y = clientY - rect.top
  let best = -1, bestD = Infinity
  for (let i = 0; i < 3; i++) {
    const p = panScreenPos(i)
    const d = Math.hypot(p.x - x, p.y - y)
    if (d < bestD) { bestD = d; best = i }
  }
  const thresh = Math.max(64, rect.width * 0.2)
  return bestD <= thresh ? best : -1
}

/* ============================== 游戏状态 ============================== */

type Stage = 'empty' | 'cooking1' | 'cooking2' | 'ready' | 'folded' | 'burnt'
interface PanState {
  active: boolean
  stage: Stage
  t: number
  perfect: boolean
  toppings: Set<IngredientId>
}
const pans: PanState[] = PAN_X.map(() => ({ active: true, stage: 'empty', t: 0, perfect: false, toppings: new Set() }))

interface Order {
  id: number
  recipeId: string
  patience: number
  maxPatience: number
  vip: boolean
  face: string
  card: HTMLButtonElement
  fillEl: HTMLElement
  faceEl: HTMLElement
  warned: boolean
}
const orders: Order[] = []
let orderSeq = 0

type GamePhase = 'menu' | 'playing' | 'ended'
let phase: GamePhase = 'menu'
let coins = 0, hearts = 5, combo = 0, maxCombo = 0, servedCount = 0, perfectCount = 0
let elapsed = 0
let spawnTimer = 1, rushUntil = -1, nextRushAt = 42, nextEscalationAt = 120, nextHeartMilestone = 100
let trashArmed = false
let selectedIng: IngredientId | null = null
let firstSpawnDone = false
let sizzleShown = -1

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const level = () => DAY_CONFIG

function formatElapsed(sec: number) {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

function updateHUD() {
  timerText.textContent = training ? '∞' : formatElapsed(elapsed)
  coinText.textContent = String(coins)
  comboText.textContent = String(combo)
  comboPill.classList.toggle('hot', combo >= 3)
  heartText.textContent = '★'.repeat(Math.max(0, hearts)) + '☆'.repeat(Math.max(0, 5 - hearts))
  timerPill.classList.toggle('danger', phase === 'playing' && hearts === 1)
}
function resetPan(i: number) {
  const p = pans[i]
  p.stage = 'empty'; p.t = 0; p.perfect = false; p.toppings.clear()
  const vi = panVisuals[i]
  vi.crepeGroup.visible = false
  vi.crepeGroup.rotation.set(0, 0, 0)
  vi.crepeGroup.position.y = 0.26
  vi.crepeGroup.scale.setScalar(1)
  vi.flatMesh.visible = true
  vi.flatMesh.scale.set(1, 1, 1)
  vi.foldedGroup.visible = false
  vi.foldedGroup.rotation.set(-0.28, 0, 0)
  vi.foldedGroup.scale.setScalar(1)
  vi.spreader.visible = false
  vi.toppingGroup.rotation.x = 0
  vi.anim.kind = ''
  rebuildToppings(vi, [], false)
}

function setPanActive(i: number, active: boolean) {
  pans[i].active = active
  panVisuals[i].lid.visible = !active
  if (!active) resetPan(i)
}

function matchesNeeds(p: PanState, recipeId: string) {
  const needs = RECIPE_MAP.get(recipeId)!.needs
  if (p.toppings.size !== needs.length) return false
  return needs.every((n) => p.toppings.has(n))
}

function floatAtPan(i: number, text: string, color?: string) {
  const p = panFloatPos(i)
  spawnFloat(text, p.x, p.y, color)
}

function refreshHint() {
  if (phase !== 'playing') return
  const hasWrongCrepe = pans.some((p) => p.stage === 'burnt')
    || pans.some((p) => p.stage === 'folded' && orders.length > 0 && !orders.some((o) => matchesNeeds(p, o.recipeId)))
  trashBtn.classList.toggle('guide-pulse', hasWrongCrepe)
  if (training) { setHint(trainingText()); return }
  if (pans.some((p) => p.stage === 'burnt')) { setHint('🔥 有可丽饼糊了！点烧糊的锅丢弃', true); return }
  const late = orders.some((o) => o.patience / o.maxPatience < 0.28)
  if (late) { setHint('😠 顾客快等不住啦！做好就点订单出餐', true); return }
  if (pans.some((p) => p.stage === 'folded' && orders.length > 0 && !orders.some((o) => matchesNeeds(p, o.recipeId)))) { setHint('🤔 这份没人点？把饼拖到左上角🗑️垃圾桶扔掉'); return }
  if (pans.some((p) => p.stage === 'folded')) { setHint('✅ 做好啦！把饼拖到上方发光的顾客订单上松手出餐'); return }
  if (pans.some((p) => p.stage === 'ready')) { setHint('👆 在可丽饼上「滑动」把它折叠起来'); return }
  if (pans.some((p) => p.stage === 'cooking1' && p.t >= PERFECT_MIN && p.t <= PERFECT_MAX)) { setHint('✨ 就是现在！点可丽饼完美翻面', true); return }
  if (pans.some((p) => p.stage === 'cooking2')) { setHint('🍫 把馅料拖到饼面上，再滑动折成三角筒'); return }
  if (pans.some((p) => p.stage === 'cooking1')) { setHint('🔥 煎制中…盯着金色光圈，亮起时翻面'); return }
  if (orders.length > 0) { setHint('👆 点一口空锅开始倒面糊'); return }
  setHint('🔥 营业中！顾客马上就来…')
}

/* ============================== 新手指南 / 互动练习 ============================== */

let training = false
let paused = false
let trainingStage2 = false
let trainingStepId = 'pour1'

interface TrainingDef { text: string; highlight: 'pan' | 'banana' | 'chocolate' | 'order' | 'none'; n: number }
const TRAINING_DEFS: Record<string, TrainingDef> = {
  pour1: { text: '点一口空锅倒面糊，把饼摊开', highlight: 'pan', n: 1 },
  flip1: { text: '等金色光圈亮起，点可丽饼完美翻面', highlight: 'pan', n: 2 },
  fold1: { text: '在饼上滑动，把它折成三角筒', highlight: 'pan', n: 3 },
  serve1: { text: '把折好的饼拖到上方发光的订单上松手', highlight: 'order', n: 4 },
  pour2: { text: '第二份来啦！先点锅摊一张饼', highlight: 'pan', n: 5 },
  flip2: { text: '等金色光圈亮起，点饼翻面', highlight: 'pan', n: 6 },
  banana: { text: '饼摊好啦！把香蕉拖到饼面上方靠边处（或点选香蕉再点锅）', highlight: 'banana', n: 7 },
  chocolate: { text: '再把巧克力淋在馅料上', highlight: 'chocolate', n: 8 },
  fold2: { text: '滑动把饼折成三角筒', highlight: 'pan', n: 9 },
  serve2: { text: '把饼拖到发光订单上松手，完成练习！', highlight: 'order', n: 10 },
}

function trainingText() {
  const def = TRAINING_DEFS[trainingStepId]
  return def ? `🎓 练习 ${def.n}/10：${def.text}` : '🎓 跟着提示一步步做'
}

function clearGuidePulses() {
  document.querySelectorAll('.ing-btn.guide-pulse').forEach((el) => el.classList.remove('guide-pulse'))
  document.querySelectorAll('.order-card.guide-pulse-card').forEach((el) => el.classList.remove('guide-pulse-card'))
}

function setTrainingStep(id: string) {
  trainingStepId = id
  const def = TRAINING_DEFS[id]
  clearGuidePulses()
  if (def?.highlight === 'banana' || def?.highlight === 'chocolate') {
    ingredientsEl.querySelector(`[data-ing="${def.highlight}"]`)?.classList.add('guide-pulse')
  } else if (def?.highlight === 'order') {
    orders[0]?.card.classList.add('guide-pulse-card')
  }
  setHint(trainingText())
}

function trainingEvent(kind: 'pour' | 'flip' | 'topping' | 'fold' | 'serve' | 'discard', panIdx = 0) {
  if (!training) return
  const step = trainingStepId
  switch (kind) {
    case 'pour':
      if (step === 'pour1') setTrainingStep('flip1')
      else if (step === 'pour2') setTrainingStep('flip2')
      break
    case 'flip':
      if (step === 'flip1') setTrainingStep('fold1')
      else if (step === 'flip2') setTrainingStep('banana')
      break
    case 'topping':
      if (step === 'banana' || step === 'chocolate') {
        const p = pans[panIdx]
        if (p.toppings.has('banana') && p.toppings.has('chocolate')) setTrainingStep('fold2')
        else if (p.toppings.has('banana')) setTrainingStep('chocolate')
        else setTrainingStep('banana')
      }
      break
    case 'fold':
      if (step === 'fold1') setTrainingStep('serve1')
      else if (step === 'fold2') setTrainingStep('serve2')
      break
    case 'serve':
      if (step === 'serve1') {
        trainingStage2 = true
        spawnOrder('banana_choc')
        setTrainingStep('pour2')
      } else if (step === 'serve2') {
        completeTraining()
      }
      break
    case 'discard':
      if (step !== 'pour1' && step !== 'pour2') setTrainingStep(trainingStage2 ? 'pour2' : 'pour1')
      break
  }
}

function highlightPanIndex(): number {
  const step = trainingStepId
  if (step === 'pour1' || step === 'pour2') return pans.findIndex((p) => p.active && p.stage === 'empty')
  if (step === 'flip1' || step === 'flip2') return pans.findIndex((p) => p.stage === 'cooking1')
  if (step === 'fold1' || step === 'fold2') return pans.findIndex((p) => p.stage === 'cooking2' || p.stage === 'ready')
  if (step === 'discard2') {
    const burnt = pans.findIndex((p) => p.stage === 'burnt')
    if (burnt >= 0) return burnt
    return pans.findIndex((p) => p.stage === 'cooking2' || p.stage === 'ready' || p.stage === 'cooking1')
  }
  return pans.findIndex((p) => p.stage !== 'empty' && p.stage !== 'folded')
}

function updateSpotlight() {
  if (!training || phase !== 'playing' || paused) { spotlightEl.hidden = true; return }
  const def = TRAINING_DEFS[trainingStepId]
  if (!def || def.highlight === 'none') { spotlightEl.hidden = true; return }
  const ar = appEl.getBoundingClientRect()
  let cx = 0, cy = 0, w = 0, h = 0, ok = true
  if (def.highlight === 'pan') {
    const idx = highlightPanIndex()
    if (idx < 0) ok = false
    else {
      const p = panScreenPos(idx)
      const sr = stageEl.getBoundingClientRect()
      cx = sr.left - ar.left + p.x; cy = sr.top - ar.top + p.y; w = 140; h = 140
    }
  } else if (def.highlight === 'banana' || def.highlight === 'chocolate') {
    const btn = ingredientsEl.querySelector(`[data-ing="${def.highlight}"]`)
    if (!btn) ok = false
    else {
      const r = btn.getBoundingClientRect()
      cx = r.left - ar.left + r.width / 2; cy = r.top - ar.top + r.height / 2; w = r.width + 16; h = r.height + 16
    }
  } else {
    const card = orders[0]?.card
    if (!card) ok = false
    else {
      const r = card.getBoundingClientRect()
      cx = r.left - ar.left + r.width / 2; cy = r.top - ar.top + r.height / 2; w = r.width + 14; h = r.height + 14
    }
  }
  if (!ok) { spotlightEl.hidden = true; return }
  spotlightEl.hidden = false
  spotlightEl.style.left = `${cx}px`
  spotlightEl.style.top = `${cy}px`
  spotlightEl.style.width = `${w}px`
  spotlightEl.style.height = `${h}px`
}

function startTraining() {
  audio.ensure()
  training = true; paused = false; trainingStage2 = false
  phase = 'playing'
  coins = 0; hearts = 5; combo = 0; maxCombo = 0; servedCount = 0; perfectCount = 0
  elapsed = 0
  spawnTimer = 999; rushUntil = -1; nextRushAt = 42; nextHeartMilestone = 100
  trashArmed = false; trashBtn.classList.remove('armed')
  clearSelectedIng()
  sizzleShown = -1
  orders.slice().forEach(removeOrder)
  pans.forEach((p, i) => { setPanActive(i, i < 2); resetPan(i) }) // 练习只开2口锅
  startOverlay.hidden = true
  endOverlay.hidden = true
  guideOverlay.hidden = true
  trainingDoneOverlay.hidden = true
  updateHUD()
  spawnOrder('plain')
  setTrainingStep('pour1')
}

function completeTraining() {
  training = false
  phase = 'ended'
  spotlightEl.hidden = true
  clearGuidePulses()
  audio.setSizzle(0); sizzleShown = -1
  trainingDoneOverlay.hidden = false
  audio.fanfare()
  vibrate([40, 60, 40])
}

function showMenu() {
  training = false; paused = false
  phase = 'menu'
  spotlightEl.hidden = true
  clearGuidePulses()
  audio.setSizzle(0); sizzleShown = -1
  endOverlay.hidden = true
  trainingDoneOverlay.hidden = true
  guideOverlay.hidden = true
  startOverlay.hidden = false
  orders.slice().forEach(removeOrder)
  pans.forEach((p) => resetPan(pans.indexOf(p)))
  refreshBestText()
  setHint('点下方「开始营业」开始忙活！')
}

function openGuide() {
  audio.ensure(); audio.click()
  guideExitBtn.hidden = !training
  if (phase === 'playing') { paused = true; audio.setSizzle(0) }
  guideOverlay.hidden = false
}

function closeGuide() {
  guideOverlay.hidden = true
  if (phase === 'playing') { paused = false; sizzleShown = -1 }
}

/* ============================== 订单 ============================== */

const FACES = ['😊', '😋', '🤠', '👵', '🧑', '👧', '🙂', '😄']

function renderOrdersEmpty() {
  if (orders.length === 0) {
    ordersEl.innerHTML = '<div class="order-empty">等待顾客上门…</div>'
  }
}

/* 单日内逐步解锁配方：开局简单单（含单馅快单），30s 后咸口，120s 后解锁三馅豪华单（VIP 30s 后出现） */
function pickRecipeId(): string {
  const pool = elapsed < 30
    ? ['plain', 'banana_choc', 'straw_cream', 'choc', 'strawberry']
    : elapsed < 120
      ? ['plain', 'banana_choc', 'straw_cream', 'ham_cheese', 'choc_straw', 'choc', 'strawberry']
      : RECIPES.map((r) => r.id)
  return pool[Math.floor(Math.random() * pool.length)]
}

/* 随存活时间递增的难度曲线：下单加速、耐心缩短、在场上限放开、VIP 更频繁 */
function spawnIntervalAt(t: number) { return Math.max(4, level().spawn - Math.max(0, t - 30) * 0.035) }
function patienceAt(t: number) { return Math.max(19, level().patience - Math.max(0, t - 30) * 0.07) }
function maxOrdersAt(t: number) { return t < 60 ? 3 : t < 150 ? 4 : 5 }
function vipChanceAt(t: number) { return t < 30 ? 0 : Math.min(0.4, 0.15 + t * 0.0006) }

function spawnOrder(forceRecipeId?: string) {
  if (orders.length >= maxOrdersAt(elapsed)) return
  const recipeId = forceRecipeId ?? pickRecipeId()
  const recipe = RECIPE_MAP.get(recipeId)!
  const vip = !forceRecipeId && Math.random() < vipChanceAt(elapsed)
  const maxPatience = patienceAt(elapsed) * (vip ? 0.55 : 1) * (0.9 + Math.random() * 0.2)

  const card = document.createElement('button')
  card.type = 'button'
  card.className = 'order-card' + (vip ? ' vip' : '')
  const needsHtml = recipe.needs.length === 0
    ? '<span style="font-size:11px;font-weight:800;color:#b07a3e">原味面糊</span>'
    : recipe.needs.map((n) => ING_MAP.get(n)!.emoji).join('')
  card.innerHTML = `
    <div class="order-face">${vip ? '🤩' : FACES[Math.floor(Math.random() * FACES.length)]}</div>
    <div class="order-name">${vip ? '💎VIP ' : ''}${recipe.name}</div>
    <div class="order-needs">${needsHtml}</div>
    <div class="patience-track"><div class="patience-fill"></div></div>`
  const order: Order = {
    id: ++orderSeq, recipeId, patience: maxPatience, maxPatience, vip,
    face: '', card,
    fillEl: card.querySelector('.patience-fill') as HTMLElement,
    faceEl: card.querySelector('.order-face') as HTMLElement,
    warned: false,
  }
  card.addEventListener('click', () => {
    if (phase !== 'playing') return
    card.classList.remove('shake')
    void card.offsetWidth
    card.classList.add('shake')
    setHint('👆 把做好的饼拖到这张订单上松手出餐')
  })
  orders.push(order)
  ordersEl.querySelector('.order-empty')?.remove()
  ordersEl.appendChild(card)
  audio.newOrder()
  if (vip) {
    const r = stageEl.getBoundingClientRect()
    spawnFloat('💎 VIP 双倍小费！', r.width / 2, 46, '#fde68a')
  }
}

function removeOrder(order: Order) {
  const idx = orders.indexOf(order)
  if (idx >= 0) orders.splice(idx, 1)
  order.card.remove()
  renderOrdersEmpty()
}

/* 拖拽上餐：把某口锅里折好的成品拖到指定订单上松手出餐 */
function serveDrag(panIdx: number, order: Order) {
  if (phase !== 'playing') return
  const pan = pans[panIdx]
  if (pan.stage !== 'folded') return
  audio.ensure()
  if (!matchesNeeds(pan, order.recipeId)) {
    order.card.classList.remove('shake')
    void order.card.offsetWidth
    order.card.classList.add('shake')
    vibrate(35)
    setHint('🤔 这份饼和这张单对不上，拖到对得上的订单试试')
    return
  }
  const recipe = RECIPE_MAP.get(order.recipeId)!
  const wasPerfect = pan.perfect
  const ratio = clamp01(order.patience / order.maxPatience)
  let pay = recipe.price + Math.round(ratio * 6) + Math.min(combo, 8)
  if (wasPerfect) pay += 3
  if (order.vip) pay += recipe.price
  coins += pay
  // 挑战里程碑：每挣满 100 金币恢复 1 颗口碑星（上限 5），越能挣越能撑
  while (coins >= nextHeartMilestone) {
    if (hearts < 5) { hearts++; floatAtPan(panIdx, '⭐ 口碑恢复 +1', '#fde047') }
    showBanner(`<img class="inline-icon" src="${GOLD_COIN_URL}" alt=""> 收入突破 ${nextHeartMilestone} 金币！`)
    nextHeartMilestone += 100
  }
  servedCount++
  if (wasPerfect) perfectCount++
  combo++
  maxCombo = Math.max(maxCombo, combo)
  floatAtPan(panIdx, `${wasPerfect ? '✨完美 ' : ''}+${pay} <img class="inline-icon" src="${GOLD_COIN_URL}" alt="">`, wasPerfect ? '#fde047' : '#ffffff')
  resetPan(panIdx)
  removeOrder(order)
  trainingEvent('serve')
  audio.serve(wasPerfect)
  vibrate(wasPerfect ? [25, 40, 25] : 25)
  updateHUD()
  refreshHint()
}

function expireOrder(order: Order) {
  removeOrder(order)
  hearts--
  combo = 0
  audio.expire()
  vibrate([50, 50, 50])
  const r = stageEl.getBoundingClientRect()
  spawnFloat('💢 顾客走了！口碑 -1', r.width / 2, 40, '#fca5a5')
  updateHUD()
  if (hearts <= 0) endGame()
  else refreshHint()
}

/* ============================== 煎锅操作 ============================== */

function pourPan(i: number) {
  const p = pans[i]
  p.stage = 'cooking1'; p.t = 0; p.perfect = false; p.toppings.clear()
  const vi = panVisuals[i]
  vi.crepeGroup.visible = true
  vi.flatMesh.visible = true; vi.foldedGroup.visible = false
  vi.bubbles.visible = true
  rebuildToppings(vi, [], false)
  vi.anim = { kind: 'pour', t: 0, dur: 0.55 }
  audio.pour()
  trainingEvent('pour')
  refreshHint()
}

function flipPan(i: number) {
  const p = pans[i]
  const perfect = p.t >= PERFECT_MIN && p.t <= PERFECT_MAX
  p.perfect = perfect
  p.stage = 'cooking2'; p.t = 0
  panVisuals[i].bubbles.visible = false
  panVisuals[i].anim = { kind: 'flip', t: 0, dur: 0.45 }
  audio.flip(perfect)
  if (perfect) { floatAtPan(i, '✨ 完美翻面 +3', '#fde047'); vibrate(20) }
  else if (p.t < PERFECT_MIN) setHint('🤔 翻面有点早，不过还能吃')
  trainingEvent('flip')
  refreshHint()
}

function toBurnt(i: number) {
  const p = pans[i]
  p.stage = 'burnt'; p.t = 0
  combo = 0
  audio.burn()
  vibrate([60, 40, 60])
  floatAtPan(i, '🔥 烧糊了！', '#f87171')
  updateHUD()
  refreshHint()
}

function discardPan(i: number) {
  const wasBurnt = pans[i].stage === 'burnt'
  resetPan(i)
  audio.discard()
  vibrate(40)
  if (wasBurnt) setHint('🗑️ 已丢弃糊锅，赶紧做下一份')
  trainingEvent('discard')
  refreshHint()
}

function addTopping(i: number, ingId: IngredientId) {
  const p = pans[i]
  const ing = ING_MAP.get(ingId)!
  if (p.stage === 'empty') { setHint('先点锅倒面糊，再加配料哦'); return }
  if (p.stage === 'burnt') { setHint('这锅糊了，点它丢弃重做'); return }
  if (p.stage === 'cooking1') { setHint('饼还没摊好煎好呢，先翻面，摊好后再加馅料！'); vibrate(25); return }
  if (p.stage === 'folded') { setHint('已经折叠啦，来不及加料了'); return }
  if (p.toppings.has(ingId)) { setHint(`已经加过${ing.label}啦`); vibrate(25); return }
  p.toppings.add(ingId)
  rebuildToppings(panVisuals[i], [...p.toppings], false)
  panVisuals[i].anim = { kind: 'pop', t: 0, dur: 0.28 }
  audio.plop()
  vibrate(15)
  trainingEvent('topping', i)
  refreshHint()
}

function tryFold(i: number) {
  const p = pans[i]
  if (p.stage === 'cooking1') { setHint('🙅 还没翻面呢！等金黄时点一下饼面'); vibrate(30); return }
  if (p.stage === 'burnt') { setHint('糊了糊了，点它丢弃'); return }
  if (p.stage !== 'cooking2' && p.stage !== 'ready') return
  if (training && (trainingStepId === 'banana' || trainingStepId === 'chocolate')) {
    setHint('先把馅料加好，再折成三角筒哦'); vibrate(25); return
  }
  p.stage = 'folded'; p.t = 0
  const vi = panVisuals[i]
  vi.bubbles.visible = false
  // 动画前半程保持平面（馅料在饼面上），后半程卷成三角筒并换筒口馅料
  vi.anim = { kind: 'fold', t: 0, dur: 0.5 }
  audio.fold()
  vibrate(20)
  trainingEvent('fold')
  refreshHint()
}

function handlePanTap(i: number) {
  if (phase !== 'playing') return
  const p = pans[i]
  if (!p.active) { setHint('🔒 这口锅明天再解锁，今天先用别的锅'); return }
  if (trashArmed) {
    trashArmed = false
    trashBtn.classList.remove('armed')
    if (p.stage !== 'empty') discardPan(i)
    return
  }
  if (selectedIng && p.stage !== 'empty' && p.stage !== 'burnt' && p.stage !== 'folded') {
    addTopping(i, selectedIng)
    clearSelectedIng()
    return
  }
  switch (p.stage) {
    case 'empty': clearSelectedIng(); pourPan(i); break
    case 'cooking1': flipPan(i); break
    case 'cooking2': setHint('差不多熟啦，滑动可丽饼折叠它 👆'); break
    case 'ready': setHint('👆 滑动可丽饼折叠出餐！'); break
    case 'folded': setHint('把这份饼拖到上方对应的顾客订单上松手 ✅'); break
    case 'burnt': discardPan(i); break
  }
}

/* ============================== 输入：点按 / 滑动 / 拖拽 ============================== */

interface PointerTrack { startX: number; startY: number; x: number; y: number; pan: number; swiped: boolean }
const tracks = new Map<number, PointerTrack>()
const canvas = renderer.domElement

canvas.addEventListener('pointerdown', (e: PointerEvent) => {
  audio.ensure()
  canvas.setPointerCapture(e.pointerId)
  tracks.set(e.pointerId, {
    startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY,
    pan: panAt(e.clientX, e.clientY), swiped: false,
  })
})
canvas.addEventListener('pointermove', (e: PointerEvent) => {
  const tr = tracks.get(e.pointerId)
  if (!tr) return
  tr.x = e.clientX; tr.y = e.clientY
  const dist = Math.hypot(e.clientX - tr.startX, e.clientY - tr.startY)
  if (dist > 44) tr.swiped = true
  if (tr.swiped && !(tr.pan >= 0 && pans[tr.pan].stage === 'folded')) trashBtn.classList.toggle('drag-over', inTrash(e.clientX, e.clientY))
  // 拖着成品上餐：提起饼跟手走，并高亮悬停的订单
  if (tr.swiped && tr.pan >= 0 && pans[tr.pan].stage === 'folded') {
    const vi = panVisuals[tr.pan]
    const lift = Math.min(1, dist / 260)
    vi.crepeGroup.position.y = 0.26 + lift * 0.5
    vi.crepeGroup.rotation.z = -lift * 0.12
    dragGhost.hidden = false
    dragGhost.classList.add('carrying')
    const artKey = finishedArtKey(pans[tr.pan].toppings)
    if (dragGhost.dataset.art !== artKey || !dragGhost.querySelector('img')) {
      dragGhost.dataset.art = artKey
      const art = getFinishedArt(pans[tr.pan].toppings)
      dragGhost.innerHTML = `<img src="${art.dataUrl ?? CREPE_ICON_URL}" alt="" class="ghost-icon">`
    }
    dragGhost.style.left = `${e.clientX}px`
    dragGhost.style.top = `${e.clientY - 14}px`
    const dp = dragDropPoint(e)
    const oid = orderAt(dp.x, dp.y)
    orders.forEach((o) => o.card.classList.toggle('drag-target', o.id === oid))
    trashBtn.classList.toggle('drag-over', inTrash(dp.x, dp.y))
  }
})
function resetCarry(panIdx: number) {
  if (panIdx >= 0) {
    const vi = panVisuals[panIdx]
    vi.crepeGroup.position.y = 0.26
    vi.crepeGroup.rotation.set(0, 0, 0)
  }
  dragGhost.hidden = true
  dragGhost.classList.remove('carrying')
  orders.forEach((o) => o.card.classList.remove('drag-target'))
}
canvas.addEventListener('pointerup', (e: PointerEvent) => {
  const tr = tracks.get(e.pointerId)
  tracks.delete(e.pointerId)
  trashBtn.classList.remove('drag-over')
  const drop = dragDropPoint(e)
  if (tr) resetCarry(tr.pan)
  if (!tr || phase !== 'playing') return
  const pan = tr.pan >= 0 ? tr.pan : panAt(e.clientX, e.clientY)
  if (pan < 0) return
  if (tr.swiped && inTrash(drop.x, drop.y)) {
    // 把饼拖到垃圾桶松手丢弃
    if (pans[pan].stage !== 'empty') discardPan(pan)
    return
  }
  if (tr.swiped && pans[pan].stage === 'folded') {
    // 把成品拖到顾客订单上松手上餐（按成品图中心落点判定）
    const oid = orderAt(drop.x, drop.y)
    const order = oid >= 0 ? orders.find((o) => o.id === oid) : undefined
    if (order) serveDrag(pan, order)
    else setHint('把饼拖到上方对应的顾客订单上松手')
    return
  }
  if (tr.swiped) tryFold(pan)
  else handlePanTap(pan)
})
canvas.addEventListener('pointercancel', (e: PointerEvent) => {
  const tr = tracks.get(e.pointerId)
  tracks.delete(e.pointerId)
  trashBtn.classList.remove('drag-over')
  if (tr) resetCarry(tr.pan)
})
canvas.addEventListener('contextmenu', (e: Event) => e.preventDefault())

/* 配料拖拽 */
interface DragState { ing: IngredientId; pointerId: number; startX: number; startY: number; moved: boolean }
let drag: DragState | null = null
let selectedIngBtn: HTMLButtonElement | null = null

function clearSelectedIng() {
  selectedIng = null
  selectedIngBtn?.classList.remove('selected-chip')
  selectedIngBtn = null
  document.querySelectorAll('.ing-btn.selected-chip').forEach((el) => el.classList.remove('selected-chip'))
}
const selStyle = document.createElement('style')
selStyle.textContent = '.ing-btn.selected-chip{outline:3px solid #f59e0b; background:#fde68a;}'
document.head.appendChild(selStyle)

INGREDIENTS.forEach((ing) => {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'ing-btn'
  btn.dataset.ing = ing.id
  btn.innerHTML = `${ing.emoji}<span>${ing.label}</span>`
  btn.addEventListener('pointerdown', (e) => {
    audio.ensure()
    btn.setPointerCapture(e.pointerId)
    drag = { ing: ing.id, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false }
  })
  btn.addEventListener('pointermove', (e) => {
    if (!drag || drag.pointerId !== e.pointerId) return
    if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 12) {
      drag.moved = true
      dragGhost.hidden = false
      dragGhost.classList.remove('carrying')
      dragGhost.textContent = ing.emoji
    }
    if (drag.moved) {
      dragGhost.style.left = `${e.clientX}px`
      dragGhost.style.top = `${e.clientY - 14}px`
    }
  })
  const finishDrag = (e: PointerEvent) => {
    if (!drag || drag.pointerId !== e.pointerId) return
    const wasDrag = drag.moved
    const ingId = drag.ing
    drag = null
    dragGhost.hidden = true
    if (phase !== 'playing') return
    if (wasDrag) {
      const pan = panAt(e.clientX, e.clientY)
      if (pan >= 0) addTopping(pan, ingId)
    } else {
      // 点选模式：选中配料，再点锅面添加（照顾鼠标/触控板玩家）
      if (selectedIng === ingId) { clearSelectedIng(); setHint('已取消选中配料'); }
      else {
        clearSelectedIng()
        selectedIng = ingId
        selectedIngBtn = btn
        btn.classList.add('selected-chip')
        audio.click()
        setHint(`已选${ing.label} ${ing.emoji}，再点一口煎好的锅添加`)
      }
    }
  }
  btn.addEventListener('pointerup', finishDrag)
  btn.addEventListener('pointercancel', finishDrag)
  ingredientsEl.appendChild(btn)
})

trashBtn.addEventListener('click', () => {
  audio.ensure()
  if (phase !== 'playing') return
  trashArmed = !trashArmed
  trashBtn.classList.toggle('armed', trashArmed)
  audio.click()
  setHint(trashArmed ? '🗑️ 再点一口要丢弃的锅' : '已取消丢弃')
})

/* ============================== 游戏流程 ============================== */

function refreshBestText() {
  const el = $('bestText')
  el.innerHTML = saveData.best > 0
    ? `🏆 历史最佳：<img class="inline-icon" src="${GOLD_COIN_URL}" alt=""> ${saveData.best} 金币 · 看谁能挣得最多！`
    : '还没有纪录，来创造第一个最佳成绩！'
}

function startGame() {
  audio.ensure()
  training = false; paused = false; spotlightEl.hidden = true
  phase = 'playing'
  coins = 0; hearts = 5; combo = 0; maxCombo = 0; servedCount = 0; perfectCount = 0
  elapsed = 0
  spawnTimer = 6; rushUntil = -1; nextRushAt = 42; nextEscalationAt = 120; nextHeartMilestone = 100
  trashArmed = false; trashBtn.classList.remove('armed')
  clearSelectedIng()
  firstSpawnDone = false
  sizzleShown = -1
  orders.slice().forEach(removeOrder)
  pans.forEach((p, i) => {
    setPanActive(i, i < level().activePans)
    resetPan(i)
  })
  startOverlay.hidden = true
  endOverlay.hidden = true
  updateHUD()
  setHint('👆 点一口空锅倒面糊，跟着提示做可丽饼！')
  // 第一单固定原味（教学）
  window.setTimeout(() => { if (phase === 'playing') spawnOrder('plain') }, 700)
  firstSpawnDone = true
}

function endGame() {
  if (phase === 'ended') return
  phase = 'ended'
  audio.setSizzle(0)
  const prevBest = saveData.best
  const isRecord = coins > prevBest
  saveData.best = Math.max(prevBest, coins)
  persist()

  const rank = coins >= 220 ? '🏆 摊位传奇'
    : coins >= 140 ? '👑 摊位传说'
    : coins >= 100 ? '🔥 可丽饼大师'
    : coins >= 70 ? '✨ 熟练摊主'
    : coins >= 40 ? '🌱 新手摊主'
    : '🐣 摊位学徒'

  $('endEmoji').textContent = '💔'
  $('endTitle').textContent = '口碑耗尽…'
  $('rankBadge').textContent = rank
  $('endStats').innerHTML = `<img class="inline-icon" src="${GOLD_COIN_URL}" alt=""> 今日收入 ${coins} 金币${isRecord ? ' 🏆 新纪录！' : ''}\n🏆 历史最佳 ${saveData.best} 金币\n⏱ 营业时长 ${formatElapsed(elapsed)} · ✅ 完成订单 ${servedCount} · ✨完美翻面 ${perfectCount}\n🔥 最高连击 ×${maxCombo}\n顾客都气跑啦…下次手脚再快点！`
  endOverlay.hidden = false
  audio.expire()
  vibrate([80, 60, 80])
}

$('startBtn').addEventListener('click', () => { audio.ensure(); audio.click(); startGame() })
$('againBtn').addEventListener('click', () => { audio.ensure(); audio.click(); startGame() })
$('menuBtn').addEventListener('click', () => {
  audio.click()
  showMenu()
})

/* 新手指南按钮 */
$('guideMenuBtn').addEventListener('click', openGuide)
$('guideHudBtn').addEventListener('click', openGuide)
$('guideCloseBtn').addEventListener('click', () => { audio.click(); closeGuide() })
$('practiceBtn').addEventListener('click', () => {
  audio.ensure(); audio.click()
  guideOverlay.hidden = true
  paused = false
  startTraining()
})
$('guideExitBtn').addEventListener('click', () => { audio.click(); showMenu() })
$('trainingStartBtn').addEventListener('click', () => {
  audio.ensure(); audio.click()
  trainingDoneOverlay.hidden = true
  startGame()
})
$('trainingMenuBtn').addEventListener('click', () => { audio.click(); showMenu() })

/* ============================== 逐帧逻辑 ============================== */

const COL = {
  batter: new THREE.Color(0xf6e7c1),
  golden: new THREE.Color(0xdfa84f),
  deep: new THREE.Color(0xa8621c),
  burnt: new THREE.Color(0x241a15),
}
const _c = new THREE.Color()

function crepeColor(p: PanState, out: THREE.Color) {
  if (p.stage === 'burnt') { out.copy(COL.burnt); return }
  if (p.stage === 'cooking1') {
    if (p.t < PERFECT_MIN) out.copy(COL.batter).lerp(COL.golden, clamp01(p.t / PERFECT_MIN))
    else out.copy(COL.golden).lerp(COL.deep, clamp01((p.t - PERFECT_MIN) / 2) * 0.65)
    return
  }
  // cooking2 / ready / folded
  if (p.t < READY2) out.copy(COL.golden).lerp(COL.deep, clamp01(p.t / READY2))
  else out.copy(COL.deep).lerp(COL.burnt, clamp01((p.t - READY2) / (BURNT2 - READY2)) * 0.55)
}

function updatePan(i: number, dt: number, now: number) {
  const p = pans[i]
  const vi = panVisuals[i]

  if (phase === 'playing' && !paused && p.active) {
    if (p.stage === 'cooking1') {
      p.t += dt
      if (p.t >= BURNT1) toBurnt(i)
    } else if (p.stage === 'cooking2' || p.stage === 'ready') {
      p.t += dt
      if (p.stage === 'cooking2' && p.t >= READY2) { p.stage = 'ready'; refreshHint() }
      if (p.t >= BURNT2) toBurnt(i)
    }
  }

  // 颜色
  if (p.stage !== 'empty') {
    crepeColor(p, _c)
    vi.crepeMat.color.copy(_c)
  }

  // 动画
  const a = vi.anim
  if (a.kind) {
    a.t += dt
    const k = clamp01(a.t / a.dur)
    if (a.kind === 'pour') {
      const e = 1 - Math.pow(1 - k, 3)
      vi.crepeGroup.scale.setScalar(0.15 + 0.85 * e)
      // 面糊由厚变薄摊开，铲子绕圈摊饼
      vi.flatMesh.scale.set(1, 2.1 - 1.1 * e, 1)
      const ang = k * Math.PI * 3
      const rad = 0.12 + 0.68 * e
      vi.spreader.visible = true
      vi.spreader.position.set(Math.cos(ang) * rad, 0.38, Math.sin(ang) * rad)
      vi.spreader.rotation.y = -ang
    } else if (a.kind === 'flip') {
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2
      vi.crepeGroup.position.y = 0.26 + Math.sin(k * Math.PI) * 0.95
      vi.crepeGroup.rotation.x = Math.PI * 2 * e
    } else if (a.kind === 'fold') {
      // 平饼卷起成三角甜筒：由平躺转到竖立筒口朝向镜头
      const e = 1 - Math.pow(1 - k, 3)
      const rot = -1.15 + (-0.28 + 1.15) * e
      const fs = 0.55 + 0.45 * e
      if (k >= 0.38 && vi.flatMesh.visible) {
        vi.flatMesh.visible = false
        vi.bubbles.visible = false
        vi.foldedGroup.visible = true
        rebuildToppings(vi, [...p.toppings], true)
      }
      if (vi.foldedGroup.visible) {
        vi.foldedGroup.rotation.x = rot
        vi.foldedGroup.scale.setScalar(fs)
        vi.toppingGroup.rotation.x = rot
        vi.toppingGroup.scale.setScalar(fs)
      }
    } else if (a.kind === 'pop') {
      vi.toppingGroup.scale.setScalar(0.5 + 0.5 * (1 - Math.pow(1 - k, 2)))
    }
    if (k >= 1) {
      a.kind = ''
      vi.crepeGroup.scale.setScalar(1)
      vi.crepeGroup.position.y = 0.26
      vi.crepeGroup.rotation.x = 0
      vi.toppingGroup.scale.setScalar(1)
      vi.flatMesh.scale.set(1, 1, 1)
      vi.spreader.visible = false
      vi.foldedGroup.rotation.x = -0.28
      vi.foldedGroup.scale.setScalar(1)
      vi.toppingGroup.rotation.x = vi.foldedGroup.visible ? -0.28 : 0
    }
  }

  // 烧糊抖动
  if (p.stage === 'burnt') {
    vi.group.position.x = PAN_X[i] + Math.sin(now * 38 + i) * 0.02
  } else {
    vi.group.position.x = PAN_X[i]
  }

  // 状态光圈
  let ringMode: 'gold' | 'red' | 'green' | 'off' = 'off'
  if (p.active) {
    if (p.stage === 'cooking1' && p.t >= PERFECT_MIN && p.t <= PERFECT_MAX) ringMode = 'gold'
    else if (p.stage === 'cooking1' && p.t > PERFECT_MAX) ringMode = 'red'
    else if ((p.stage === 'cooking2' || p.stage === 'ready') && p.t > BURNT2 - 2) ringMode = 'red'
    else if (p.stage === 'ready' || p.stage === 'folded') ringMode = 'green'
  }
  vi.ring.visible = ringMode !== 'off'
  if (vi.ring.visible) {
    const col = ringMode === 'gold' ? 0xfacc15 : ringMode === 'red' ? 0xef4444 : 0x22c55e
    vi.ringMat.color.setHex(col)
    vi.ringMat.emissive.setHex(col)
    vi.ringMat.emissiveIntensity = 1.1 + Math.sin(now * (ringMode === 'red' ? 14 : 6)) * 0.6
    const s = 1 + Math.sin(now * 6) * 0.04
    vi.ring.scale.set(s, s, 1)
  }

  // 蒸汽 / 烟雾
  const steaming = p.stage === 'cooking1' || p.stage === 'cooking2' || p.stage === 'ready' || p.stage === 'folded' || p.stage === 'burnt'
  const baseOpacity = p.stage === 'burnt' ? 0.75 : p.stage === 'ready' || p.stage === 'folded' ? 0.22 : 0.45
  vi.smoke.forEach((s) => {
    s.age += dt * (p.stage === 'burnt' ? 1.7 : 1)
    if (s.age > s.life) { s.age = 0; s.life = 1.4 + Math.random() * 1.2 }
    const f = s.age / s.life
    s.sprite.position.set(
      Math.sin(now * 1.4 + s.seed) * 0.22 + f * 0.3,
      0.45 + f * 1.8,
      Math.cos(now + s.seed) * 0.15,
    )
    const sc = 0.45 + f * 1.15
    s.sprite.scale.set(sc, sc, 1)
    s.mat.opacity = steaming ? Math.sin(f * Math.PI) * baseOpacity : 0
    s.mat.color.setHex(p.stage === 'burnt' ? 0x555555 : 0xffffff)
    s.sprite.visible = steaming
  })
}

function updateSizzleAudio() {
  const cookingCount = pans.filter((p) => p.stage === 'cooking1' || p.stage === 'cooking2' || p.stage === 'ready').length
  const burntCount = pans.filter((p) => p.stage === 'burnt').length
  const sizzle = Math.min(1, cookingCount * 0.35 + burntCount * 0.5)
  if (Math.abs(sizzle - sizzleShown) > 0.05) { sizzleShown = sizzle; audio.setSizzle(sizzle) }
}

function updateGame(dt: number) {
  if (training) { updateSizzleAudio(); updateHUD(); return }
  elapsed += dt

  // 午休人潮（周期性来袭，撑得越久越忙）
  if (elapsed >= nextRushAt) {
    rushUntil = elapsed + 22
    nextRushAt += 50
    showBanner('🔥 午休人潮来了！')
    audio.burn()
    vibrate([40, 50, 40])
  }
  const rushing = elapsed < rushUntil

  // 难度升级提示（每2分钟：下单更快、耐心更短）
  if (elapsed >= nextEscalationAt) {
    nextEscalationAt += 120
    showBanner('🔥 顾客越来越多了！')
    vibrate([30, 40, 30])
  }

  // 发单（间隔随存活时间缩短）
  spawnTimer -= dt
  if (spawnTimer <= 0) {
    if (orders.length < maxOrdersAt(elapsed)) spawnOrder()
    spawnTimer = spawnIntervalAt(elapsed) * (rushing ? 0.62 : 1) * (0.85 + Math.random() * 0.3)
  }

  // 订单耐心
  for (const o of [...orders]) {
    o.patience -= dt
    const ratio = clamp01(o.patience / o.maxPatience)
    o.fillEl.style.width = `${ratio * 100}%`
    o.fillEl.classList.toggle('warn', ratio < 0.5 && ratio >= 0.25)
    o.fillEl.classList.toggle('late', ratio < 0.25)
    const face = ratio > 0.5 ? (o.vip ? '🤩' : '😊') : ratio > 0.25 ? (o.vip ? '😤' : '😐') : '😠'
    if (o.faceEl.textContent !== face) o.faceEl.textContent = face
    if (ratio < 0.25 && !o.warned) { o.warned = true; audio.tick() }
    if (o.patience <= 0) expireOrder(o)
  }

  // 煎糊声强度
  updateSizzleAudio()

  updateHUD()
}

let hintTick = 0
const clock = new THREE.Clock()
function loop() {
  requestAnimationFrame(loop)
  const dt = Math.min(clock.getDelta(), 0.05)
  const now = clock.elapsedTime
  if (phase === 'playing' && !paused) {
    updateGame(dt)
    hintTick += dt
    if (hintTick > 0.25) { hintTick = 0; refreshHint() }
  }
  for (let i = 0; i < 3; i++) updatePan(i, dt, now)
  updateSpotlight()
  renderer.render(scene, camera)
}

/* ============================== 初始化 ============================== */

refreshBestText()
RECIPES.forEach((r) => getFinishedArt(r.needs))
renderOrdersEmpty()
pans.forEach((p, i) => setPanActive(i, i < DAY_CONFIG.activePans))
updateHUD()
setHint('点下方「开始营业」开始忙活！')
loop()
