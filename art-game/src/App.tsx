import './App.css'
import { motion } from 'framer-motion'
import { useEffect, useRef } from 'react'

type Mood = 'positive' | 'negative' | 'neutral'

// Each "pixel" of text is rendered as a BLOCK×BLOCK square on the canvas
const BLOCK = 4
const FONT_PX = 24   // font size used for rasterization

const CW = 520
const CH = 520
const GROUND_Y = CH
const MAX_FALLING = 8
const SPAWN_MS = 2400
const GRAVITY = 0.45

interface Blk { rx: number; ry: number }  // offset within word bounding box

interface FallingWord {
  id: number
  mood: Mood
  x: number   // left of word bounding box (snapped to BLOCK grid)
  y: number   // top of word bounding box
  blocks: Blk[]
  vy: number
}

interface SettledBlock { x: number; y: number; color: string }

interface Particle {
  x: number; y: number
  vx: number; vy: number
  life: number; maxLife: number
  color: string
}

const PALETTE: { mood: Mood; texts: string[] }[] = [
  { mood: 'positive', texts: ['quiet light', 'breathe', 'soft edges', 'stillness', 'gentle orbit'] },
  { mood: 'neutral',  texts: ['between thoughts', 'weightless', 'pause here', 'in transit', 'unspoken'] },
  { mood: 'negative', texts: ['static noise', 'doubt', 'fracture', 'echoes', 'gravity'] },
]

function moodColor(mood: Mood): string {
  if (mood === 'positive') return '#5ed17a'
  if (mood === 'negative') return '#e84055'
  return '#d0d0d0'
}

function lighten(hex: string, t: number): string {
  const r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16)
  return `rgb(${Math.min(255,(r+(255-r)*t)|0)},${Math.min(255,(g+(255-g)*t)|0)},${Math.min(255,(b+(255-b)*t)|0)})`
}

function darken(hex: string, t: number): string {
  const r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16)
  return `rgb(${(r*(1-t))|0},${(g*(1-t))|0},${(b*(1-t))|0})`
}

function pickRandom(): { text: string; mood: Mood } {
  const p = PALETTE[Math.floor(Math.random() * PALETTE.length)]
  return { text: p.texts[Math.floor(Math.random() * p.texts.length)], mood: p.mood }
}

// Render text onto an offscreen canvas and sample it into BLOCK-sized cells
function rasterize(text: string): Blk[] {
  const off = document.createElement('canvas')
  const c = off.getContext('2d')!
  const font = `bold ${FONT_PX}px "Space Mono", ui-monospace, monospace`
  c.font = font
  const pad = BLOCK
  off.width  = Math.ceil(c.measureText(text).width) + pad * 2
  off.height = Math.ceil(FONT_PX * 1.35) + pad * 2

  c.font = font
  c.fillStyle = '#fff'
  c.textBaseline = 'top'
  c.fillText(text, pad, pad)

  const { data, width, height } = c.getImageData(0, 0, off.width, off.height)
  const out: Blk[] = []

  for (let by = 0; by + BLOCK <= height; by += BLOCK) {
    for (let bx = 0; bx + BLOCK <= width; bx += BLOCK) {
      let hit = false
      outer:
      for (let dy = 0; dy < BLOCK; dy++)
        for (let dx = 0; dx < BLOCK; dx++)
          if (data[((by+dy)*width+(bx+dx))*4+3] > 80) { hit = true; break outer }
      if (hit) out.push({ rx: bx, ry: by })
    }
  }
  return out
}

// Height map: hmap[col] = topmost Y of settled content in that pixel column
// Initially GROUND_Y (empty floor)
function makeHmap(): Int32Array { return new Int32Array(CW).fill(GROUND_Y) }

// Returns the word.y at which word would rest given current hmap
function getSettleY(wx: number, blocks: Blk[], hmap: Int32Array): number {
  let best = Infinity
  for (const b of blocks) {
    const x0 = Math.round(wx + b.rx)
    for (let dx = 0; dx < BLOCK; dx++) {
      const col = x0 + dx
      if (col >= 0 && col < CW) {
        const candidate = hmap[col] - b.ry - BLOCK
        if (candidate < best) best = candidate
      }
    }
  }
  return best === Infinity ? GROUND_Y - BLOCK : best
}

// Draw one BLOCK×BLOCK pixel cell with a bevel 3-D look
function drawBlock(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  const s = BLOCK - 1  // leave 1 px gap between blocks
  ctx.fillStyle = color
  ctx.fillRect(x, y, s, s)
  // top / left highlight
  ctx.fillStyle = lighten(color, 0.38)
  ctx.fillRect(x, y, s, 1)
  ctx.fillRect(x, y, 1, s)
  // bottom / right shadow
  ctx.fillStyle = darken(color, 0.42)
  ctx.fillRect(x + s - 1, y, 1, s)
  ctx.fillRect(x, y + s - 1, s, 1)
}

function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return
    const ctx = canvas.getContext('2d'); if (!ctx) return

    const falling: FallingWord[] = []
    const settled: SettledBlock[] = []
    const particles: Particle[] = []
    const hmap = makeHmap()
    let nextId = 0
    const raf = { id: 0 }

    // ── Spawn a new word ──────────────────────────────────────────────
    const spawn = () => {
      if (falling.length >= MAX_FALLING) return
      const { text, mood } = pickRandom()
      const blocks = rasterize(text)
      if (!blocks.length) return

      const wordW = Math.max(...blocks.map(b => b.rx + BLOCK))
      const margin = BLOCK * 3
      const rawX = margin + Math.random() * Math.max(0, CW - wordW - margin * 2)
      const x = Math.round(rawX / BLOCK) * BLOCK  // snap to grid

      falling.push({ id: nextId++, mood, x, y: -(FONT_PX * 2), blocks, vy: 0.5 })
    }

    // ── Particle burst on settle ──────────────────────────────────────
    const burst = (word: FallingWord) => {
      const color = moodColor(word.mood)
      const wordW = Math.max(...word.blocks.map(b => b.rx + BLOCK))
      const wordH = Math.max(...word.blocks.map(b => b.ry + BLOCK))
      const cx = word.x + wordW / 2
      const cy = word.y + wordH
      const count = Math.min(36, Math.max(14, word.blocks.length >> 1))

      for (let i = 0; i < count; i++) {
        const angle = (Math.random() - 0.5) * Math.PI * 1.2
        const speed = 0.7 + Math.random() * 2.1
        const life  = 26 + Math.random() * 22
        particles.push({
          x: cx + (Math.random() - 0.5) * wordW * 0.6,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: -Math.abs(Math.sin(angle) * speed * 1.3),
          life, maxLife: life, color,
        })
      }
    }

    // ── Render ────────────────────────────────────────────────────────
    const draw = () => {
      ctx.fillStyle = '#080808'
      ctx.fillRect(0, 0, CW, CH)

      // Settled pixel blocks
      for (const b of settled) drawBlock(ctx, b.x, b.y, b.color)

      // Falling words — draw depth shadow first, then main blocks
      for (const w of falling) {
        const color  = moodColor(w.mood)
        const shadow = darken(color, 0.62)
        for (const b of w.blocks) {
          ctx.fillStyle = shadow
          ctx.fillRect(w.x + b.rx + BLOCK, w.y + b.ry + BLOCK, BLOCK - 1, BLOCK - 1)
        }
        for (const b of w.blocks) drawBlock(ctx, w.x + b.rx, w.y + b.ry, color)
      }

      // Particles
      ctx.save()
      for (const p of particles) {
        ctx.globalAlpha = Math.max(0, (p.life / p.maxLife) * 0.88)
        ctx.fillStyle   = p.color
        ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3)
      }
      ctx.globalAlpha = 1
      ctx.restore()
    }

    // ── Main loop ─────────────────────────────────────────────────────
    let last = performance.now()

    const loop = (time: number) => {
      const dt = Math.min((time - last) / 16.67, 2.5); last = time

      // Update falling words
      for (let i = falling.length - 1; i >= 0; i--) {
        const w = falling[i]
        w.vy += GRAVITY * dt
        w.y  += w.vy * dt

        const sy = getSettleY(w.x, w.blocks, hmap)
        if (w.y >= sy) {
          w.y = sy
          // Convert to settled blocks and update height map
          const color = moodColor(w.mood)
          for (const b of w.blocks) {
            const bx = Math.round(w.x + b.rx)
            const by = Math.round(w.y + b.ry)
            settled.push({ x: bx, y: by, color })
            for (let dx = 0; dx < BLOCK; dx++) {
              const col = bx + dx
              if (col >= 0 && col < CW && by < hmap[col]) hmap[col] = by
            }
          }
          falling.splice(i, 1)
          burst(w)
        }
      }

      // Trim settled array when it gets huge, then rebuild hmap
      if (settled.length > 10_000) {
        settled.splice(0, 1000)
        hmap.fill(GROUND_Y)
        for (const b of settled)
          for (let dx = 0; dx < BLOCK; dx++) {
            const col = b.x + dx
            if (col >= 0 && col < CW && b.y < hmap[col]) hmap[col] = b.y
          }
      }

      // Update particles
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i]
        p.x += p.vx * dt; p.y += p.vy * dt
        p.vy += 0.2 * dt;  p.vx *= 0.97
        p.life -= dt
        if (p.life <= 0) particles.splice(i, 1)
      }

      draw()
      raf.id = requestAnimationFrame(loop)
    }

    raf.id = requestAnimationFrame(loop)
    const timer = setInterval(spawn, SPAWN_MS)
    spawn()  // immediate first word

    return () => { cancelAnimationFrame(raf.id); clearInterval(timer) }
  }, [])

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#050505]">
      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 1.1, ease: [0.16, 1, 0.3, 1] }}
        className="relative"
      >
        <div className="pointer-events-none absolute -inset-6 md:-inset-8 rounded-[2.2rem] bg-gradient-to-br from-white/5 via-transparent to-white/10 blur-3xl opacity-80" />
        <div className="relative rounded-[1.9rem] border border-white/10 bg-black/70 shadow-[0_32px_90px_rgba(0,0,0,0.9)] backdrop-blur-xl p-4 md:p-6">
          <canvas
            ref={canvasRef}
            width={CW}
            height={CH}
            className="block w-[320px] h-[320px] md:w-[420px] md:h-[420px] lg:w-[480px] lg:h-[480px] rounded-[1.5rem] border border-white/12 bg-canvasBg shadow-[0_24px_70px_rgba(0,0,0,0.95)]"
          />
        </div>
      </motion.div>
    </div>
  )
}

export default App
