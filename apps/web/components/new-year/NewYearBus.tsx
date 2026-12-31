'use client'

import Link from 'next/link'
import { Danfo } from 'next/font/google'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createFireworks, type Fireworks } from './fireworks'
import styles from './NewYearBus.module.css'

/**
 * Homepage countdown to 2027: a Lagos danfo driving to midnight. Its lit
 * windows are the clock. It takes itself down on 8 January, so nobody has to
 * remember to remove it.
 */

const danfo = Danfo({ subsets: ['latin'], weight: '400', display: 'swap' })

// Midnight in Lagos, which is one hour ahead of UTC all year.
export const MIDNIGHT = Date.UTC(2026, 11, 31, 23, 0, 0)
export const SEASON_ENDS = Date.UTC(2027, 0, 7, 23, 0, 0)

const SLOGANS = ['No shaking', 'E go better', 'Slow but sure', 'Who no work no chop']

const two = (n: number) => String(n).padStart(2, '0')
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

export default function NewYearBus() {
  // Unknown until the page is running: the server's clock is not the visitor's.
  const [now, setNow] = useState<number | null>(null)
  const [stopped, setStopped] = useState(false)
  const [slogan, setSlogan] = useState(0)
  const [honking, setHonking] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const fireworksRef = useRef<Fireworks | null>(null)
  const audioRef = useRef<AudioContext | null>(null)

  const over = now !== null && now >= SEASON_ENDS
  const arrived = now !== null && now >= MIDNIGHT
  const secondsLeft = now === null ? null : Math.max(0, Math.ceil((MIDNIGHT - now) / 1000))
  const nearlyThere = secondsLeft !== null && secondsLeft <= 60

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      const t = Date.now()
      setNow(t)
      // Wake on the second, and stop waking once there is nothing left to count.
      if (t < MIDNIGHT) timer = setTimeout(tick, 1000 - (t % 1000) + 5)
      else if (t < SEASON_ENDS) timer = setTimeout(tick, 60_000)
    }
    tick()
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!canvasRef.current || over) return
    const fireworks = createFireworks(canvasRef.current)
    fireworksRef.current = fireworks
    return () => {
      fireworks.destroy()
      fireworksRef.current = null
    }
  }, [over])

  // Midnight: a proper show, then one now and again while the page is open.
  useEffect(() => {
    if (!arrived || over || stopped) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const opening = Array.from({ length: 12 }, (_, i) => setTimeout(() => fireworksRef.current?.launch(), i * 450))
    const after = setInterval(() => {
      if (!document.hidden) fireworksRef.current?.launch()
    }, 2600)
    return () => {
      opening.forEach(clearTimeout)
      clearInterval(after)
    }
  }, [arrived, over, stopped])

  const blowHorn = useCallback(() => {
    setSlogan((s) => (s + 1) % SLOGANS.length)
    setHonking(true)
    setTimeout(() => setHonking(false), 450)
    playHorn(audioRef)
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) fireworksRef.current?.launch()
  }, [])

  if (over) return null

  const h = secondsLeft === null ? null : Math.floor(secondsLeft / 3600)
  const m = secondsLeft === null ? null : Math.floor((secondsLeft % 3600) / 60)
  const s = secondsLeft === null ? null : secondsLeft % 60

  const windows = arrived
    ? ['20', '27', '★']
    : [h === null ? '' : two(h), m === null ? '' : two(m), s === null ? '' : two(s)]
  const spoken =
    h === null || m === null
      ? 'Counting down to midnight in Lagos'
      : h === 0 && m === 0
        ? 'Less than a minute until midnight in Lagos'
        : `${plural(h, 'hour')} and ${plural(m, 'minute')} until midnight in Lagos`

  return (
    <section
      id="new-year"
      className={styles.stage}
      data-arrived={arrived}
      data-nearly={nearlyThere}
      data-stopped={stopped}
      aria-labelledby="new-year-title"
      suppressHydrationWarning
    >
      <canvas ref={canvasRef} className={styles.fireworks} aria-hidden="true" />

      <div className={styles.words}>
        <h2 id="new-year-title" className={`${styles.title} ${danfo.className}`}>
          {arrived ? 'Welcome to 2027' : 'Last bus to 2027'}
        </h2>
        <p className={styles.lede}>
          {arrived
            ? 'Happy New Year from Bixfind. Who do you need first?'
            : 'It leaves at midnight, Lagos time. Find someone good for the job before it goes.'}
        </p>
        <div className={styles.actions}>
          <Link href="/search" className={styles.primary}>
            Find a provider
          </Link>
          <button type="button" className={styles.secondary} onClick={blowHorn}>
            Blow the horn
          </button>
          <button type="button" className={styles.quiet} onClick={() => setStopped((v) => !v)}>
            {arrived ? (stopped ? 'Start fireworks' : 'Stop fireworks') : stopped ? 'Start the bus' : 'Stop the bus'}
          </button>
        </div>
      </div>

      <div role="timer" aria-label={arrived ? 'It is 2027 in Lagos' : spoken} className={styles.road}>
        <div aria-hidden="true">
          <Skyline />
          <div className={styles.tarmac} />
          <div className={styles.lane} />
          <div className={styles.stop}>
            <span className={danfo.className}>2027</span>
          </div>
          <div className={styles.bus} data-honking={honking}>
            <Bus
              windows={windows}
              labels={arrived ? ['Happy', 'New', 'Year'] : ['hours', 'minutes', 'seconds']}
              slogan={SLOGANS[slogan]}
              lettering={danfo.className}
            />
          </div>
        </div>
      </div>

      <p className="sr-only" role="status">
        {arrived ? 'Happy New Year. It is 2027 in Lagos.' : ''}
      </p>
      {/* This page is built ahead of time, so after the season the saved copy
          would show the bus for a moment before the code above removes it. */}
      <script
        dangerouslySetInnerHTML={{
          __html: `if(Date.now()>=${SEASON_ENDS})document.getElementById('new-year').hidden=true`,
        }}
      />
    </section>
  )
}

/** Two notes a third apart, like the air horns on Lagos buses. */
function playHorn(ref: { current: AudioContext | null }) {
  try {
    ref.current ??= new AudioContext()
    const ctx = ref.current
    void ctx.resume()
    const out = ctx.createGain()
    out.connect(ctx.destination)
    const t = ctx.currentTime
    for (const [start, length] of [[0, 0.12], [0.17, 0.26]]) {
      out.gain.setValueAtTime(0, t + start)
      out.gain.linearRampToValueAtTime(0.05, t + start + 0.02)
      out.gain.setValueAtTime(0.05, t + start + length - 0.03)
      out.gain.linearRampToValueAtTime(0, t + start + length)
    }
    for (const frequency of [349, 440]) {
      const note = ctx.createOscillator()
      note.type = 'sawtooth'
      note.frequency.value = frequency
      note.connect(out)
      note.start(t)
      note.stop(t + 0.5)
    }
  } catch {
    // No sound available. The bus still hops.
  }
}

function Skyline() {
  // Drawn twice side by side so the scroll can loop without a seam.
  const tile = (x: number) => (
    <g transform={`translate(${x} 0)`}>
      <path d="M0 150V104h40V80h34v24h30V58h12V40h22v18h10v92h26V88h48v62h30V70l24-14 24 14v80h34v-50h42v50h40V46h14V28h6v18h14v104h36V92h50v58h30v-38h44v38h34V74h40v76h52V98h38v52h40V62h30v88h46v-44h34v44Z" />
      <path className={styles.lights} d="M52 92h5v7h-5zM52 108h5v7h-5zM60 124h5v7h-5zM112 70h5v7h-5zM120 90h5v7h-5zM112 112h5v7h-5zM182 100h5v7h-5zM206 118h5v7h-5zM262 90h5v7h-5zM278 110h5v7h-5zM423 62h5v7h-5zM437 84h5v7h-5zM423 106h5v7h-5zM464 104h5v7h-5zM582 88h5v7h-5zM596 112h5v7h-5z" />
      {/* The cable-stayed bridge from Lekki to Ikoyi */}
      <path d="M820 150V34M820 38l-96 100M820 38l-64 100M820 38l-32 100M820 38l96 100M820 38l64 100M820 38l32 100" fill="none" stroke="currentColor" strokeWidth="3.5" />
      <path d="M690 136h260v8H690z" />
    </g>
  )
  return (
    <svg className={styles.skyline} viewBox="0 0 2000 150" preserveAspectRatio="xMinYMax slice" fill="currentColor">
      {tile(0)}
      {tile(1000)}
    </svg>
  )
}

function Bus({ windows, labels, slogan, lettering }: { windows: string[]; labels: string[]; slogan: string; lettering: string }) {
  return (
    <svg viewBox="0 0 680 372" className={styles.busArt}>
      <ellipse cx="340" cy="352" rx="310" ry="13" fill="#0d0b16" opacity=".55" />
      {/* Headlight beam */}
      <defs>
        <linearGradient id="new-year-beam">
          <stop offset="0" stopColor="#ffe9a8" stopOpacity=".6" />
          <stop offset="1" stopColor="#ffe9a8" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M644 244 L860 214 V352 L644 264Z" fill="url(#new-year-beam)" />

      <g className={styles.body}>
        {/* Roof rack, loaded with what providers bring to work */}
        <g stroke="#201c2e" strokeWidth="4" fill="none">
          <path d="M70 92H512M92 92v14M200 92v14M308 92v14M416 92v14M498 92v14" />
        </g>
        {/* Ladder */}
        <g stroke="#d9d3c4" strokeWidth="5" fill="none">
          <path d="M78 84H352M78 70H352M104 70v14M136 70v14M168 70v14M200 70v14M232 70v14M264 70v14M296 70v14M328 70v14" />
        </g>
        {/* Caterer's pot */}
        <path d="M96 34h70v28q0 6-6 6h-58q-6 0-6-6z" fill="#b9bcc7" />
        <path d="M90 30h82v7H90zM125 20h12v10h-12z" fill="#dfe2ea" />
        <path d="M84 44h12v8H84zM166 44h12v8h-12z" fill="#8d91a0" />
        {/* DJ's speaker */}
        <rect x="196" y="4" width="54" height="64" rx="4" fill="#2b2740" stroke="#4b4568" strokeWidth="3" />
        <circle cx="223" cy="22" r="8" fill="#6d6694" />
        <circle cx="223" cy="47" r="15" fill="#6d6694" />
        <circle cx="223" cy="47" r="6" fill="#2b2740" />
        {/* Toolbox */}
        <rect x="270" y="36" width="78" height="32" rx="4" fill="#d8402f" />
        <path d="M292 36v-10h34v10" fill="none" stroke="#d8402f" strokeWidth="6" />
        <path d="M270 48h78" stroke="#8f2318" strokeWidth="4" />
        {/* Barber's pole */}
        <g>
          <rect x="376" y="30" width="22" height="56" fill="#fff8e7" />
          <path d="M376 44l22-12v11l-22 12zM376 72l22-12v11l-22 12z" fill="#d8402f" />
          <path d="M376 58l22-12v5l-22 12zM376 86l22-12v5l-22 7z" fill="#2f63c9" />
          <path d="M372 24h30v8h-30zM372 84h30v8h-30z" fill="#dfe2ea" />
        </g>
        {/* Mop and bucket */}
        <path d="M424 56h44l-6 34h-32z" fill="#3aa6a0" />
        <path d="M426 56q20-26 40 0" fill="none" stroke="#dfe2ea" strokeWidth="3" />
        <path d="M452 62 L486 12" stroke="#c99a5b" strokeWidth="6" />
        <path d="M478 6q14-6 22 8l-12 14q-10-2-14-12z" fill="#fff8e7" />

        {/* Bodywork */}
        <path d="M58 106H520q34 0 52 34l32 62 34 12q10 4 10 16v70q0 12-12 12H50q-14 0-14-14V130q0-24 22-24z" fill="#f7b500" />
        <path d="M58 106H520q34 0 52 34l5 10H36v-20q0-24 22-24z" fill="#ffc933" opacity=".7" />
        {/* The two black stripes */}
        <path d="M36 226H646v9H36zM36 266H648v9H36z" fill="#16130e" />

        {/* Destination board */}
        <rect x="506" y="78" width="78" height="32" rx="4" fill="#16130e" />
        <text x="545" y="102" textAnchor="middle" fontSize="22" fill="#ffd34d" className={lettering}>2027</text>

        {/* The clock: three lit windows */}
        {windows.map((value, i) => (
          <g key={i} transform={`translate(${62 + i * 134} 124)`}>
            <rect width="122" height="88" rx="10" fill="#16130e" />
            <rect x="5" y="5" width="112" height="78" rx="6" fill="#fff0bf" />
            <text x="61" y="67" textAnchor="middle" fontSize="66" className={styles.digits}>{value}</text>
            <text x="61" y="133" textAnchor="middle" fontSize="22" className={styles.unit}>
              {labels[i]}
            </text>
          </g>
        ))}

        {/* Driver, elbow out of the window */}
        <path d="M474 124h42q22 0 33 21l30 57q2 4-3 4H474q-8 0-8-8v-66q0-8 8-8z" fill="#16130e" />
        <path d="M476 130h40q18 0 28 19l27 51h-95q-4 0-4-4v-62q0-4 4-4z" fill="#6b5a8e" />
        <path d="M494 200q0-30 24-30t26 30z" fill="#2f8f5b" />
        <circle cx="520" cy="156" r="14" fill="#5a3524" />
        <path d="M505 153q0-17 15-17 14 0 15 13h9v5h-39z" fill="#d8402f" />
        <path d="M508 196q14 14 34 8" stroke="#5a3524" strokeWidth="9" strokeLinecap="round" fill="none" />

        {/* Hand-painted slogan */}
        <text x="352" y="305" textAnchor="middle" fontSize="27" letterSpacing="1.5" fill="#16130e" className={lettering}>{slogan}</text>

        {/* Lights and bumper */}
        <path d="M626 240h20v26h-20q-7-13 0-26z" fill="#fff8e7" />
        <path d="M36 240h12v24H36z" fill="#d8402f" />
        <path d="M600 298h56v14h-56zM28 298h54v14H28z" fill="#2b2740" />
        <path d="M462 218v94" stroke="#c98f00" strokeWidth="3" />
        <path d="M470 246h16" stroke="#16130e" strokeWidth="4" strokeLinecap="round" />
      </g>

      {[146, 552].map((x) => (
        <g key={x} transform={`translate(${x} 314)`}>
          <circle r="38" fill="#16130e" />
          <g className={styles.wheel}>
            <circle r="20" fill="#c9ccd6" />
            <path d="M0-18V18M-18 0H18" stroke="#5c6072" strokeWidth="6" />
            <circle r="6" fill="#16130e" />
          </g>
        </g>
      ))}
    </svg>
  )
}
