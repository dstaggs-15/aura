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
      supabase.from('aura_letters').select('id,sender_i