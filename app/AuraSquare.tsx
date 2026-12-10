'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { supabaseseseseseseseseses
@/lib/eseseses{ supabastype { Friendship, Profile } from '@/lib/types'

type Point = { x: number; y: number }
type Stroke = { color: string; width: number; points: Point[] }
type CitizenRow = { user_id: string; drawing: Stroke[]; phrases: string[]; updated_at: string }
type AuraLetter = {
  id: number
  sender_id: string
  recipport_id: string
  body: string
  reply_to_id: number | null
  opened_at: string | null
  created_at: string
}
type Delivery = { from: Point; to: Point; moving: boolean }

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const fmtAura = (n: number) => (n >= 0 ? '+' : '') + Number(n || 0).toLocaleString()
const timeAgo = (ts: string) => {
  const mins = Math.round((Date.now() - new Date(ts).getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`
  return `${Math.round(mins / 1440)}d ago`
}
const basePosition = (id: string): Point => {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return { x: 9 + Math.abs(h % 82), y: 25 + Math.abs((h >>> 8) % 57) }
}
const tierFor = (aura: number) => {
  if (aura >= 2000) return { icon: '🎩', name: 'godfather Aura', scale: 1.16, ring: '#d4af37' }
  if (aura >= 1000) return { icon: '👑', name: 'King Aura', scale: 1.11, ring: '#eab308' }
  if (aura >= 500) return { icon: '🏰', name: 'Lord Aura', scale: 1.06, ring: '#8b5cf6' }
  if (aura < 0) return { icon: '🤡', name: 'Clown', scale: .96, ring: '#ef4444' }
  return { icon: '', name: 'Citizen', scale: 1, ring: '#555' }
}

function CitizenFigure({ drawing = [], size = 76 }: { drawing?: Stroke[]; size?: number }) {
  return (
    <svg viewBox="0 0 100 140" width={size} height={Math.round(size * 1.4)} aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <circle cx="50" cy="20" r="16" fill="#080808" />
      <rect x="35" y="36" width="30" height="58" rx="14" fill="#080808" />
      <line x1="35" y1="48" x2="20" y2="86" stroke="#080808" strokeWidth="12" strokeLinecap="round" />
      <line x1="65" y1="48" x2="80" y2="86" stroke="#080808" strokeWidth="12" strokeLinecap="round" />
      <line x1="43" y1="88" x2="38" y2="130" stroke="#080808" strokeWidth="13" strokeLinecap="round" />
      <line x1="57" y1="88" x2="62" y2="130" stroke="#080808" strokeWidth="13" strokeLinecap="round" />
      {drawing.map((stroke, index) => (
        <polyline
          key={index}
          points={(stroke.points || []).map(p => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke={stroke.color || '#fff'}
          strokeWidth={stroke.width || 4}
          strokeLinecap="round"
          strokeLinejoin="round"
          pointerEvents="none"
        />
      ))}
    </svg>
  )
}

export default function AuraSquare({
  profile,
  profiles,
  friendships,
  initialRecipientId,
  onRecipientHandled,
  onUnreadChange,
  onOpenProfile,
  notify,
}: {
  profile: Profile
  profiles: Profile[]
  friendships: Friendship[]
  initialRecipientId?: string | null
  onRecipientHandled?: () => void
  onUnreadChange?: (count: number) => void
  onOpenProfile?: (profile: Profile) => void
  notify: (message: string, type?: string) => void
}) {
  const [citizens, setCitizens] = useState<CitizenRow[]>([])
  const [letters, setLetters] = useState<AuraLetter[]>([])
  const [positions, setPositions] = useState<Record<string, Point>>({})
  const [onlineIds, setOnlineIds] = useState<Set<string>>(new Set())
  const [customizing, setCustomizing] = useState(false)
  const [showLetters, setShowLetters] = useState(false)
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const [composeTo, setComposeTo] = useState<string | null>(null)
  const [replyToId, setReplyToId] = useState<number | null>(null)
  const [openLetter, setOpenLetter] = useState<AuraLetter | null>(null)
  const [delivery, setDelivery] = useState<Delivery | null>(null)
  const [drawing, setDrawing] = useState<Stroke[]>([])
  const [phrases, setPhrases] = useState<string[]>(['', '', '', '', ''])
  const [brushColor, setBrushColor] = useState('#ffffff')
  const [brushWidth, setBrushWidth] = useState(5)
  const [speechTick, setSpeechTick] = useState(0)
  const [savingCitizen, setSavingCitizen] = useState(false)
  const [sendingLetter, setSendingLetter] = useState(false)

  const squareRef = useRef<HTMLDivElement>(null)
  const drawRef = useRef<SVGSVGElement>(null)
  const drawingActiveRef = useRef(false)
  const composeRef = useRef<HTMLTextAreaElement>(null)
  const roomRef = useRef<any>(null)

  const acceptedFriendIds = useMemo(() => {
    const ids = new Set<string>()
    friendships.filter(f => f.status === 'accepted').forEach(f => {
      if (f.requester_id === profile.id) ids.add(f.addressee_id)
      if (f.addressee_id === profile.id) ids.add(f.requester_id)
    })
    return ids
  }, [friendships, profile.id])

  const citizenById = useMemo(() => {
    const map = new Map<string, CitizenRow>()
    citizens.forEach(c => map.set(c.user_id, c))
    return map
  }, [citizens])

  const unreadLetters = letters.filter(l => l.recipient_id === profile.id && !l.opened_at)
  const selectedProfile = profiles.find(p => p.id === selectedUserId) || null

  const loadSquare = async () => {
    const [{ data: citizenRows, error: citizenError }, { data: letterRows, error: letterError }] = await Promise.all([
      supabase.from('aura_citizens').select('*').order('updated_at', { ascending: false }),
      supabase.from('aura_letters')
        .select('id,sender_id,recipient_id,body,reply_to_id,opened_at,created_at')
        .or(`sender_id.eq.${profile.id},recipient_id.eq.${profile.id}`)
        .order('created_at', { ascending: false })
        .limit(120),
    ])
    if (citizenError) console.warn('Aura Square citizens:', citizenError.message)
    if (letterError) console.warn('Aura Square letters:', letterError.message)
    if (citizenRows) setCitizens(citizenRows as CitizenRow[])
    if (letterRows) setLetters(letterRows as AuraLetter[])
  }

  useEffect(() => {
    loadSquare()
    const channel = supabase.channel(`aura-square-data-${profile.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'aura_citizens' }, loadSquare)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'aura_letters' }, loadSquare)
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [profile.id])

  useEffect(() => {
    onUnreadChange?.(unreadLetters.length)
  }, [unreadLetters.length, onUnreadChange])

  useEffect(() => {
    setPositions(current => {
      const next = { ...current }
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
        Object.entries(state).forEach(([key, values]) => {
          const id = values?.[0]?.user_id || key
          if (id) ids.add(String(id))
        })
        setOnlineIds(ids)
      })
      .on('broadcast', { event: 'move' }, ({ payload }: any) => {
        const userId = String(payload?.user_id || '')
        const x = Number(payload?.x)
        const y = Number(payload?.y)
        if (!userId || !Number.isFinite(x) || !Number.isFinite(y)) return
        setPositions(current => ({ ...current, [userId]: { x: clamp(x, 5, 95), y: clamp(y, 17, 84) } }))
      })
      .subscribe(async (status: string) => {
        if (status === 'SUBSCRIBED') await room.track({ user_id: profile.id, online_at: new Date().toISOString() })
      })
    return () => {
      roomRef.current = null
      supabase.removeChannel(room)
    }
  }, [profile.id])

  useEffect(() => {
    const timer = window.setInterval(() => {
      setPositions(current => {
        const next = { ...current }
        profiles.forEach(p => {
          const prior = next[p.id] || basePosition(p.id)
          next[p.id] = {
            x: clamp(prior.x + (Math.random() * 8 - 4), 6, 94),
            y: clamp(prior.y + (Math.random() * 6 - 3), 19, 82),
          }
        })
        return next
      })
    }, 6200)
    return () => window.clearInterval(timer)
  }, [profiles])

  useEffect(() => {
    const timer = window.setInterval(() => setSpeechTick(t => t + 1), 5200)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!initialRecipientId || !acceptedFriendIds.has(initialRecipientId)) return
    setSelectedUserId(initialRecipientId)
    setComposeTo(initialRecipientId)
    setReplyToId(null)
    setShowLetters(false)
    onRecipientHandled?.()
  }, [initialRecipientId, friendships.length])

  const moveMe = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!squareRef.current || customizing || showLetters) return
    const rect = squareRef.current.getBoundingClientRect()
    const x = clamp(((e.clientX - rect.left) / rect.width) * 100, 6, 94)
    const y = clamp(((e.clientY - rect.top) / rect.height) * 100, 19, 82)
    setPositions(current => ({ ...current, [profile.id]: { x, y } }))
    roomRef.current?.send({ type: 'broadcast', event: 'move', payload: { user_id: profile.id, x, y } })
  }

  const beginCustomize = () => {
    const row = citizenById.get(profile.id)
    setDrawing(Array.isArray(row?.drawing) ? row!.drawing : [])
    const nextPhrases = [...(row?.phrases || [])].slice(0, 5)
    while (nextPhrases.length < 5) nextPhrases.push('')
    setPhrases(nextPhrases)
    setCustomizing(true)
    setShowLetters(false)
    setSelectedUserId(null)
  }

  const pointFromEvent = (e: React.PointerEvent<SVGSVGElement>): Point | null => {
    const svg = drawRef.current
    if (!svg) return null
    const rect = svg.getBoundingClientRect()
    return {
      x: clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100),
      y: clamp(((e.clientY - rect.top) / rect.height) * 140, 0, 140),
    }
  }

  const startStroke = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const point = pointFromEvent(e)
    if (!point) return
    drawingActiveRef.current = true
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrawing(current => current.length >= 55 ? current : [...current, { color: brushColor, width: brushWidth, points: [point] }])
  }

  const extendStroke = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawingActiveRef.current) return
    const point = pointFromEvent(e)
    if (!point) return
    setDrawing(current => {
      const totalPoints = current.reduce((sum, stroke) => sum + stroke.points.length, 0)
      if (!current.length || totalPoints >= 1800) return current
      const next = [...current]
      const last = next[next.length - 1]
      const previous = last.points[last.points.length - 1]
      if (previous && Math.hypot(previous.x - point.x, previous.y - point.y) < 1.3) return current
      next[next.length - 1] = { ...last, points: [...last.points, point] }
      return next
    })
  }

  const saveCitizen = async () => {
    if (savingCitizen) return
    const cleanedPhrases = phrases.map(p => p.trim().slice(0, 100)).filter(Boolean).slice(0, 5)
    setSavingCitizen(true)
    const { error } = await supabase.from('aura_citizens').upsert({
      user_id: profile.id,
      drawing,
      phrases: cleanedPhrases,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' })
    setSavingCitizen(false)
    if (error) return notify(error.message, 'neg')
    notify('Your Aura citizen was saved', 'pos')
    setCustomizing(false)
    await loadSquare()
  }

  const beginLetter = (targetId: string, replyId: number | null = null) => {
    if (!acceptedFriendIds.has(targetId)) return notify('Letters can only be sent to friends', 'neg')
    setComposeTo(targetId)
    setReplyToId(replyId)
    setOpenLetter(null)
    setShowLetters(false)
    requestAnimationFrame(() => composeRef.current?.focus())
  }

  const sendLetter = async () => {
    if (!composeTo || sendingLetter) return
    const body = composeRef.current?.value?.trim() || ''
    if (!body) return notify('Write something in the letter first', 'neg')
    if (!acceptedFriendIds.has(composeTo)) return notify('You can only send letters to friends', 'neg')

    setSendingLetter(true)
    const { error } = await supabase.from('aura_letters').insert({
      sender_id: profile.id,
      recipient_id: composeTo,
      body: body.slice(0, 2000),
      reply_to_id: replyToId,
    })
    setSendingLetter(false)
    if (error) return notify(error.message, 'neg')

    const from = positions[profile.id] || basePosition(profile.id)
    const to = positions[composeTo] || basePosition(composeTo)
    setDelivery({ from, to, moving: false })
    requestAnimationFrame(() => requestAnimationFrame(() => setDelivery(d => d ? { ...d, moving: true } : d)))
    window.setTimeout(() => setDelivery(null), 1850)

    if (composeRef.current) composeRef.current.value = ''
    const recipient = profiles.find(p => p.id === composeTo)
    setComposeTo(null)
    setReplyToId(null)
    notify(`Letter sent to ${recipient?.username || 'your friend'}`, 'pos')
    await loadSquare()
  }

  const viewLetter = async (letter: AuraLetter) => {
    setOpenLetter(letter)
    setComposeTo(null)
    if (letter.recipient_id === profile.id && !letter.opened_at) {
      const openedAt = new Date().toISOString()
      const { error } = await supabase.from('aura_letters').update({ opened_at: openedAt }).eq('id', letter.id)
      if (!error) {
        setLetters(current => current.map(l => l.id === letter.id ? { ...l, opened_at: openedAt } : l))
        setOpenLetter({ ...letter, opened_at: openedAt })
      }
    }
  }

  const myRow = citizenById.get(profile.id)
  const selectedRow = selectedProfile ? citizenById.get(selectedProfile.id) : null

  return (
    <div style={{ maxWidth: 820, margin: '0 auto' }}>
      <style>{`
        @keyframes auraHop227 {
          0%,100% { transform: translateY(0) rotate(-1deg); }
          45% { transform: translateY(-7px) rotate(1deg); }
          65% { transform: translateY(-2px) rotate(0deg); }
        }
        @keyframes auraBubble227 {
          0%,100% { opacity:.75; transform:translate(-50%, 2px) scale(.97); }
          50% { opacity:1; transform:translate(-50%, -2px) scale(1); }
        }
        @media (max-width: 620px) {
          .aura-custom-grid-227 { grid-template-columns: 1fr !important; }
        }
      `}</style>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 190 }}>
          <div style={{ fontWeight: 800, fontSize: 20 }}>Aura Square</div>
          <div style={{ color: '#777', fontSize: 12, marginTop: 2 }}>The town square for the citizens of Aura. Tap the plaza to walk around.</div>
        </div>
        <button onClick={beginCustomize} style={{ padding: '8px 12px', borderRadius: 10, border: '1px solid #3b82f6', background: customizing ? '#1e3a5f' : '#161616', color: '#8ab8ff', fontWeight: 700, cursor: 'pointer' }}>
          Customize Aura
        </button>
        <button onClick={() => { setShowLetters(v => !v); setCustomizing(false); setSelectedUserId(null) }} style={{ position: 'relative', padding: '8px 12px', borderRadius: 10, border: '1px solid #444', background: showLetters ? '#272727' : '#161616', color: '#ddd', fontWeight: 700, cursor: 'pointer' }}>
          Letters
          {unreadLetters.length > 0 && <span style={{ position: 'absolute', top: -6, right: -6, minWidth: 18, height: 18, padding: '0 4px', borderRadius: 99, background: '#ef4444', color: '#fff', fontSize: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '2px solid #0d0d0d' }}>{unreadLetters.length}</span>}
        </button>
      </div>

      {!customizing && !showLetters && (
        <div
          ref={squareRef}
          onPointerDown={moveMe}
          style={{
            position: 'relative',
            height: 540,
            overflow: 'hidden',
            borderRadius: 20,
            border: '1px solid #3b3b3b',
            background: 'radial-gradient(circle at 50% 56%, #d8d0b8 0 20%, transparent 21%), linear-gradient(26deg, transparent 47%, #b8b09b 48% 52%, transparent 53%), linear-gradient(-28deg, transparent 47%, #b8b09b 48% 52%, transparent 53%), linear-gradient(#8fa978 0 68%, #72895f 68% 100%)',
            cursor: 'crosshair',
            userSelect: 'none',
            touchAction: 'manipulation',
          }}
        >
          <div style={{ position: 'absolute', left: '50%', top: '56%', transform: 'translate(-50%,-50%)', width: 116, height: 116, borderRadius: '50%', border: '6px double rgba(80,69,50,.28)', pointerEvents: 'none' }} />
          <div style={{ position: 'absolute', left: 16, top: 14, padding: '6px 9px', borderRadius: 10, background: 'rgba(255,255,255,.7)', color: '#3e4938', fontSize: 10, fontWeight: 800, pointerEvents: 'none' }}>
            {onlineIds.size} here now · {profiles.length} citizens
          </div>

          {profiles.map((p, index) => {
            const pos = positions[p.id] || basePosition(p.id)
            const citizen = citizenById.get(p.id)
            const tier = tierFor(Number(p.aura))
            const phraseList = citizen?.phrases || []
            const phrase = phraseList.length ? phraseList[(speechTick + index) % phraseList.length] : ''
            const online = onlineIds.has(p.id)
            return (
              <button
                key={p.id}
                onPointerDown={e => e.stopPropagation()}
                onClick={e => { e.stopPropagation(); setSelectedUserId(p.id) }}
                title={`${p.username} · ${fmtAura(Number(p.aura))} aura`}
                style={{
                  position: 'absolute',
                  left: `${pos.x}%`,
                  top: `${pos.y}%`,
                  transform: 'translate(-50%,-50%)',
                  transition: 'left 1.6s ease-in-out, top 1.6s ease-in-out',
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                  zIndex: Math.round(pos.y),
                  color: '#111',
                }}
              >
                {phrase && (
                  <div style={{
                    position: 'absolute', left: '50%', bottom: '100%', transform: 'translateX(-50%)',
                    width: 150, marginBottom: 4, padding: '6px 8px',
                    borderRadius: '11px 11px 11px 3px', background: 'rgba(255,255,255,.94)',
                    border: '1px solid rgba(0,0,0,.15)', color: '#222', fontSize: 9, lineHeight: 1.25,
                    boxShadow: '0 4px 10px rgba(0,0,0,.12)', animation: 'auraBubble227 2.4s ease-in-out infinite',
                    overflowWrap: 'anywhere', pointerEvents: 'none',
                  }}>{phrase}</div>
                )}
                <div style={{ position: 'relative', transform: `scale(${tier.scale})`, transformOrigin: 'bottom center', animation: `auraHop227 ${1.45 + (index % 5) * .11}s ease-in-out infinite` }}>
                  <div style={{ position: 'absolute', inset: '24% 9% 2%', borderRadius: '50%', boxShadow: `0 0 14px 3px ${tier.ring}66`, pointerEvents: 'none' }} />
                  <CitizenFigure drawing={citizen?.drawing || []} size={58} />
                  {online && <span style={{ position: 'absolute', right: 2, top: 3, width: 9, height: 9, borderRadius: '50%', background: '#22c55e', border: '2px solid #fff' }} />}
                  {tier.icon && <span style={{ position: 'absolute', left: '50%', top: -13, transform: 'translateX(-50%)', fontSize: 17 }}>{tier.icon}</span>}
                </div>
                <div style={{ marginTop: -5, padding: '2px 5px', borderRadius: 7, background: 'rgba(255,255,255,.82)', boxShadow: '0 1px 4px rgba(0,0,0,.12)' }}>
                  <div style={{ maxWidth: 92, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 9, fontWeight: 900, color: '#151515' }}>{p.username}</div>
                  <div style={{ fontSize: 8, fontWeight: 800, color: Number(p.aura) >= 0 ? '#245fb0' : '#c53030' }}>{fmtAura(Number(p.aura))} aura</div>
                </div>
              </button>
            )
          })}

          {delivery && (
            <div style={{
              position: 'absolute',
              left: `${delivery.moving ? delivery.to.x : delivery.from.x}%`,
              top: `${delivery.moving ? delivery.to.y : delivery.from.y}%`,
              transform: 'translate(-50%,-50%)',
              transition: 'left 1.55s cubic-bezier(.2,.8,.2,1), top 1.55s cubic-bezier(.2,.8,.2,1)',
              zIndex: 190, pointerEvents: 'none', filter: 'drop-shadow(0 5px 5px rgba(0,0,0,.25))',
            }}>
              <div style={{ animation: 'auraHop227 .55s ease-in-out infinite' }}>
                <CitizenFigure drawing={myRow?.drawing || []} size={44} />
                <span style={{ position: 'absolute', right: -10, top: 35, fontSize: 22 }}>✉️</span>
              </div>
            </div>
          )}

          {selectedProfile && (
            <div onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} style={{ position: 'absolute', left: 12, right: 12, bottom: 12, zIndex: 220, background: 'rgba(18,18,18,.95)', color: '#eee', border: '1px solid #444', borderRadius: 16, padding: 13, boxShadow: '0 12px 30px rgba(0,0,0,.35)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ width: 48, height: 64, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 10, background: '#d9d2bc' }}>
                  <CitizenFigure drawing={selectedRow?.drawing || []} size={35} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 800 }}>{selectedProfile.username} {tierFor(Number(selectedProfile.aura)).icon}</div>
                  <div style={{ fontSize: 11, color: '#aaa', marginTop: 2 }}>{fmtAura(Number(selectedProfile.aura))} aura · {tierFor(Number(selectedProfile.aura)).name}</div>
                  {selectedProfile.id === profile.id && <div style={{ fontSize: 10, color: '#729ee9', marginTop: 3 }}>This is your Aura.</div>}
                  {selectedProfile.id !== profile.id && !acceptedFriendIds.has(selectedProfile.id) && <div style={{ fontSize: 10, color: '#888', marginTop: 3 }}>Become friends to exchange letters.</div>}
                </div>
                <button onClick={() => setSelectedUserId(null)} style={{ width: 28, height: 28, borderRadius: '50%', border: '1px solid #444', background: 'transparent', color: '#aaa', cursor: 'pointer' }}>×</button>
              </div>
              {selectedProfile.id !== profile.id && (
                <div style={{ display: 'flex', gap: 7, marginTop: 10 }}>
                  {acceptedFriendIds.has(selectedProfile.id) && <button onClick={() => beginLetter(selectedProfile.id)} style={{ flex: 1, padding: '8px 10px', borderRadius: 9, border: 'none', background: '#3b82f6', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Deliver a letter</button>}
                  <button onClick={() => onOpenProfile?.(selectedProfile)} style={{ flex: 1, padding: '8px 10px', borderRadius: 9, border: '1px solid #444', background: 'transparent', color: '#bbb', fontWeight: 700, cursor: 'pointer' }}>View profile</button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {customizing && (
        <div style={{ background: '#161616', border: '1px solid #333', borderRadius: 18, padding: 16 }}>
          <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 3 }}>Customize your Aura</div>
          <div style={{ fontSize: 11, color: '#777', lineHeight: 1.45, marginBottom: 14 }}>Draw directly over the black citizen. Add clothes, hair, a face, a hat, or anything else. Your drawing sits on top of the standard Aura body.</div>

          <div className="aura-custom-grid-227" style={{ display: 'grid', gridTemplateColumns: 'minmax(190px, 260px) 1fr', gap: 16, alignItems: 'start' }}>
            <div>
              <div style={{ borderRadius: 16, background: '#e8e5dc', border: '1px solid #555', padding: 14, display: 'flex', justifyContent: 'center' }}>
                <svg
                  ref={drawRef}
                  viewBox="0 0 100 140"
                  width="220"
                  height="308"
                  onPointerDown={startStroke}
                  onPointerMove={extendStroke}
                  onPointerUp={() => { drawingActiveRef.current = false }}
                  onPointerCancel={() => { drawingActiveRef.current = false }}
                  onPointerLeave={() => { drawingActiveRef.current = false }}
                  style={{ maxWidth: '100%', height: 'auto', touchAction: 'none', cursor: 'crosshair' }}
                >
                  <circle cx="50" cy="20" r="16" fill="#080808" />
                  <rect x="35" y="36" width="30" height="58" rx="14" fill="#080808" />
                  <line x1="35" y1="48" x2="20" y2="86" stroke="#080808" strokeWidth="12" strokeLinecap="round" />
                  <line x1="65" y1="48" x2="80" y2="86" stroke="#080808" strokeWidth="12" strokeLinecap="round" />
                  <line x1="43" y1="88" x2="38" y2="130" stroke="#080808" strokeWidth="13" strokeLinecap="round" />
                  <line x1="57" y1="88" x2="62" y2="130" stroke="#080808" strokeWidth="13" strokeLinecap="round" />
                  {drawing.map((stroke, index) => (
                    <polyline key={index} points={(stroke.points || []).map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke={stroke.color} strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
                  ))}
                </svg>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
                <label style={{ fontSize: 10, color: '#888' }}>Color <input type="color" value={brushColor} onChange={e => setBrushColor(e.target.value)} style={{ verticalAlign: 'middle', width: 34, height: 28, marginLeft: 5 }} /></label>
                <label style={{ fontSize: 10, color: '#888', flex: 1, minWidth: 110 }}>Brush <input type="range" min="2" max="12" value={brushWidth} onChange={e => setBrushWidth(Number(e.target.value))} style={{ width: '100%' }} /></label>
                <button onClick={() => setDrawing(d => d.slice(0, -1))} disabled={!drawing.length} style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid #444', background: 'transparent', color: '#aaa', cursor: 'pointer' }}>Undo</button>
                <button onClick={() => setDrawing([])} disabled={!drawing.length} style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid #5b2a2a', background: 'transparent', color: '#df8d8d', cursor: 'pointer' }}>Clear</button>
              </div>
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 4 }}>Things your Aura says</div>
              <div style={{ fontSize: 10, color: '#777', marginBottom: 10 }}>Up to 5 phrases, 100 characters each. Your citizen cycles through them in the square.</div>
              {phrases.map((phrase, index) => (
                <div key={index} style={{ marginBottom: 8 }}>
                  <input
                    value={phrase}
                    maxLength={100}
                    onChange={e => setPhrases(current => current.map((p, i) => i === index ? e.target.value : p))}
                    placeholder={`Phrase ${index + 1}`}
                    style={{ width: '100%', padding: '9px 11px', borderRadius: 9, border: '1px solid #3b3b3b', background: '#202020', color: '#eee', fontSize: 16 }}
                  />
                  <div style={{ textAlign: 'right', color: '#555', fontSize: 9, marginTop: 2 }}>{phrase.length}/100</div>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <button onClick={saveCitizen} disabled={savingCitizen} style={{ flex: 1, padding: '9px 12px', borderRadius: 10, border: 'none', background: '#3b82f6', color: '#fff', fontWeight: 800, cursor: savingCitizen ? 'default' : 'pointer' }}>{savingCitizen ? 'Saving...' : 'Save Aura'}</button>
                <button onClick={() => setCustomizing(false)} style={{ padding: '9px 12px', borderRadius: 10, border: '1px solid #444', background: 'transparent', color: '#aaa', cursor: 'pointer' }}>Cancel</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showLetters && (
        <div style={{ background: '#161616', border: '1px solid #333', borderRadius: 18, padding: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 800, fontSize: 18 }}>Aura Post Office</div>
              <div style={{ fontSize: 11, color: '#777', marginTop: 2 }}>Letters are private and can only travel between friends.</div>
            </div>
            <button onClick={() => setShowLetters(false)} style={{ border: '1px solid #444', background: 'transparent', color: '#aaa', borderRadius: 9, padding: '6px 9px', cursor: 'pointer' }}>Back to square</button>
          </div>

          {unreadLetters.length > 0 && <div style={{ padding: '9px 11px', borderRadius: 10, background: '#321818', border: '1px solid #6b2b2b', color: '#ffb3b3', fontSize: 11, marginBottom: 10 }}>{unreadLetters.length} unopened letter{unreadLetters.length === 1 ? '' : 's'} waiting for you.</div>}

          {letters.length === 0 ? (
            <div style={{ padding: '28px 12px', textAlign: 'center', color: '#666', fontSize: 12 }}>No letters yet. Open a friend in the square to send the first one.</div>
          ) : letters.map(letter => {
            const incoming = letter.recipient_id === profile.id
            const otherId = incoming ? letter.sender_id : letter.recipient_id
            const other = profiles.find(p => p.id === otherId)
            const unread = incoming && !letter.opened_at
            return (
              <button key={letter.id} onClick={() => viewLetter(letter)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '11px 10px', border: 'none', borderBottom: '1px solid #292929', background: unread ? '#211719' : 'transparent', color: '#eee', cursor: 'pointer', textAlign: 'left' }}>
                <span style={{ fontSize: 22 }}>{unread ? '✉️' : '💌'}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: unread ? 800 : 600 }}>{incoming ? 'From' : 'To'} {other?.username || 'Aura citizen'}</div>
                  <div style={{ fontSize: 10, color: '#777', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{letter.body}</div>
                </div>
                <span style={{ fontSize: 9, color: '#555' }}>{timeAgo(letter.created_at)}</span>
              </button>
            )
          })}
        </div>
      )}

      {composeTo && (
        <div style={{ marginTop: 10, background: '#171717', border: '1px solid #3a3a3a', borderRadius: 16, padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
            <div style={{ flex: 1, fontSize: 13, fontWeight: 800 }}>Letter to {profiles.find(p => p.id === composeTo)?.username || 'friend'}</div>
            <button onClick={() => { setComposeTo(null); setReplyToId(null) }} style={{ border: 'none', background: 'transparent', color: '#777', fontSize: 18, cursor: 'pointer' }}>×</button>
          </div>
          <textarea ref={composeRef} maxLength={2000} rows={5} placeholder="Write your letter..." style={{ width: '100%', resize: 'vertical', padding: 12, borderRadius: 10, border: '1px solid #444', background: '#f3ead2', color: '#3c3224', fontFamily: 'Georgia, serif', fontSize: 16, lineHeight: 1.5, outline: 'none' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 8 }}>
            <span style={{ fontSize: 9, color: '#666' }}>Your Aura will carry this across the square.</span>
            <button onClick={sendLetter} disabled={sendingLetter} style={{ padding: '8px 14px', borderRadius: 9, border: 'none', background: '#3b82f6', color: '#fff', fontWeight: 800, cursor: sendingLetter ? 'default' : 'pointer' }}>{sendingLetter ? 'Sending...' : 'Send letter'}</button>
          </div>
        </div>
      )}

      {openLetter && (
        <div onClick={() => setOpenLetter(null)} style={{ position: 'fixed', inset: 0, zIndex: 500, background: 'rgba(0,0,0,.82)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 18 }}>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 470, background: '#f3ead2', color: '#352d22', borderRadius: 5, padding: '28px 26px', boxShadow: '0 18px 60px rgba(0,0,0,.55)', border: '1px solid #c9bb99', fontFamily: 'Georgia, serif', position: 'relative' }}>
            <div style={{ position: 'absolute', inset: 8, border: '1px solid rgba(90,70,40,.18)', pointerEvents: 'none' }} />
            <div style={{ fontSize: 12, color: '#776a54', marginBottom: 22 }}>{new Date(openLetter.created_at).toLocaleString()}</div>
            <div style={{ fontSize: 18, marginBottom: 18 }}>Dear {profiles.find(p => p.id === openLetter.recipient_id)?.username || 'friend'},</div>
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 17, lineHeight: 1.65, minHeight: 100 }}>{openLetter.body}</div>
            <div style={{ marginTop: 24, fontSize: 16 }}>— {profiles.find(p => p.id === openLetter.sender_id)?.username || 'An Aura citizen'}</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 24, fontFamily: 'system-ui, sans-serif' }}>
              {openLetter.recipient_id === profile.id && acceptedFriendIds.has(openLetter.sender_id) && (
                <button onClick={() => beginLetter(openLetter.sender_id, openLetter.id)} style={{ flex: 1, padding: '8px 12px', borderRadius: 8, border: 'none', background: '#4f6f9c', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Write back</button>
              )}
              <button onClick={() => setOpenLetter(null)} style={{ flex: 1, padding: '8px 12px', borderRadius: 8, border: '1px solid #a89a7c', background: 'transparent', color: '#554b3b', fontWeight: 700, cursor: 'pointer' }}>Fold letter</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
