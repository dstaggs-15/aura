'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { supabase } from '@/lib/supabase'
import type { Friendship, Profile } from '@/lib/types'

type Point = { x: number; y: number }
type Stroke = { color: string; width: number; points: Point[] }
type Citizen = { user_id: string; drawing: Stroke[]; phrases: string[]; updated_at: string }
type Letter = {
  id: number
  sender_id: string
  recipient_id: string
  body: string
  reply_to_id: number | null
  opened_at: string | null
  created_at: string
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const fmtAura = (n: number) => `${n >= 0 ? '+' : ''}${Number(n || 0).toLocaleString()}`
const basePosition = (id: string): Point => {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return { x: 8 + Math.abs(h % 84), y: 24 + Math.abs((h >>> 8) % 58) }
}
const tier = (aura: number) => aura >= 2000
  ? { icon: '🎩', label: 'godfather Aura', scale: 1.15, glow: '#d4af37' }
  : aura >= 1000
    ? { icon: '👑', label: 'King Aura', scale: 1.1, glow: '#eab308' }
    : aura >= 500
      ? { icon: '🏰', label: 'Lord Aura', scale: 1.06, glow: '#8b5cf6' }
      : aura < 0
        ? { icon: '🤡', label: 'Clown', scale: .96, glow: '#ef4444' }
        : { icon: '', label: 'Citizen', scale: 1, glow: '#666' }

function AuraBody({ drawing = [], size = 64 }: { drawing?: Stroke[]; size?: number }) {
  return (
    <svg viewBox="0 0 100 140" width={size} height={size * 1.4} aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <circle cx="50" cy="20" r="16" fill="#080808" />
      <rect x="35" y="36" width="30" height="58" rx="14" fill="#080808" />
      <line x1="35" y1="48" x2="20" y2="86" stroke="#080808" strokeWidth="12" strokeLinecap="round" />
      <line x1="65" y1="48" x2="80" y2="86" stroke="#080808" strokeWidth="12" strokeLinecap="round" />
      <line x1="43" y1="88" x2="38" y2="130" stroke="#080808" strokeWidth="13" strokeLinecap="round" />
      <line x1="57" y1="88" x2="62" y2="130" stroke="#080808" strokeWidth="13" strokeLinecap="round" />
      {drawing.map((s, i) => (
        <polyline key={i} points={(s.points || []).map(p => `${p.x},${p.y}`).join(' ')}
          fill="none" stroke={s.color || '#fff'} strokeWidth={s.width || 4}
          strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
      ))}
    </svg>
  )
}

export default function AuraSquare({
  profile, profiles, friendships, initialRecipientId, onRecipientHandled,
  onUnreadChange, onOpenProfile, notify,
}: {
  profile: Profile
  profiles: Profile[]
  friendships: Friendship[]
  initialRecipientId?: string | null
  onRecipientHandled?: () => void
  onUnreadChange?: (count: number) => void
  onOpenProfile?: (p: Profile) => void
  notify: (message: string, type?: string) => void
}) {
  const [citizens, setCitizens] = useState<Citizen[]>([])
  const [letters, setLetters] = useState<Letter[]>([])
  const [positions, setPositions] = useState<Record<string, Point>>({})
  const [online, setOnline] = useState<Set<string>>(new Set())
  const [mode, setMode] = useState<'square' | 'customize' | 'letters'>('square')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [composeTo, setComposeTo] = useState<string | null>(null)
  const [replyTo, setReplyTo] = useState<number | null>(null)
  const [openLetter, setOpenLetter] = useState<Letter | null>(null)
  const [delivery, setDelivery] = useState<{ from: Point; to: Point; moving: boolean } | null>(null)
  const [drawing, setDrawing] = useState<Stroke[]>([])
  const [phrases, setPhrases] = useState<string[]>(['', '', '', '', ''])
  const [brushColor, setBrushColor] = useState('#ffffff')
  const [brushWidth, setBrushWidth] = useState(5)
  const [speechTick, setSpeechTick] = useState(0)
  const [busy, setBusy] = useState(false)

  const squareRef = useRef<HTMLDivElement>(null)
  const drawRef = useRef<SVGSVGElement>(null)
  const drawingRef = useRef(false)
  const letterRef = useRef<HTMLTextAreaElement>(null)
  const roomRef = useRef<any>(null)

  const friendIds = useMemo(() => {
    const ids = new Set<string>()
    friendships.filter(f => f.status === 'accepted').forEach(f => {
      if (f.requester_id === profile.id) ids.add(f.addressee_id)
      if (f.addressee_id === profile.id) ids.add(f.requester_id)
    })
    return ids
  }, [friendships, profile.id])

  const citizenMap = useMemo(() => new Map(citizens.map(c => [c.user_id, c])), [citizens])
  const unread = letters.filter(l => l.recipient_id === profile.id && !l.opened_at)
  const selected = profiles.find(p => p.id === selectedId) || null

  const load = async () => {
    const [cs, ls] = await Promise.all([
      supabase.from('aura_citizens').select('*').order('updated_at', { ascending: false }),
      supabase.from('aura_letters').select('id,sender_id,recipient_id,body,reply_to_id,opened_at,created_at')
        .or(`sender_id.eq.${profile.id},recipient_id.eq.${profile.id}`).order('created_at', { ascending: false }).limit(120),
    ])
    if (cs.error) console.warn('Aura Square citizens:', cs.error.message)
    if (ls.error) console.warn('Aura Square letters:', ls.error.message)
    if (cs.data) setCitizens(cs.data as Citizen[])
    if (ls.data) setLetters(ls.data as Letter[])
  }

  useEffect(() => {
    load()
    const ch = supabase.channel(`aura-square-data-${profile.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'aura_citizens' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'aura_letters' }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [profile.id])

  useEffect(() => { onUnreadChange?.(unread.length) }, [unread.length, onUnreadChange])

  useEffect(() => {
    setPositions(old => {
      const next = { ...old }
      profiles.forEach(p => { if (!next[p.id]) next[p.id] = basePosition(p.id) })
      return next
    })
  }, [profiles])

  useEffect(() => {
    const room = supabase.channel('aura-square-room-v227', { config: { presence: { key: profile.id } } })
    roomRef.current = room
    room
      .on('presence', { event: 'sync' }, () => {
        const state = room.presenceState() as Record<string, any[]>
        const ids = new Set<string>()
        Object.entries(state).forEach(([key, value]) => ids.add(String(value?.[0]?.user_id || key)))
        setOnline(ids)
      })
      .on('broadcast', { event: 'move' }, ({ payload }: any) => {
        const id = String(payload?.user_id || '')
        const x = Number(payload?.x), y = Number(payload?.y)
        if (id && Number.isFinite(x) && Number.isFinite(y)) {
          setPositions(old => ({ ...old, [id]: { x: clamp(x, 5, 95), y: clamp(y, 18, 84) } }))
        }
      })
      .subscribe(async (status: string) => {
        if (status === 'SUBSCRIBED') await room.track({ user_id: profile.id, at: new Date().toISOString() })
      })
    return () => { roomRef.current = null; supabase.removeChannel(room) }
  }, [profile.id])

  useEffect(() => {
    const wander = window.setInterval(() => {
      setPositions(old => {
        const next = { ...old }
        profiles.forEach(p => {
          const q = next[p.id] || basePosition(p.id)
          next[p.id] = { x: clamp(q.x + Math.random() * 7 - 3.5, 6, 94), y: clamp(q.y + Math.random() * 6 - 3, 20, 82) }
        })
        return next
      })
    }, 6200)
    const talk = window.setInterval(() => setSpeechTick(v => v + 1), 5100)
    return () => { window.clearInterval(wander); window.clearInterval(talk) }
  }, [profiles])

  useEffect(() => {
    if (!initialRecipientId || !friendIds.has(initialRecipientId)) return
    setComposeTo(initialRecipientId)
    setReplyTo(null)
    setMode('square')
    onRecipientHandled?.()
  }, [initialRecipientId, friendIds, onRecipientHandled])

  const moveMe = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!squareRef.current || e.target !== e.currentTarget) return
    const r = squareRef.current.getBoundingClientRect()
    const p = { x: clamp((e.clientX - r.left) / r.width * 100, 6, 94), y: clamp((e.clientY - r.top) / r.height * 100, 20, 82) }
    setPositions(old => ({ ...old, [profile.id]: p }))
    roomRef.current?.send({ type: 'broadcast', event: 'move', payload: { user_id: profile.id, ...p } })
  }

  const startCustomize = () => {
    const me = citizenMap.get(profile.id)
    setDrawing(Array.isArray(me?.drawing) ? me!.drawing : [])
    const p = [...(me?.phrases || [])].slice(0, 5)
    while (p.length < 5) p.push('')
    setPhrases(p)
    setSelectedId(null)
    setMode('customize')
  }

  const drawPoint = (e: ReactPointerEvent<SVGSVGElement>): Point | null => {
    const svg = drawRef.current
    if (!svg) return null
    const r = svg.getBoundingClientRect()
    return { x: clamp((e.clientX - r.left) / r.width * 100, 0, 100), y: clamp((e.clientY - r.top) / r.height * 140, 0, 140) }
  }
  const startStroke = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = drawPoint(e); if (!p) return
    drawingRef.current = true
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrawing(old => old.length >= 55 ? old : [...old, { color: brushColor, width: brushWidth, points: [p] }])
  }
  const extendStroke = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!drawingRef.current) return
    const p = drawPoint(e); if (!p) return
    setDrawing(old => {
      if (!old.length || old.reduce((n, s) => n + s.points.length, 0) >= 1800) return old
      const next = [...old], last = next[next.length - 1], prev = last.points[last.points.length - 1]
      if (prev && Math.hypot(prev.x - p.x, prev.y - p.y) < 1.2) return old
      next[next.length - 1] = { ...last, points: [...last.points, p] }
      return next
    })
  }

  const saveCitizen = async () => {
    setBusy(true)
    const clean = phrases.map(p => p.trim().slice(0, 100)).filter(Boolean).slice(0, 5)
    const { error } = await supabase.from('aura_citizens').upsert({
      user_id: profile.id, drawing, phrases: clean, updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' })
    setBusy(false)
    if (error) return notify(error.message, 'neg')
    notify('Your Aura citizen was saved', 'pos')
    setMode('square')
    await load()
  }

  const beginLetter = (id: string, replyId: number | null = null) => {
    if (!friendIds.has(id)) return notify('Letters can only be sent to friends', 'neg')
    setComposeTo(id); setReplyTo(replyId); setOpenLetter(null); setMode('square')
    requestAnimationFrame(() => letterRef.current?.focus())
  }

  const sendLetter = async () => {
    if (!composeTo || busy) return
    const body = letterRef.current?.value.trim() || ''
    if (!body) return notify('Write something in the letter first', 'neg')
    if (!friendIds.has(composeTo)) return notify('Letters can only be sent to friends', 'neg')
    setBusy(true)
    const { error } = await supabase.from('aura_letters').insert({
      sender_id: profile.id, recipient_id: composeTo, body: body.slice(0, 2000), reply_to_id: replyTo,
    })
    setBusy(false)
    if (error) return notify(error.message, 'neg')
    const from = positions[profile.id] || basePosition(profile.id)
    const to = positions[composeTo] || basePosition(composeTo)
    setDelivery({ from, to, moving: false })
    requestAnimationFrame(() => requestAnimationFrame(() => setDelivery(d => d ? { ...d, moving: true } : d)))
    window.setTimeout(() => setDelivery(null), 1750)
    if (letterRef.current) letterRef.current.value = ''
    const who = profiles.find(p => p.id === composeTo)?.username || 'your friend'
    setComposeTo(null); setReplyTo(null)
    notify(`Letter sent to ${who}`, 'pos')
    await load()
  }

  const viewLetter = async (l: Letter) => {
    setOpenLetter(l)
    if (l.recipient_id === profile.id && !l.opened_at) {
      const opened_at = new Date().toISOString()
      const { error } = await supabase.from('aura_letters').update({ opened_at }).eq('id', l.id)
      if (!error) setLetters(old => old.map(x => x.id === l.id ? { ...x, opened_at } : x))
    }
  }

  return (
    <div>
      <style>{`
        @keyframes auraHop227 { 0%,100%{transform:translateY(0) rotate(-1deg)} 50%{transform:translateY(-7px) rotate(1deg)} }
        @keyframes auraTalk227 { 0%,100%{transform:translate(-50%,0)} 50%{transform:translate(-50%,-3px)} }
        @media(max-width:620px){.aura-custom-grid-227{grid-template-columns:1fr!important}}
      `}</style>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        <div style={{ flex: 1, minWidth: 190 }}>
          <div style={{ fontSize: 20, fontWeight: 800 }}>Aura Square</div>
          <div style={{ fontSize: 11, color: '#777', marginTop: 2 }}>The town square for the citizens of Aura. Tap the plaza to move your Aura.</div>
        </div>
        <button onClick={startCustomize} style={{ padding: '8px 11px', borderRadius: 9, border: '1px solid #3b82f6', background: mode === 'customize' ? '#1e3a5f' : '#161616', color: '#8ab8ff', fontWeight: 700, cursor: 'pointer' }}>Customize</button>
        <button onClick={() => setMode(mode === 'letters' ? 'square' : 'letters')} style={{ position: 'relative', padding: '8px 11px', borderRadius: 9, border: '1px solid #444', background: mode === 'letters' ? '#242424' : '#161616', color: '#ddd', fontWeight: 700, cursor: 'pointer' }}>
          Letters
          {unread.length > 0 && <span style={{ position: 'absolute', top: -6, right: -6, minWidth: 18, height: 18, borderRadius: 99, background: '#ef4444', color: '#fff', border: '2px solid #0d0d0d', fontSize: 9, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{unread.length}</span>}
        </button>
      </div>

      {mode === 'square' && (
        <div ref={squareRef} onPointerDown={moveMe} style={{
          position: 'relative', height: 540, overflow: 'hidden', borderRadius: 20, border: '1px solid #3b3b3b',
          background: 'radial-gradient(circle at 50% 56%,#d8d0b8 0 20%,transparent 21%),linear-gradient(26deg,transparent 47%,#b8b09b 48% 52%,transparent 53%),linear-gradient(-28deg,transparent 47%,#b8b09b 48% 52%,transparent 53%),linear-gradient(#8fa978 0 68%,#72895f 68% 100%)',
          cursor: 'crosshair', userSelect: 'none',
        }}>
          <div style={{ position: 'absolute', left: 12, top: 12, padding: '5px 8px', borderRadius: 9, background: 'rgba(255,255,255,.72)', color: '#394333', fontSize: 9, fontWeight: 800 }}>{online.size} here now · {profiles.length} citizens</div>
          {profiles.map((p, i) => {
            const pos = positions[p.id] || basePosition(p.id)
            const citizen = citizenMap.get(p.id), t = tier(Number(p.aura))
            const sayings = citizen?.phrases || [], saying = sayings.length ? sayings[(speechTick + i) % sayings.length] : ''
            return (
              <button key={p.id} onPointerDown={e => e.stopPropagation()} onClick={() => setSelectedId(p.id)} style={{
                position: 'absolute', left: `${pos.x}%`, top: `${pos.y}%`, transform: 'translate(-50%,-50%)',
                transition: 'left 1.5s ease-in-out,top 1.5s ease-in-out', background: 'transparent', border: 0, padding: 0, cursor: 'pointer', zIndex: Math.round(pos.y),
              }}>
                {saying && <div style={{ position: 'absolute', left: '50%', bottom: '100%', width: 145, marginBottom: 4, transform: 'translateX(-50%)', padding: '6px 8px', borderRadius: '10px 10px 10px 3px', background: 'rgba(255,255,255,.94)', border: '1px solid rgba(0,0,0,.14)', color: '#222', fontSize: 9, overflowWrap: 'anywhere', animation: 'auraTalk227 2.4s ease-in-out infinite' }}>{saying}</div>}
                <div style={{ position: 'relative', transform: `scale(${t.scale})`, transformOrigin: 'bottom center', animation: `auraHop227 ${1.35 + (i % 6) * .1}s ease-in-out infinite` }}>
                  <div style={{ position: 'absolute', inset: '26% 10% 2%', borderRadius: '50%', boxShadow: `0 0 14px 3px ${t.glow}66` }} />
                  <AuraBody drawing={citizen?.drawing || []} size={58} />
                  {online.has(p.id) && <span style={{ position: 'absolute', top: 2, right: 2, width: 9, height: 9, borderRadius: '50%', background: '#22c55e', border: '2px solid #fff' }} />}
                  {t.icon && <span style={{ position: 'absolute', top: -13, left: '50%', transform: 'translateX(-50%)', fontSize: 17 }}>{t.icon}</span>}
                </div>
                <div style={{ marginTop: -5, padding: '2px 5px', borderRadius: 7, background: 'rgba(255,255,255,.84)', boxShadow: '0 1px 4px rgba(0,0,0,.14)' }}>
                  <div style={{ maxWidth: 94, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 9, fontWeight: 900, color: '#111' }}>{p.username}</div>
                  <div style={{ fontSize: 8, fontWeight: 800, color: Number(p.aura) >= 0 ? '#245fb0' : '#b52c2c' }}>{fmtAura(Number(p.aura))} aura</div>
                </div>
              </button>
            )
          })}
          {delivery && <div style={{
            position: 'absolute', left: `${delivery.moving ? delivery.to.x : delivery.from.x}%`, top: `${delivery.moving ? delivery.to.y : delivery.from.y}%`,
            transform: 'translate(-50%,-50%)', transition: 'left 1.5s cubic-bezier(.2,.8,.2,1),top 1.5s cubic-bezier(.2,.8,.2,1)', zIndex: 190, pointerEvents: 'none',
          }}><div style={{ position: 'relative', animation: 'auraHop227 .55s ease-in-out infinite' }}><AuraBody drawing={citizenMap.get(profile.id)?.drawing || []} size={43} /><span style={{ position: 'absolute', right: -10, top: 34, fontSize: 21 }}>✉️</span></div></div>}
          {selected && <div onPointerDown={e => e.stopPropagation()} style={{ position: 'absolute', left: 12, right: 12, bottom: 12, zIndex: 220, padding: 12, borderRadius: 15, background: 'rgba(17,17,17,.96)', border: '1px solid #444', color: '#eee', boxShadow: '0 12px 30px rgba(0,0,0,.35)' }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <div style={{ width: 44, height: 60, borderRadius: 9, background: '#d9d2bc', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><AuraBody drawing={citizenMap.get(selected.id)?.drawing || []} size={32} /></div>
              <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 800, fontSize: 14 }}>{selected.username} {tier(Number(selected.aura)).icon}</div><div style={{ fontSize: 10, color: '#999' }}>{fmtAura(Number(selected.aura))} aura · {tier(Number(selected.aura)).label}</div></div>
              <button onClick={() => setSelectedId(null)} style={{ border: 0, background: 'transparent', color: '#aaa', fontSize: 20, cursor: 'pointer' }}>×</button>
            </div>
            {selected.id !== profile.id && <div style={{ display: 'flex', gap: 7, marginTop: 9 }}>
              {friendIds.has(selected.id) && <button onClick={() => beginLetter(selected.id)} style={{ flex: 1, padding: '7px 9px', borderRadius: 8, border: 0, background: '#3b82f6', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Deliver letter</button>}
              <button onClick={() => onOpenProfile?.(selected)} style={{ flex: 1, padding: '7px 9px', borderRadius: 8, border: '1px solid #444', background: 'transparent', color: '#bbb', fontWeight: 700, cursor: 'pointer' }}>View profile</button>
            </div>}
            {selected.id !== profile.id && !friendIds.has(selected.id) && <div style={{ marginTop: 7, fontSize: 9, color: '#777' }}>Become friends to exchange letters.</div>}
          </div>}
        </div>
      )}

      {mode === 'customize' && <div style={{ background: '#161616', border: '1px solid #333', borderRadius: 18, padding: 16 }}>
        <div style={{ fontSize: 18, fontWeight: 800 }}>Customize your Aura</div>
        <div style={{ fontSize: 11, color: '#777', lineHeight: 1.45, margin: '3px 0 13px' }}>Draw clothes, hair, a face, a hat, or anything else directly over the black citizen.</div>
        <div className="aura-custom-grid-227" style={{ display: 'grid', gridTemplateColumns: 'minmax(190px,260px) 1fr', gap: 16 }}>
          <div>
            <div style={{ borderRadius: 14, background: '#e8e5dc', border: '1px solid #555', padding: 12, display: 'flex', justifyContent: 'center' }}>
              <svg ref={drawRef} viewBox="0 0 100 140" width="220" height="308" onPointerDown={startStroke} onPointerMove={extendStroke}
                onPointerUp={() => { drawingRef.current = false }} onPointerCancel={() => { drawingRef.current = false }}
                style={{ maxWidth: '100%', height: 'auto', touchAction: 'none', cursor: 'crosshair' }}>
                <circle cx="50" cy="20" r="16" fill="#080808" /><rect x="35" y="36" width="30" height="58" rx="14" fill="#080808" />
                <line x1="35" y1="48" x2="20" y2="86" stroke="#080808" strokeWidth="12" strokeLinecap="round" /><line x1="65" y1="48" x2="80" y2="86" stroke="#080808" strokeWidth="12" strokeLinecap="round" />
                <line x1="43" y1="88" x2="38" y2="130" stroke="#080808" strokeWidth="13" strokeLinecap="round" /><line x1="57" y1="88" x2="62" y2="130" stroke="#080808" strokeWidth="13" strokeLinecap="round" />
                {drawing.map((s, i) => <polyline key={i} points={s.points.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke={s.color} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" />)}
              </svg>
            </div>
            <div style={{ display: 'flex', gap: 7, alignItems: 'center', marginTop: 9, flexWrap: 'wrap' }}>
              <input aria-label="Brush color" type="color" value={brushColor} onChange={e => setBrushColor(e.target.value)} />
              <input aria-label="Brush size" type="range" min="2" max="12" value={brushWidth} onChange={e => setBrushWidth(Number(e.target.value))} style={{ flex: 1 }} />
              <button onClick={() => setDrawing(d => d.slice(0, -1))} style={{ padding: '5px 8px', borderRadius: 7, border: '1px solid #444', background: 'transparent', color: '#aaa', cursor: 'pointer' }}>Undo</button>
              <button onClick={() => setDrawing([])} style={{ padding: '5px 8px', borderRadius: 7, border: '1px solid #5b2a2a', background: 'transparent', color: '#dc8f8f', cursor: 'pointer' }}>Clear</button>
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 3 }}>Things your Aura says</div>
            <div style={{ fontSize: 10, color: '#777', marginBottom: 8 }}>Five phrases maximum, 100 characters each.</div>
            {phrases.map((p, i) => <div key={i} style={{ marginBottom: 7 }}>
              <input value={p} maxLength={100} placeholder={`Phrase ${i + 1}`} onChange={e => setPhrases(old => old.map((x, n) => n === i ? e.target.value : x))}
                style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #3b3b3b', background: '#202020', color: '#eee', fontSize: 16 }} />
              <div style={{ fontSize: 8, color: '#555', textAlign: 'right' }}>{p.length}/100</div>
            </div>)}
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button onClick={saveCitizen} disabled={busy} style={{ flex: 1, padding: '8px 11px', borderRadius: 9, border: 0, background: '#3b82f6', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>{busy ? 'Saving...' : 'Save Aura'}</button>
              <button onClick={() => setMode('square')} style={{ padding: '8px 11px', borderRadius: 9, border: '1px solid #444', background: 'transparent', color: '#aaa', cursor: 'pointer' }}>Cancel</button>
            </div>
          </div>
        </div>
      </div>}

      {mode === 'letters' && <div style={{ background: '#161616', border: '1px solid #333', borderRadius: 18, padding: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}><div style={{ flex: 1 }}><div style={{ fontSize: 18, fontWeight: 800 }}>Aura Post Office</div><div style={{ fontSize: 10, color: '#777' }}>Private letters between friends.</div></div><button onClick={() => setMode('square')} style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid #444', background: 'transparent', color: '#aaa', cursor: 'pointer' }}>Back</button></div>
        {letters.length === 0 && <div style={{ padding: 28, textAlign: 'center', color: '#666', fontSize: 11 }}>No letters yet. Open a friend in the square to send one.</div>}
        {letters.map(l => {
          const incoming = l.recipient_id === profile.id, otherId = incoming ? l.sender_id : l.recipient_id
          const other = profiles.find(p => p.id === otherId), isUnread = incoming && !l.opened_at
          return <button key={l.id} onClick={() => viewLetter(l)} style={{ width: '100%', display: 'flex', gap: 9, alignItems: 'center', padding: '10px 8px', border: 0, borderBottom: '1px solid #292929', background: isUnread ? '#211719' : 'transparent', color: '#eee', textAlign: 'left', cursor: 'pointer' }}>
            <span style={{ fontSize: 21 }}>{isUnread ? '✉️' : '💌'}</span><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 12, fontWeight: isUnread ? 800 : 600 }}>{incoming ? 'From' : 'To'} {other?.username || 'citizen'}</div><div style={{ fontSize: 9, color: '#777', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.body}</div></div>
          </button>
        })}
      </div>}

      {composeTo && <div style={{ marginTop: 10, padding: 13, borderRadius: 15, background: '#171717', border: '1px solid #3a3a3a' }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 7 }}><div style={{ flex: 1, fontSize: 13, fontWeight: 800 }}>Letter to {profiles.find(p => p.id === composeTo)?.username || 'friend'}</div><button onClick={() => { setComposeTo(null); setReplyTo(null) }} style={{ border: 0, background: 'transparent', color: '#777', fontSize: 19, cursor: 'pointer' }}>×</button></div>
        <textarea ref={letterRef} rows={5} maxLength={2000} placeholder="Write your letter..." style={{ width: '100%', padding: 11, resize: 'vertical', borderRadius: 9, border: '1px solid #b9aa89', background: '#f3ead2', color: '#342d23', fontFamily: 'Georgia,serif', fontSize: 16, lineHeight: 1.5, outline: 'none' }} />
        <button onClick={sendLetter} disabled={busy} style={{ marginTop: 7, width: '100%', padding: '8px 11px', borderRadius: 8, border: 0, background: '#3b82f6', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>{busy ? 'Sending...' : 'Send with my Aura'}</button>
      </div>}

      {openLetter && <div onClick={() => setOpenLetter(null)} style={{ position: 'fixed', inset: 0, zIndex: 500, background: 'rgba(0,0,0,.82)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 18 }}>
        <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 470, padding: '27px 25px', background: '#f3ead2', color: '#352d22', border: '1px solid #c9bb99', borderRadius: 5, boxShadow: '0 18px 60px rgba(0,0,0,.55)', fontFamily: 'Georgia,serif' }}>
          <div style={{ fontSize: 11, color: '#776a54', marginBottom: 20 }}>{new Date(openLetter.created_at).toLocaleString()}</div>
          <div style={{ fontSize: 18, marginBottom: 17 }}>Dear {profiles.find(p => p.id === openLetter.recipient_id)?.username || 'friend'},</div>
          <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 17, lineHeight: 1.65, minHeight: 100 }}>{openLetter.body}</div>
          <div style={{ marginTop: 22, fontSize: 16 }}>— {profiles.find(p => p.id === openLetter.sender_id)?.username || 'An Aura citizen'}</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 22, fontFamily: 'system-ui,sans-serif' }}>
            {openLetter.recipient_id === profile.id && friendIds.has(openLetter.sender_id) && <button onClick={() => beginLetter(openLetter.sender_id, openLetter.id)} style={{ flex: 1, padding: '8px 10px', borderRadius: 8, border: 0, background: '#4f6f9c', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Write back</button>}
            <button onClick={() => setOpenLetter(null)} style={{ flex: 1, padding: '8px 10px', borderRadius: 8, border: '1px solid #a89a7c', background: 'transparent', color: '#554b3b', fontWeight: 700, cursor: 'pointer' }}>Fold letter</button>
          </div>
        </div>
      </div>}
    </div>
  )
}
