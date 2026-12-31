export interface Fireworks {
  launch: () => void
  destroy: () => void
}

interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  color: string
  size: number
}

const COLORS = ['#ffd34d', '#ff7a4d', '#fff0bf', '#5fd0c5', '#ff9ec4']

/** Small canvas fireworks. The loop runs only while something is in the air. */
export function createFireworks(canvas: HTMLCanvasElement): Fireworks {
  const ctx = canvas.getContext('2d')
  let sparks: Spark[] = []
  let rockets: { x: number; y: number; to: number; color: string }[] = []
  let frame = 0
  let last = 0

  const resize = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = canvas.clientWidth * ratio
    canvas.height = canvas.clientHeight * ratio
    ctx?.setTransform(ratio, 0, 0, ratio, 0, 0)
  }

  const burst = (x: number, y: number, color: string) => {
    const count = 54
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2
      const speed = 60 + Math.random() * 130
      sparks.push({
        x, y, color,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        age: 0,
        life: 1 + Math.random() * 0.8,
        size: 1.4 + Math.random() * 1.6,
      })
    }
  }

  const draw = (time: number) => {
    if (!ctx) return
    const dt = Math.min((time - last) / 1000, 0.05)
    last = time
    ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight)

    rockets = rockets.filter((r) => {
      r.y -= 460 * dt
      ctx.globalAlpha = 0.9
      ctx.fillStyle = r.color
      ctx.fillRect(r.x - 1, r.y, 2, 14)
      if (r.y > r.to) return true
      burst(r.x, r.y, r.color)
      return false
    })

    sparks = sparks.filter((p) => {
      p.age += dt
      if (p.age >= p.life) return false
      p.vy += 70 * dt
      p.vx *= 0.985
      p.vy *= 0.985
      p.x += p.vx * dt
      p.y += p.vy * dt
      ctx.globalAlpha = 1 - p.age / p.life
      ctx.fillStyle = p.color
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
      ctx.fill()
      return true
    })

    frame = rockets.length || sparks.length ? requestAnimationFrame(draw) : 0
  }

  resize()
  window.addEventListener('resize', resize)

  return {
    launch() {
      if (sparks.length > 600) return
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      rockets.push({
        x: width * (0.35 + Math.random() * 0.6),
        y: height * 0.72,
        to: height * (0.12 + Math.random() * 0.26),
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
      })
      if (!frame) {
        last = performance.now()
        frame = requestAnimationFrame(draw)
      }
    },
    destroy() {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
    },
  }
}
