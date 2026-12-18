'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { supabase } from '@/lib/supabase'
import type { Friendship, Profile } from '@/lib/types'
import AuraTownFeatures, { type TownPanel } from './AuraTownFeatures'
import AuraTrophyCase from './AuraTrophyCase'
import AuraWordQuest from './AuraWordQuest'
import { PETS, PetPanel, PetVisitPanel, SquarePanel, type Pet, type Hunt } from './AuraSquareExtras'

type Point = { x: number; y: number }
type Stroke = { color: string; width: number; points: Point[] }

// Keep drawings under the existing 250 KB database limit. Coordinates only
// need tenths of a viewBox unit, not full floating-point precision.
const MAX_DRAW_STROKES = 320
const MAX_DRAW_POINTS = 8000
const quantizePoint = (p: Point): Point => ({
  x: Math.round(p.x * 10) / 10,
  y: Math.round(p.y * 10) / 10,
})
const quantizeStroke = (s: Stroke): Stroke => ({ ...s, points: s.points.map(quantizePoint) })

// Preserve endpoints and corners while removing nearly collinear samples.
const simplifyPoints = (points: Point[], tolerance = .16): Point[] => {
  if (points.length < 3) return points
  const keep = new Uint8Array(points.length)
  keep[0] = keep[points.length - 1] = 1
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length) {
    const [first, last] = stack.pop()!
    if (last <= first + 1) continue
    const a = points[first], b = points[last]
    const dx = b.x - a.x, dy = b.y - a.y
    const len = dx * dx + dy * dy
    let max = tolerance * tolerance, index = -1
    for (let i = first + 1; i < last; i++) {
      const p = points[i]
      const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0
      const ex = p.x - a.x - t * dx, ey = p.y - a.y - t * dy
      const distance = ex * ex + ey * ey
      if (distance > max) { max = distance; index = i }
    }
    if (index >= 0) { keep[index] = 1; stack.push([first, index], [index, last]) }
  }
  return points.filter((_, i) => keep[i] === 1)
}
const compactStroke = (s: Stroke): Stroke => ({ ...s, points: simplifyPoints(s.points) })
type Citizen = { user_id: string; drawing: Stroke[]; phrases: string[]; cosmetics?: Record<string, string | null>; updated_at: string }
type FriendStreak = { friend_low: string; friend_high: string; streak_count: number; best_streak: number; last_interaction_date: string | null }
type SquareStory = {
  id: number
  user_id: string
  image_path: string
  caption: string | null
  aura: number
  created_at: string
  expires_at: string
}
type ChristmasGift = {
  id: number
  sender_id?: string
  sender_username?: string
  recipient_id?: string
  recipient_username?: string
  amount: number | null
  created_at: string
  opened_at: string | null
  can_open?: boolean
}
type ChristmasGiftState = {
  season_year: number
  season_visible: boolean
  can_gift: boolean
  can_open: boolean
  received: ChristmasGift[]
  sent: ChristmasGift[]
}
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
const optimizeStoryImage = async (file: File, maxSide = 1400, quality = 0.8) => {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) { bitmap.close(); return file }
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', quality))
    if (!blob || (scale === 1 && blob.size >= file.size)) return file
    return new File([blob], 'square-story.webp', { type: 'image/webp', lastModified: Date.now() })
  } catch {
    return file
  }
}
const storyImageExt = (file: File) => {
  if (file.type === 'image/webp') return 'webp'
  if (file.type === 'image/png') return 'png'
  if (file.type === 'image/jpeg') return 'jpg'
  if (file.type === 'image/gif') return 'gif'
  return file.name.split('.').pop()?.toLowerCase() || 'jpg'
}
const storyTimeLeft = (expiresAt: string, now = Date.now()) => {
  const ms = Math.max(0, new Date(expiresAt).getTime() - now)
  const hours = Math.floor(ms / 3600000)
  const minutes = Math.max(0, Math.ceil((ms % 3600000) / 60000))
  return hours > 0 ? `${hours}h ${minutes}m left` : `${minutes}m left`
}
const smoothStrokePath = (points: Point[]) => {
  if (!points?.length) return ''
  if (points.length === 1) return `M ${points[0].x} ${points[0].y} l .01 0`
  let d = `M ${points[0].x} ${points[0].y}`
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i], next = points[i + 1]
    const midX = (p.x + next.x) / 2
    const midY = (p.y + next.y) / 2
    d += ` Q ${p.x} ${p.y} ${midX} ${midY}`
  }
  const last = points[points.length - 1]
  d += ` L ${last.x} ${last.y}`
  return d
}
// Completed strokes are immutable; reuse their SVG paths on Square rerenders.
const strokePathCache = new WeakMap<Point[], string>()
const completedStrokePath = (points: Point[]) => {
  const cached = strokePathCache.get(points)
  if (cached !== undefined) return cached
  const path = smoothStrokePath(points)
  strokePathCache.set(points, path)
  return path
}
const hashValue = (id: string) => {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}
const basePosition = (id: string): Point => {
  const h = hashValue(id)
  return { x: 8 + Math.abs(h % 84), y: 24 + Math.abs((h >>> 8) % 58) }
}
const spreadPosition = (id: string, index: number, total: number): Point => {
  const columns = Math.max(3, Math.ceil(Math.sqrt(Math.max(total, 1) * 1.45)))
  const rows = Math.max(1, Math.ceil(Math.max(total, 1) / columns))
  const column = index % columns
  const row = Math.floor(index / columns)
  const h = hashValue(id)
  const xStep = columns <= 1 ? 0 : 78 / (columns - 1)
  const yStep = rows <= 1 ? 0 : 61 / (rows - 1)
  const rowNudge = row % 2 === 1 ? Math.min(4, xStep / 4) : 0
  return {
    x: clamp(11 + column * xStep + rowNudge + ((h % 7) - 3) * .45, 8, 92),
    y: clamp((rows === 1 ? 51 : 23 + row * yStep) + (((h >>> 5) % 7) - 3) * .35, 20, 85),
  }
}
const pointDistance = (a: Point, b: Point) => Math.hypot(a.x - b.x, (a.y - b.y) * 1.3)
const hasRoom = (candidate: Point, positions: Record<string, Point>, id: string, minDistance = 10.5) =>
  Object.entries(positions).every(([otherId, point]) => otherId === id || pointDistance(candidate, point) >= minDistance)
const tier = (aura: number) => aura >= 2000
  ? { icon: '🎩', label: 'godfather Aura', scale: 1.15, glow: '#d4af37', clown: false }
  : aura >= 1000
    ? { icon: '👑', label: 'King Aura', scale: 1.1, glow: '#eab308', clown: false }
    : aura >= 500
      ? { icon: '🏰', label: 'Lord Aura', scale: 1.06, glow: '#8b5cf6', clown: false }
      : aura < 0
        ? { icon: '', label: 'Clown', scale: .96, glow: '#ef4444', clown: true }
        : { icon: '', label: 'Citizen', scale: 1, glow: '#666', clown: false }

const streakBadge = (days: number) => days >= 30 ? '💎' : days >= 14 ? '💫' : days >= 7 ? '🔥' : days >= 3 ? '🤝' : days > 0 ? '•' : ''
const nameplateStyle = (cosmetics?: Record<string, string | null>) => cosmetics?.nameplate === 'nameplate_legend'
  ? { background: 'linear-gradient(90deg,rgba(70,31,106,.95),rgba(177,124,31,.95))', color: '#fff3b0', border: '1px solid #e6b84a' }
  : cosmetics?.nameplate === 'nameplate_gold'
    ? { background: 'rgba(239,194,76,.94)', color: '#2d2308', border: '1px solid #9a7620' }
    : { background: 'rgba(255,255,255,.84)', color: '#111', border: '1px solid transparent' }

function ClownFace() {
  return (
    <g pointerEvents="none">
      <circle cx="50" cy="20" r="16.5" fill="#fff4e6" stroke="#ef4444" strokeWidth="2.2" />
      <circle cx="33.5" cy="16" r="5.5" fill="#ef4444" />
      <circle cx="66.5" cy="16" r="5.5" fill="#ef4444" />
      <circle cx="43.5" cy="17" r="2.4" fill="#2563eb" />
      <circle cx="56.5" cy="17" r="2.4" fill="#2563eb" />
      <circle cx="50" cy="22.5" r="5" fill="#ef4444" />
      <path d="M40 28 Q50 36 60 28" fill="none" stroke="#dc2626" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M37 9 Q43 4 47 8" fill="none" stroke="#22c55e" strokeWidth="3" strokeLinecap="round" />
      <path d="M53 8 Q59 4 64 9" fill="none" stroke="#22c55e" strokeWidth="3" strokeLinecap="round" />
    </g>
  )
}

function TownBackdrop({ giftCount = 0 }: { giftCount?: number }) {
  const now = new Date()
  const showChristmasDecor = now.getMonth() === 11 && now.getDate() <= 26
  const christmasLights = [
    '#ef4444', '#22c55e', '#facc15', '#3b82f6', '#f472b6',
    '#ef4444', '#22c55e', '#facc15', '#3b82f6', '#f472b6',
    '#ef4444', '#22c55e', '#facc15', '#3b82f6', '#f472b6',
    '#ef4444', '#22c55e', '#facc15', '#3b82f6', '#f472b6',
  ]
  const buildings = [
    { left: '4%', width: '19%', height: 88, body: '#d99a6c', roof: '#71453c', label: 'Aura Café', awning: '#f3d2a1' },
    { left: '25%', width: '18%', height: 102, body: '#b7c9d8', roof: '#51667a', label: 'Post Office', awning: '#e6eef5' },
    { left: '57%', width: '19%', height: 112, body: '#d9c5a3', roof: '#765d45', label: 'Town Hall', awning: '#f0e0c4' },
    { left: '78%', width: '18%', height: 91, body: '#c7b5d8', roof: '#5f4c75', label: 'Aura Shop', awning: '#ece2f4' },
  ]
  return (
    <div aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', zIndex: 0 }}>
      <style>{`
        @keyframes auraChristmasTwinkle227 {
          0%,100% { opacity:.58; filter:brightness(.9); }
          50% { opacity:1; filter:brightness(1.45); }
        }
        @keyframes auraChristmasStar227 {
          0%,100% { transform:translateX(-50%) scale(1); filter:drop-shadow(0 0 5px rgba(250,204,21,.7)); }
          50% { transform:translateX(-50%) scale(1.08); filter:drop-shadow(0 0 10px rgba(250,204,21,1)); }
        }
      `}</style>
      <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(#b9d9ef 0 31%,#d8e6cd 31% 34%,#85a56c 34% 47%,#b9b09a 47% 100%)' }} />
      <div style={{ position: 'absolute', width: 70, height: 70, borderRadius: '50%', right: '9%', top: 24, background: 'rgba(255,235,153,.72)', boxShadow: '0 0 35px rgba(255,226,123,.5)' }} />
      {showChristmasDecor && <>
        <div style={{ position: 'absolute', left: '2%', right: '2%', top: 18, height: 34, zIndex: 9 }}>
          <svg viewBox="0 0 1000 70" preserveAspectRatio="none" width="100%" height="100%" style={{ overflow: 'visible' }}>
            <path d="M0 12 Q250 62 500 22 Q750 62 1000 12" fill="none" stroke="#263b2b" strokeWidth="5" strokeLinecap="round" />
          </svg>
          {christmasLights.map((color, i) => {
            const x = 2 + i * (96 / Math.max(1, christmasLights.length - 1))
            const wave = Math.sin((i / Math.max(1, christmasLights.length - 1)) * Math.PI * 4)
            const y = 12 + (wave + 1) * 8
            return <span key={i} style={{
              position: 'absolute', left: `${x}%`, top: y, width: 9, height: 13,
              transform: 'translateX(-50%)', borderRadius: '50% 50% 45% 45%',
              background: color, border: '1px solid rgba(255,255,255,.55)',
              boxShadow: `0 0 8px 2px ${color}`,
              animation: `auraChristmasTwinkle227 ${1.2 + (i % 4) * .22}s ease-in-out ${(i % 5) * .14}s infinite`,
            }} />
          })}
        </div>
      </>}
      {buildings.map((b, i) => (
        <div key={b.label} style={{ position: 'absolute', left: b.left, bottom: '65%', width: b.width, height: b.height, background: b.body, border: '2px solid rgba(70,55,45,.35)', borderRadius: '8px 8px 2px 2px', boxShadow: '0 6px 8px rgba(0,0,0,.16)', zIndex: 2 }}>
          <div style={{ position: 'absolute', left: -5, right: -5, top: -17, height: 24, background: b.roof, clipPath: i % 2 ? 'polygon(0 35%,50% 0,100% 35%,94% 100%,6% 100%)' : 'polygon(0 45%,100% 20%,94% 100%,6% 100%)', borderRadius: 4 }} />
          <div style={{ position: 'absolute', left: '11%', right: '11%', top: 14, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 9 }}>
            {[0,1,2,3].map(n => <span key={n} style={{ height: 15, borderRadius: 3, background: 'linear-gradient(#bde1f5,#789db2)', border: '2px solid rgba(69,71,71,.35)' }} />)}
          </div>
          <div style={{ position: 'absolute', left: '9%', right: '9%', bottom: 22, height: 15, background: b.awning, borderRadius: '3px 3px 7px 7px', border: '1px solid rgba(70,55,45,.25)' }} />
          <div style={{ position: 'absolute', left: '16%', width: '24%', bottom: 0, height: 27, background: '#5c463a', borderRadius: '5px 5px 0 0' }} />
          <div style={{ position: 'absolute', right: '10%', bottom: 4, fontSize: 7, fontWeight: 900, letterSpacing: .3, color: '#493d35', background: 'rgba(255,255,255,.62)', padding: '2px 4px', borderRadius: 3 }}>{b.label}</div>
        </div>
      ))}
      <div style={{ position: 'absolute', left: 0, right: 0, top: '43%', height: '10%', background: 'linear-gradient(#6e865a,#79915f)', borderTop: '2px solid rgba(53,71,43,.22)', borderBottom: '2px solid rgba(70,70,55,.18)' }} />
      <div style={{ position: 'absolute', left: 0, right: 0, top: '50%', bottom: 0, background: 'repeating-linear-gradient(22deg,rgba(255,255,255,.05) 0 12px,rgba(82,74,62,.07) 12px 14px),repeating-linear-gradient(112deg,transparent 0 25px,rgba(78,69,59,.11) 25px 27px)' }} />
      <div style={{ position: 'absolute', left: '50%', top: '8%', transform: 'translateX(-50%)', zIndex: 6, filter: 'drop-shadow(0 4px 3px rgba(0,0,0,.25))' }}>
        <div style={{ width: 7, height: 58, margin: '24px auto 0', background: '#6b543b', borderRadius: 3 }} />
        <div style={{ position: 'absolute', top: 0, left: '50%', transform: 'translateX(-50%)', minWidth: 150, padding: '7px 13px', borderRadius: 7, border: '3px solid #e6d4a7', background: '#315b49', color: '#f6edcf', textAlign: 'center', fontSize: 12, fontWeight: 900, letterSpacing: .7, whiteSpace: 'nowrap', boxShadow: 'inset 0 0 0 1px #183b2d' }}>AURA TOWN SQUARE</div>
      </div>
      <div style={{ position: 'absolute', left: '50%', top: '55%', transform: 'translate(-50%,-50%)', width: 142, height: 142, borderRadius: '50%', border: '9px double rgba(103,92,74,.42)', background: 'radial-gradient(circle,#7fb9c4 0 28%,#c7c0ad 29% 39%,rgba(255,255,255,.08) 40% 100%)', boxShadow: '0 7px 12px rgba(0,0,0,.1)' }} />
      {[10, 90].map((left, i) => <div key={left} style={{ position: 'absolute', left: `${left}%`, top: '41%', transform: 'translateX(-50%)', width: 34, height: 46 }}>
        <div style={{ width: 9, height: 29, background: '#6b5038', margin: '17px auto 0', borderRadius: 4 }} />
        <div style={{ position: 'absolute', top: 0, left: 0, width: 34, height: 29, borderRadius: '50%', background: i ? '#56864a' : '#4f8147', boxShadow: 'inset -5px -5px 0 rgba(0,0,0,.08)' }} />
      </div>)}
      {showChristmasDecor && <div style={{ position: 'absolute', left: '7.5%', bottom: '10%', width: 104, height: 148, zIndex: 5, filter: 'drop-shadow(0 7px 5px rgba(0,0,0,.22))' }}>
        <div style={{ position: 'absolute', left: '50%', bottom: 0, width: 18, height: 28, transform: 'translateX(-50%)', background: '#70492f', borderRadius: 3 }} />
        <div style={{ position: 'absolute', left: '50%', bottom: 18, width: 100, height: 58, transform: 'translateX(-50%)', background: '#1f7435', clipPath: 'polygon(50% 0,0 100%,100% 100%)' }} />
        <div style={{ position: 'absolute', left: '50%', bottom: 48, width: 82, height: 53, transform: 'translateX(-50%)', background: '#278640', clipPath: 'polygon(50% 0,0 100%,100% 100%)' }} />
        <div style={{ position: 'absolute', left: '50%', bottom: 76, width: 62, height: 46, transform: 'translateX(-50%)', background: '#32964b', clipPath: 'polygon(50% 0,0 100%,100% 100%)' }} />
        <div style={{ position: 'absolute', left: '50%', bottom: 116, transform: 'translateX(-50%)', color: '#facc15', fontSize: 24, lineHeight: 1, animation: 'auraChristmasStar227 1.8s ease-in-out infinite' }}>★</div>
        {[
          [31,40,'#ef4444'],[66,38,'#3b82f6'],[48,55,'#facc15'],[27,66,'#f472b6'],
          [69,68,'#22c55e'],[47,79,'#ef4444'],[37,91,'#3b82f6'],[60,94,'#facc15'],
        ].map(([left,bottom,color], i) => <span key={i} style={{
          position: 'absolute', left: `${left}%`, bottom, width: 9, height: 9,
          borderRadius: '50%', background: color, border: '1px solid rgba(255,255,255,.65)',
          boxShadow: `0 0 7px ${color}`,
          animation: `auraChristmasTwinkle227 ${1.1 + (i % 3) * .25}s ease-in-out ${i * .12}s infinite`,
        }} />)}
        <div style={{ position: 'absolute', left: 15, right: 15, bottom: 31, height: 42, borderRadius: '50%', borderTop: '3px solid #f4d35e', transform: 'rotate(6deg)' }} />
        <div style={{ position: 'absolute', left: 22, right: 19, bottom: 58, height: 34, borderRadius: '50%', borderTop: '3px solid #f4d35e', transform: 'rotate(-7deg)' }} />
        <div style={{ position: 'absolute', left: 7, bottom: 1, width: 26, height: 20, background: '#c2413a', borderRadius: 3, border: '2px solid #8d2f2a' }}>
          <span style={{ position: 'absolute', left: '45%', top: 0, bottom: 0, width: 4, background: '#f4d35e' }} />
        </div>
        <div style={{ position: 'absolute', right: 8, bottom: 3, width: 29, height: 22, background: '#3b82f6', borderRadius: 3, border: '2px solid #2457a5' }}>
          <span style={{ position: 'absolute', left: 0, right: 0, top: '42%', height: 4, background: '#f4d35e' }} />
        </div>
        {Array.from({ length: Math.min(giftCount, 6) }).map((_, i) => {
          const colors = ['#8b5cf6','#ef4444','#22c55e','#3b82f6','#f59e0b','#ec4899']
          return <div key={`gift-${i}`} style={{
            position: 'absolute',
            left: `${5 + (i % 3) * 31}%`,
            bottom: 2 + Math.floor(i / 3) * 17,
            width: 20 + (i % 2) * 4,
            height: 15 + (i % 3) * 2,
            background: colors[i % colors.length],
            border: '1px solid rgba(64,34,24,.45)',
            borderRadius: 3,
            zIndex: 8,
            boxShadow: '0 2px 3px rgba(0,0,0,.18)',
          }}>
            <span style={{ position: 'absolute', left: '44%', top: 0, bottom: 0, width: 3, background: '#f7df8b' }} />
            <span style={{ position: 'absolute', left: 0, right: 0, top: '42%', height: 3, background: '#f7df8b' }} />
          </div>
        })}
        {giftCount > 6 && <div style={{ position: 'absolute', right: -7, bottom: 1, minWidth: 24, height: 18, borderRadius: 9, background: '#fff8df', color: '#6b4c17', border: '1px solid #c9aa5e', fontSize: 8, fontWeight: 900, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px', zIndex: 10 }}>+{giftCount - 6}</div>}
      </div>}
    </div>
  )
}

function AuraBody({ drawing = [], size = 64, clown = false, cosmetics = {} }: { drawing?: Stroke[]; size?: number; clown?: boolean; cosmetics?: Record<string, string | null> }) {
  return (
    <svg viewBox="0 0 100 140" width={size} height={size * 1.4} aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <circle cx="50" cy="20" r="16" fill="#080808" />
      <rect x="35" y="36" width="30" height="58" rx="14" fill="#080808" />
      <line x1="35" y1="48" x2="20" y2="86" stroke="#080808" strokeWidth="12" strokeLinecap="round" />
      <line x1="65" y1="48" x2="80" y2="86" stroke="#080808" strokeWidth="12" strokeLinecap="round" />
      <line x1="43" y1="88" x2="38" y2="130" stroke="#080808" strokeWidth="13" strokeLinecap="round" />
      <line x1="57" y1="88" x2="62" y2="130" stroke="#080808" strokeWidth="13" strokeLinecap="round" />
      {drawing.map((s, i) => (
        <path key={i} d={completedStrokePath(s.points || [])}
          fill="none" stroke={s.color || '#fff'} strokeWidth={s.width || 4}
          strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
      ))}
      {clown && <ClownFace />}
      {cosmetics.hat === 'hat_halo' && <g pointerEvents="none">
        <ellipse cx="50" cy="-1" rx="19" ry="5" fill="none" stroke="#facc15" strokeWidth="4" />
        <ellipse cx="50" cy="-1" rx="19" ry="5" fill="none" stroke="#fff3a3" strokeWidth="1.3" />
      </g>}
    </svg>
  )
}

export default function AuraSquare({
  profile, profiles, friendships, initialRecipientId, onRecipientHandled,
  onUnreadChange, onOpenProfile, profileVotes = {}, onVote, notify,
}: {
  profile: Profile
  profiles: Profile[]
  friendships: Friendship[]
  initialRecipientId?: string | null
  onRecipientHandled?: () => void
  onUnreadChange?: (count: number) => void
  onOpenProfile?: (p: Profile) => void
  profileVotes?: Record<string, number>
  onVote?: (targetId: string, value: number) => Promise<void>
  notify: (message: string, type?: string) => void
}) {
  const [citizens, setCitizens] = useState<Citizen[]>([])
  const [letters, setLetters] = useState<Letter[]>([])
  const [positions, setPositions] = useState<Record<string, Point>>({})
  const [online, setOnline] = useState<Set<string>>(new Set())
  const [mode, setMode] = useState<'square' | 'customize' | 'letters'>('square')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [trophyPlayer, setTrophyPlayer] = useState<{ id: string; username: string; rivalry?: boolean } | null>(null)
  const [pets, setPets] = useState<Pet[]>([])
  const [petsReady,setPetsReady] = useState(false)
  const [petsLoadError,setPetsLoadError] = useState(false)
  const [petVisitorId,setPetVisitorId] = useState<string|null>(null)
  const petLoadSequence = useRef(0)
  const [hunt, setHunt] = useState<Hunt | null>(null)
  const [extraPanel,setExtraPanel] = useState<'word'|'pets'|null>(null)
  const [collecting,setCollecting] = useState(false)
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
  const [votingId, setVotingId] = useState<string | null>(null)
  const [stories, setStories] = useState<SquareStory[]>([])
  const [storyUrls, setStoryUrls] = useState<Record<number, string>>({})
  const [storyVotes, setStoryVotes] = useState<Record<number, number>>({})
  const [openStory, setOpenStory] = useState<SquareStory | null>(null)
  const [showStoryComposer, setShowStoryComposer] = useState(false)
  const [storyFile, setStoryFile] = useState<File | null>(null)
  const [storyPreview, setStoryPreview] = useState<string | null>(null)
  const [storyCaption, setStoryCaption] = useState('')
  const [storyBusy, setStoryBusy] = useState(false)
  const [storyVotingId, setStoryVotingId] = useState<number | null>(null)
  const [storyNow, setStoryNow] = useState(Date.now())
  const [giftState, setGiftState] = useState<ChristmasGiftState | null>(null)
  const [showGiftPanel, setShowGiftPanel] = useState(false)
  const [giftRecipientId, setGiftRecipientId] = useState('')
  const [giftAmount, setGiftAmount] = useState('')
  const [giftBusy, setGiftBusy] = useState(false)
  const [openedGift, setOpenedGift] = useState<{ amount: number; sender_username: string } | null>(null)
  const [townPanel, setTownPanel] = useState<TownPanel>(null)
  const [friendStreaks, setFriendStreaks] = useState<FriendStreak[]>([])

  const squareRef = useRef<HTMLDivElement>(null)
  const drawRef = useRef<SVGSVGElement>(null)
  const drawingRef = useRef(false)
  const activeDrawPointerRef = useRef<number | null>(null)
  const activeStrokeRef = useRef<Stroke | null>(null)
  const activePathRef = useRef<SVGPathElement>(null)
  const activeStrokeBudgetRef = useRef(0)
  const activeStrokeLimitNoticeRef = useRef(false)
  const paintFrameRef = useRef<number | null>(null)
  const letterRef = useRef<HTMLTextAreaElement>(null)
  const roomRef = useRef<any>(null)
  const wanderCursorRef = useRef(0)
  const storyInputRef = useRef<HTMLInputElement>(null)

  const friendIds = useMemo(() => {
    const ids = new Set<string>()
    friendships.filter(f => f.status === 'accepted').forEach(f => {
      if (f.requester_id === profile.id) ids.add(f.addressee_id)
      if (f.addressee_id === profile.id) ids.add(f.requester_id)
    })
    return ids
  }, [friendships, profile.id])

  const citizenMap = useMemo(() => new Map(citizens.map(c => [c.user_id, c])), [citizens])
  const squareProfiles = useMemo(() => profiles.filter(p => citizenMap.has(p.id)), [profiles, citizenMap])
  const hasCitizen = citizenMap.has(profile.id)
  const petMap = useMemo(() => {
    const map = new Map<string, Pet[]>()
    for (const pet of pets) {
      const list = map.get(pet.user_id) || []
      list.push(pet)
      map.set(pet.user_id,list)
    }
    return map
  }, [pets])
  const petVisitor = profiles.find(p=>p.id===petVisitorId)
  const squareOnlineCount = Array.from(online).filter(id => citizenMap.has(id)).length
  const friendStreakById = useMemo(() => {
    const map = new Map<string, FriendStreak>()
    friendStreaks.forEach(s => map.set(s.friend_low === profile.id ? s.friend_high : s.friend_low, s))
    return map
  }, [friendStreaks, profile.id])
  const activeStories = useMemo(() => stories.filter(s => new Date(s.expires_at).getTime() > storyNow), [stories, storyNow])
  const storyMap = useMemo(() => {
    const map = new Map<string, SquareStory>()
    activeStories.forEach(story => {
      const existing = map.get(story.user_id)
      if (!existing || new Date(story.created_at).getTime() > new Date(existing.created_at).getTime()) map.set(story.user_id, story)
    })
    return map
  }, [activeStories])
  const myStory = storyMap.get(profile.id) || null
  const unread = letters.filter(l => l.recipient_id === profile.id && !l.opened_at)
  const selected = profiles.find(p => p.id === selectedId) || null
  const selectedStreak = selected ? friendStreakById.get(selected.id) || null : null
  const openStoryOwner = openStory ? profiles.find(p => p.id === openStory.user_id) || null : null
  const unopenedChristmasGifts = giftState?.received.filter(g => !g.opened_at) || []
  const christmasGiftCount = unopenedChristmasGifts.length
  const sentGiftRecipientIds = new Set((giftState?.sent || []).map(g => g.recipient_id).filter(Boolean) as string[])
  const giftableProfiles = profiles.filter(p => p.id !== profile.id && !sentGiftRecipientIds.has(p.id))
  const maxChristmasGift = Math.max(0, Math.floor(Number(profile.aura) || 0))
  const christmasGiftSeasonVisible = giftState?.season_visible ?? false

  const loadChristmasGifts = async () => {
    const { data, error } = await supabase.rpc('list_christmas_aura_gifts')
    if (error) {
      console.warn('Christmas Aura gifts:', error.message)
      return
    }
    if (data) setGiftState(data as ChristmasGiftState)
  }

  const loadPets = async () => {
    const sequence = ++petLoadSequence.current
    const {data,error} = await supabase.rpc('list_square_pets')
    if(error){console.warn('Aura pets:',error.message);if(sequence===petLoadSequence.current)setPetsLoadError(true);return false}
    if(sequence===petLoadSequence.current && Array.isArray(data)){setPets(data as Pet[]);setPetsReady(true);setPetsLoadError(false)}
    return Array.isArray(data)
  }
  const loadExtras = async () => {
    const [,h]=await Promise.all([loadPets(),supabase.rpc('get_square_hunt')])
    if(h.data) setHunt(h.data as Hunt)
  }
  useEffect(()=>{
    void loadExtras()
    const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void loadExtras()},120000)
    return()=>window.clearInterval(timer)
  },[profile.id])
  useEffect(()=>{
    if(extraPanel!=='pets'&&!petVisitorId)return
    void loadPets()
    const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void loadPets()},15000)
    return()=>window.clearInterval(timer)
  },[extraPanel,petVisitorId])
  const collectHunt = async (token:number) => {
    if(!hunt||!hasCitizen||collecting||hunt.mine.includes(token))return
    setCollecting(true)
    const {data,error}=await supabase.rpc('collect_square_hunt_token',{p_week:hunt.week,p_token:token})
    setCollecting(false)
    if(error){notify(error.message,'neg');void loadExtras();return}
    setHunt(data as Hunt)
    notify('Star found!','pos')
  }

  const load = async () => {
    const [cs, ls, ss, fs] = await Promise.all([
      supabase.from('aura_citizens').select('*').order('updated_at', { ascending: false }),
      supabase.from('aura_letters').select('id,sender_id,recipient_id,body,reply_to_id,opened_at,created_at')
        .or(`sender_id.eq.${profile.id},recipient_id.eq.${profile.id}`).order('created_at', { ascending: false }).limit(120),
      supabase.from('square_stories').select('id,user_id,image_path,caption,aura,created_at,expires_at')
        .gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(200),
      supabase.from('friend_streaks').select('friend_low,friend_high,streak_count,best_streak,last_interaction_date'),
    ])
    if (cs.error) console.warn('Aura Square citizens:', cs.error.message)
    if (ls.error) console.warn('Aura Square letters:', ls.error.message)
    if (ss.error) console.warn('Aura Square stories:', ss.error.message)
    if (fs.error) console.warn('Aura friend streaks:', fs.error.message)
    if (cs.data) setCitizens(cs.data as Citizen[])
    if (ls.data) setLetters(ls.data as Letter[])
    if (fs.data) setFriendStreaks(fs.data as FriendStreak[])

    const rows = (ss.data || []) as SquareStory[]
    setStories(rows)
    const urls: Record<number, string> = {}
    await Promise.all(rows.map(async story => {
      const secondsRemaining = Math.floor((new Date(story.expires_at).getTime() - Date.now()) / 1000)
      if (secondsRemaining <= 0 || !story.image_path) return
      const signedFor = Math.max(1, Math.min(240, secondsRemaining))
      const { data, error } = await supabase.storage.from('square-stories').createSignedUrl(story.image_path, signedFor)
      if (!error && data?.signedUrl) urls[story.id] = data.signedUrl
    }))
    setStoryUrls(urls)

    if (rows.length) {
      const { data: voteRows, error: voteError } = await supabase.from('square_story_votes')
        .select('story_id,value').in('story_id', rows.map(s => s.id))
      if (voteError) console.warn('Aura Square story votes:', voteError.message)
      const nextVotes: Record<number, number> = {}
      ;(voteRows || []).forEach((v: any) => { nextVotes[Number(v.story_id)] = Number(v.value) })
      setStoryVotes(nextVotes)
    } else {
      setStoryVotes({})
    }
  }

  useEffect(() => {
    load()
    const ch = supabase.channel(`aura-square-data-${profile.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'aura_citizens' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'aura_letters' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'square_stories' }, load)
      .subscribe()
    const refresh = window.setInterval(load, 210000)
    return () => { window.clearInterval(refresh); supabase.removeChannel(ch) }
  }, [profile.id])

  useEffect(() => { onUnreadChange?.(unread.length) }, [unread.length, onUnreadChange])

  useEffect(() => {
    loadChristmasGifts()
    const timer = window.setInterval(loadChristmasGifts, 45000)
    return () => window.clearInterval(timer)
  }, [profile.id])

  useEffect(() => {
    const timer = window.setInterval(() => setStoryNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => () => {
    if (storyPreview) URL.revokeObjectURL(storyPreview)
  }, [storyPreview])

  useEffect(() => {
    setPositions(old => {
      const next = { ...old }
      squareProfiles.forEach((p, index) => {
        if (!next[p.id]) next[p.id] = spreadPosition(p.id, index, squareProfiles.length)
      })
      return next
    })
  }, [squareProfiles])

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
        const wanderers = squareProfiles.filter(p => p.id !== profile.id)
        if (!wanderers.length) return old
        const next = { ...old }
        const moveCount = Math.max(1, Math.ceil(wanderers.length / 6))
        for (let stepIndex = 0; stepIndex < moveCount; stepIndex++) {
          const profileIndex = (wanderCursorRef.current + stepIndex) % wanderers.length
          const p = wanderers[profileIndex]
          const squareIndex = squareProfiles.findIndex(x => x.id === p.id)
          const current = next[p.id] || spreadPosition(p.id, Math.max(0, squareIndex), squareProfiles.length)
          const home = spreadPosition(p.id, Math.max(0, squareIndex), squareProfiles.length)
          let candidate = current

          for (let attempt = 0; attempt < 8; attempt++) {
            const angle = Math.random() * Math.PI * 2
            const stride = 4.5 + Math.random() * 5.5
            const homePullX = (home.x - current.x) * .22
            const homePullY = (home.y - current.y) * .22
            const proposed = {
              x: clamp(current.x + Math.cos(angle) * stride + homePullX, 7, 93),
              y: clamp(current.y + Math.sin(angle) * stride * .72 + homePullY, 21, 81),
            }
            if (hasRoom(proposed, next, p.id)) {
              candidate = proposed
              break
            }
          }

          next[p.id] = candidate
        }
        wanderCursorRef.current = (wanderCursorRef.current + moveCount) % wanderers.length
        return next
      })
    }, 1850)
    const talk = window.setInterval(() => setSpeechTick(v => v + 1), 9000)
    return () => { window.clearInterval(wander); window.clearInterval(talk) }
  }, [squareProfiles, profile.id])

  useEffect(() => {
    if (!initialRecipientId || !friendIds.has(initialRecipientId)) return
    setComposeTo(initialRecipientId)
    setReplyTo(null)
    setMode('square')
    onRecipientHandled?.()
  }, [initialRecipientId, friendIds, onRecipientHandled])

  const moveMe = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!hasCitizen) return
    if (!squareRef.current || e.target !== e.currentTarget) return
    const r = squareRef.current.getBoundingClientRect()
    const requested = { x: clamp((e.clientX - r.left) / r.width * 100, 6, 94), y: clamp((e.clientY - r.top) / r.height * 100, 20, 82) }
    let p = requested
    for (let attempt = 0; attempt < 10 && !hasRoom(p, positions, profile.id, 9.5); attempt++) {
      const angle = attempt * (Math.PI / 5)
      const radius = 3 + attempt * .8
      p = { x: clamp(requested.x + Math.cos(angle) * radius, 6, 94), y: clamp(requested.y + Math.sin(angle) * radius * .75, 20, 82) }
    }
    setPositions(old => ({ ...old, [profile.id]: p }))
    roomRef.current?.send({ type: 'broadcast', event: 'move', payload: { user_id: profile.id, ...p } })
  }

  const startCustomize = () => {
    const me = citizenMap.get(profile.id)
    setDrawing(Array.isArray(me?.drawing) ? me!.drawing.map(quantizeStroke) : [])
    const p = [...(me?.phrases || [])].slice(0, 5)
    while (p.length < 5) p.push('')
    setPhrases(p)
    setSelectedId(null)
    setMode('customize')
  }

  const drawPointFromClient = (clientX: number, clientY: number): Point | null => {
    const svg = drawRef.current
    if (!svg) return null
    const r = svg.getBoundingClientRect()
    if (!r.width || !r.height) return null
    return quantizePoint({
      x: clamp((clientX - r.left) / r.width * 100, 0, 100),
      y: clamp((clientY - r.top) / r.height * 140, 0, 140),
    })
  }

  const paintActiveStroke = () => {
    const stroke = activeStrokeRef.current
    const path = activePathRef.current
    if (!stroke || !path) return
    path.setAttribute('d', smoothStrokePath(stroke.points))
    path.setAttribute('stroke', stroke.color)
    path.setAttribute('stroke-width', String(stroke.width))
  }

  const scheduleStrokePaint = () => {
    if (paintFrameRef.current !== null) return
    paintFrameRef.current = requestAnimationFrame(() => {
      paintFrameRef.current = null
      paintActiveStroke()
    })
  }

  useEffect(() => () => {
    if (paintFrameRef.current !== null) cancelAnimationFrame(paintFrameRef.current)
  }, [])

  const finishStroke = (e?: ReactPointerEvent<SVGSVGElement>) => {
    if (e && activeDrawPointerRef.current !== null && e.pointerId !== activeDrawPointerRef.current) return

    if (paintFrameRef.current !== null) {
      cancelAnimationFrame(paintFrameRef.current)
      paintFrameRef.current = null
    }
    const completed = activeStrokeRef.current
    activeStrokeRef.current = null
    drawingRef.current = false
    activeDrawPointerRef.current = null
    activeStrokeBudgetRef.current = 0

    if (activePathRef.current) activePathRef.current.setAttribute('d', '')
    if (completed?.points.length) setDrawing(old => [...old, compactStroke(completed)])
  }

  const startStroke = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (drawingRef.current) return
    e.preventDefault()

    if (drawing.length >= MAX_DRAW_STROKES) {
      notify('Your character has reached the stroke limit. You can save it or undo a stroke to make room.', 'neg')
      return
    }

    const usedPoints = drawing.reduce((n, s) => n + s.points.length, 0)
    const remainingPoints = MAX_DRAW_POINTS - usedPoints
    if (remainingPoints <= 0) {
      notify('Your character has reached the drawing limit. Save your design or undo a stroke to make room.', 'neg')
      return
    }

    const p = drawPointFromClient(e.clientX, e.clientY)
    if (!p) return

    drawingRef.current = true
    activeDrawPointerRef.current = e.pointerId
    activeStrokeBudgetRef.current = remainingPoints
    activeStrokeLimitNoticeRef.current = false
    activeStrokeRef.current = { color: brushColor, width: brushWidth, points: [p] }

    try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}
    paintActiveStroke()
  }

  const extendStroke = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!drawingRef.current || activeDrawPointerRef.current !== e.pointerId) return
    e.preventDefault()

    const stroke = activeStrokeRef.current
    if (!stroke) return

    const native = e.nativeEvent
    const coalesced = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : []
    const samples = coalesced.length ? coalesced : [native]

    let prev = stroke.points[stroke.points.length - 1]
    for (const sample of samples) {
      if (stroke.points.length >= activeStrokeBudgetRef.current) {
        // A long continuous stroke can often free room without losing detail.
        if (!activeStrokeLimitNoticeRef.current) stroke.points = simplifyPoints(stroke.points)
        if (stroke.points.length >= activeStrokeBudgetRef.current) {
          if (!activeStrokeLimitNoticeRef.current) {
            activeStrokeLimitNoticeRef.current = true
            notify('Drawing limit reached. Your design is kept; you can save or undo a stroke.', 'neg')
          }
          break
        }
        prev = stroke.points[stroke.points.length - 1]
      }
      const p = drawPointFromClient(sample.clientX, sample.clientY)
      if (!p) continue
      if (!prev || Math.hypot(prev.x - p.x, prev.y - p.y) >= 0.28) {
        stroke.points.push(p)
        prev = p
      }
    }

    scheduleStrokePaint()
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

  const pickStoryImage = (file: File | null) => {
    if (storyPreview) URL.revokeObjectURL(storyPreview)
    setStoryFile(file)
    setStoryPreview(file ? URL.createObjectURL(file) : null)
  }

  const postSquareStory = async () => {
    if (!storyFile || storyBusy) return notify('Choose a picture for your Square post first', 'neg')
    setStoryBusy(true)
    const optimized = await optimizeStoryImage(storyFile)
    const ext = storyImageExt(optimized)
    const path = `${profile.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
    const { error: uploadError } = await supabase.storage.from('square-stories').upload(path, optimized, {
      upsert: false,
      cacheControl: '3600',
      contentType: optimized.type || undefined,
    })
    if (uploadError) {
      setStoryBusy(false)
      return notify(`Square photo upload failed: ${uploadError.message}`, 'neg')
    }

    const { error } = await supabase.rpc('create_square_story', {
      p_image_path: path,
      p_caption: storyCaption.trim().slice(0, 280) || null,
    })
    if (error) {
      await supabase.storage.from('square-stories').remove([path])
      setStoryBusy(false)
      return notify(error.message, 'neg')
    }

    setStoryBusy(false)
    setShowStoryComposer(false)
    setStoryCaption('')
    pickStoryImage(null)
    notify('Posted in Aura Square for 12 hours', 'pos')
    await load()
  }

  const castStoryVote = async (story: SquareStory, value: number) => {
    if (story.user_id === profile.id || storyVotingId) return
    if (![5, 1, 0, -1, -5].includes(value)) return
    setStoryVotingId(story.id)
    const { data, error } = await supabase.rpc('cast_square_story_vote', {
      p_story_id: story.id,
      p_value: value,
    })
    setStoryVotingId(null)
    if (error) return notify(error.message, 'neg')

    setStoryVotes(old => ({ ...old, [story.id]: value }))
    if (data && typeof data === 'object' && 'story_aura' in data) {
      const storyAura = Number((data as any).story_aura)
      setStories(old => old.map(s => s.id === story.id ? { ...s, aura: storyAura } : s))
      setOpenStory(old => old?.id === story.id ? { ...old, aura: storyAura } : old)
    }
    notify(`Square vote set to ${value > 0 ? '+' : ''}${value}`, 'pos')
  }

  const giveChristmasGift = async () => {
    const amount = Number(giftAmount)
    if (!giftRecipientId) return notify('Choose who gets the gift', 'neg')
    if (!Number.isInteger(amount) || amount <= 0) return notify('Christmas gifts must be a positive whole number of Aura', 'neg')
    if (amount > maxChristmasGift) return notify('You do not have enough Aura for that gift', 'neg')
    if (giftBusy) return

    setGiftBusy(true)
    const { data, error } = await supabase.rpc('give_christmas_aura', {
      p_recipient_id: giftRecipientId,
      p_amount: amount,
    })
    setGiftBusy(false)

    if (error) return notify(error.message, 'neg')

    setGiftRecipientId('')
    setGiftAmount('')
    await loadChristmasGifts()
    const recipient = (data as any)?.recipient_username || profiles.find(p => p.id === giftRecipientId)?.username || 'them'
    notify(`Wrapped ${amount} Aura for ${recipient}`, 'pos')
  }

  const openChristmasGift = async (gift: ChristmasGift) => {
    if (giftBusy || gift.opened_at) return
    setGiftBusy(true)
    const { data, error } = await supabase.rpc('open_christmas_aura_gift', { p_gift_id: gift.id })
    setGiftBusy(false)
    if (error) return notify(error.message, 'neg')

    const result = data as any
    setOpenedGift({
      amount: Number(result?.amount || 0),
      sender_username: String(result?.sender_username || gift.sender_username || 'an Aura citizen'),
    })
    await loadChristmasGifts()
  }

  const voteOneAura = async (targetId: string) => {
    if (!onVote || targetId === profile.id || votingId) return
    setVotingId(targetId)
    try {
      await onVote(targetId, 1)
    } finally {
      setVotingId(null)
    }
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
        @keyframes auraHop227 {
          0%,100%{transform:translateY(0) rotate(-1.4deg)}
          25%{transform:translateY(-3px) rotate(.8deg)}
          50%{transform:translateY(-7px) rotate(1.3deg)}
          75%{transform:translateY(-2px) rotate(-.4deg)}
        }
        @keyframes auraTalk227 { 0%,100%{transform:translate(-50%,0)} 50%{transform:translate(-50%,-2px)} }
        @keyframes auraFloat228 { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-9px)} }
        @keyframes auraSparkle228 { 0%,100%{opacity:.25;transform:translateY(5px) scale(.7)} 50%{opacity:1;transform:translateY(-4px) scale(1)} }
        @keyframes auraFire228 { 0%,100%{opacity:.55;transform:translateY(3px) scale(.8)} 50%{opacity:1;transform:translateY(-5px) scale(1.1)} }
        @media(max-width:620px){
          .aura-custom-grid-227{grid-template-columns:1fr!important}
          .aura-draw-canvas-227{width:min(100%,390px)!important}
        }
      `}</style>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        <div style={{ flex: 1, minWidth: 190 }}>
          <div style={{ fontSize: 20, fontWeight: 800 }}>Aura Square</div>
          <div style={{ fontSize: 11, color: '#777', marginTop: 2 }}>Customize to become a citizen, then tap the plaza to move your Aura around.</div>
        </div>
        {christmasGiftSeasonVisible && <button onClick={() => { setShowGiftPanel(true); setMode('square') }} style={{ position: 'relative', padding: '8px 11px', borderRadius: 9, border: '1px solid #c2413a', background: '#2a1717', color: '#ffb4ac', fontWeight: 800, cursor: 'pointer' }}>
          🎁 Christmas Gifts
          {christmasGiftCount > 0 && <span style={{ position: 'absolute', top: -6, right: -6, minWidth: 18, height: 18, borderRadius: 99, background: '#ef4444', color: '#fff', border: '2px solid #0d0d0d', fontSize: 9, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{christmasGiftCount}</span>}
        </button>}
        {hasCitizen && <button onClick={() => { setShowStoryComposer(true); setMode('square') }} style={{ padding: '8px 11px', borderRadius: 9, border: '1px solid #eab308', background: myStory ? '#3c3215' : '#1d1a10', color: '#f5cf55', fontWeight: 800, cursor: 'pointer' }}>{myStory ? 'Replace Square Post' : 'Post in Square'}</button>}
        <button onClick={startCustomize} style={{ padding: '8px 11px', borderRadius: 9, border: '1px solid #3b82f6', background: mode === 'customize' ? '#1e3a5f' : '#161616', color: '#8ab8ff', fontWeight: 700, cursor: 'pointer' }}>Customize</button>
        <button onClick={() => setMode(mode === 'letters' ? 'square' : 'letters')} style={{ position: 'relative', padding: '8px 11px', borderRadius: 9, border: '1px solid #444', background: mode === 'letters' ? '#242424' : '#161616', color: '#ddd', fontWeight: 700, cursor: 'pointer' }}>
          Letters
          {unread.length > 0 && <span style={{ position: 'absolute', top: -6, right: -6, minWidth: 18, height: 18, borderRadius: 99, background: '#ef4444', color: '#fff', border: '2px solid #0d0d0d', fontSize: 9, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{unread.length}</span>}
        </button>
      </div>

      <AuraTownFeatures
        panel={townPanel}
        setPanel={panel=>{setTownPanel(panel);if(panel==='quests'){setMode('square');void loadExtras()}}}
        profile={profile}
        profiles={profiles}
        friendships={friendships}
        citizen={citizenMap.get(profile.id) || null}
        hunt={hunt}
        onRefreshHunt={()=>void loadExtras()}
        onOpenWord={()=>{setMode('square');setExtraPanel('word')}}
        onRefresh={load}
        notify={notify}
      />

      {extraPanel==='word'&&<AuraWordQuest onClose={()=>setExtraPanel(null)}/>}
      {extraPanel==='pets'&&!petsReady&&<SquarePanel title="🐾 My pets" onClose={()=>setExtraPanel(null)}>{petsLoadError?<button onClick={()=>void loadPets()}>Could not load pets · Retry</button>:'Loading pets…'}</SquarePanel>}
      {extraPanel==='pets'&&petsReady&&<PetPanel pets={petMap.get(profile.id)||[]} hasCitizen={hasCitizen} balance={Number(profile.aura)||0} onClose={()=>setExtraPanel(null)} onRefresh={loadPets} notify={notify}/>}
      {petVisitor&&!petsReady&&<SquarePanel title={petVisitor.username+'’s pets'} onClose={()=>setPetVisitorId(null)}>{petsLoadError?<button onClick={()=>void loadPets()}>Could not load pets · Retry</button>:'Loading pets…'}</SquarePanel>}
      {petVisitor&&petsReady&&<PetVisitPanel key={petVisitor.id} username={petVisitor.username} pets={(petMap.get(petVisitor.id)||[]).filter(p=>p.is_visible)} onClose={()=>setPetVisitorId(null)} onRefresh={loadPets}/>}

      {mode === 'square' && (
        <div ref={squareRef} onPointerDown={moveMe} style={{
          position: 'relative', height: 690, overflow: 'hidden', borderRadius: 20, border: '1px solid #3b3b3b',
          background: '#9fba85',
          cursor: 'crosshair', userSelect: 'none',
        }}>
          <TownBackdrop giftCount={christmasGiftCount} />
          {hasCitizen&&hunt&&[{left:9,top:29},{left:87,top:44},{left:49,top:88}].map((pos,i)=>!hunt.mine.includes(i+1)&&<button type="button" key={i} aria-label={'Collect hunt star '+(i+1)} onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();void collectHunt(i+1)}} disabled={collecting} style={{position:'absolute',left:pos.left+'%',top:pos.top+'%',transform:'translate(-50%,-50%)',zIndex:170,border:'1px solid #ecd482',borderRadius:99,background:'#ffeb9877',boxShadow:'0 0 15px #f5c443',fontSize:20,width:34,height:34,cursor:'pointer'}}>⭐</button>)}

          <button
            onPointerDown={e => e.stopPropagation()}
            onClick={e => { e.stopPropagation(); setTownPanel('shop') }}
            style={{ position: 'absolute', right: '5%', top: '27%', zIndex: 14, padding: '4px 7px', borderRadius: 7, border: '1px solid #6d5530', background: 'rgba(255,244,214,.88)', color: '#5a431c', fontSize: 8, fontWeight: 900, cursor: 'pointer', boxShadow: '0 2px 5px rgba(0,0,0,.16)' }}>
            🛍 Enter Aura Shop
          </button>
          {christmasGiftSeasonVisible && <button
            onPointerDown={e => e.stopPropagation()}
            onClick={e => { e.stopPropagation(); setShowGiftPanel(true) }}
            style={{ position: 'absolute', left: '5%', bottom: 6, zIndex: 180, maxWidth: 145, padding: '6px 9px', borderRadius: 10, border: '2px solid #f3d28b', background: 'rgba(49,77,48,.94)', color: '#fff4cf', boxShadow: '0 4px 10px rgba(0,0,0,.22)', fontSize: 9, fontWeight: 900, cursor: 'pointer' }}>
            🎁 {christmasGiftCount > 0 ? `${christmasGiftCount} gift${christmasGiftCount === 1 ? '' : 's'} for you` : giftState?.can_gift ? 'Put a gift under the tree' : 'Christmas gifts'}
          </button>}
          <div style={{ position: 'absolute', left: 12, top: 12, zIndex: 12, padding: '5px 8px', borderRadius: 9, background: 'rgba(255,255,255,.78)', color: '#394333', fontSize: 9, fontWeight: 800 }}>{squareOnlineCount} here now · {squareProfiles.length} citizens · {activeStories.filter(s => citizenMap.has(s.user_id)).length} square posts</div>
          {!hasCitizen && <div onPointerDown={e => e.stopPropagation()} style={{ position: 'absolute', left: '50%', top: '55%', transform: 'translate(-50%,-50%)', zIndex: 230, width: 'min(88%,360px)', padding: 18, borderRadius: 17, background: 'rgba(15,15,15,.94)', border: '1px solid #555', color: '#eee', textAlign: 'center', boxShadow: '0 18px 45px rgba(0,0,0,.42)' }}>
            <div style={{ fontSize: 26, marginBottom: 6 }}>✏️</div>
            <div style={{ fontWeight: 900, fontSize: 17 }}>Create your Aura to enter the Square</div>
            <div style={{ color: '#888', fontSize: 10, lineHeight: 1.45, marginTop: 6 }}>Only people who customize a citizen appear here now. This keeps inactive/default stickmen from crowding Aura Town Square.</div>
            <button onClick={startCustomize} style={{ marginTop: 12, padding: '9px 14px', borderRadius: 10, border: 0, background: '#3b82f6', color: '#fff', fontWeight: 900, cursor: 'pointer' }}>Customize my Aura</button>
          </div>}
          {squareProfiles.map((p, i) => {
            const pos = positions[p.id] || spreadPosition(p.id, i, squareProfiles.length)
            const citizen = citizenMap.get(p.id), t = tier(Number(p.aura))
            const companions=(petMap.get(p.id)||[]).filter(pet=>pet.is_visible)
            const cosmetics = citizen?.cosmetics || {}
            const friendStreak = friendStreakById.get(p.id)
            const story = storyMap.get(p.id)
            const sayings = citizen?.phrases || [], saying = !story && sayings.length ? sayings[(speechTick + i) % sayings.length] : ''
            return (
              <button key={p.id} onPointerDown={e => e.stopPropagation()} onClick={() => setSelectedId(p.id)} style={{
                position: 'absolute', left: `${pos.x}%`, top: `${pos.y}%`, transform: 'translate(-50%,-50%)',
                transition: 'left 2.15s cubic-bezier(.22,.75,.3,1),top 2.15s cubic-bezier(.22,.75,.3,1)', background: 'transparent', border: 0, padding: 0, cursor: 'pointer', zIndex: Math.round(pos.y),
              }}>
                {story && <div
                  onPointerDown={e => e.stopPropagation()}
                  onClick={e => { e.stopPropagation(); setOpenStory(story) }}
                  title={`Open ${p.username}'s 12-hour Square post`}
                  style={{ position: 'absolute', left: '50%', bottom: '100%', width: 48, height: 48, marginBottom: 6, transform: 'translateX(-50%)', padding: 3, borderRadius: 14, background: '#fff', border: '3px solid #f5c542', boxShadow: '0 5px 13px rgba(0,0,0,.28)', overflow: 'hidden', zIndex: 15, cursor: 'pointer' }}>
                  {storyUrls[story.id]
                    ? <img src={storyUrls[story.id]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 9, display: 'block' }} />
                    : <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 9, background: '#efe6c9', color: '#8a6d20', fontSize: 19 }}>▧</div>}
                  <span style={{ position: 'absolute', right: 1, bottom: 1, minWidth: 16, height: 16, borderRadius: 99, background: '#111', color: '#fff', fontSize: 7, fontWeight: 900, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 3px' }}>12h</span>
                </div>}
                {saying && <div style={{ position: 'absolute', left: '50%', bottom: '100%', width: 145, marginBottom: 4, transform: 'translateX(-50%)', padding: '6px 8px', borderRadius: '10px 10px 10px 3px', background: cosmetics.bubble === 'bubble_blue' ? 'rgba(219,234,254,.97)' : 'rgba(255,255,255,.94)', border: cosmetics.bubble === 'bubble_blue' ? '1px solid #60a5fa' : '1px solid rgba(0,0,0,.14)', color: cosmetics.bubble === 'bubble_blue' ? '#153e75' : '#222', fontSize: 9, overflowWrap: 'anywhere', animation: 'auraTalk227 2.4s ease-in-out infinite' }}>{saying}</div>}
                <div style={{ position: 'relative', transform: `scale(${t.scale})`, transformOrigin: 'bottom center', animation: cosmetics.walk === 'walk_float' ? `auraFloat228 ${1.7 + (i % 4) * .12}s ease-in-out infinite` : `auraHop227 ${1.35 + (i % 6) * .1}s ease-in-out infinite` }}>
                  {cosmetics.trail === 'trail_sparkle' && <div style={{ position: 'absolute', left: -14, right: -14, bottom: 5, height: 25, pointerEvents: 'none' }}>{['✦','·','✧','✦'].map((s,n) => <span key={n} style={{ position: 'absolute', left: `${n * 28}%`, bottom: n % 2 ? 0 : 8, color: '#facc15', fontSize: 12, animation: `auraSparkle228 ${1 + n * .12}s ease-in-out infinite` }}>{s}</span>)}</div>}
                  {cosmetics.trail === 'trail_fire' && <div style={{ position: 'absolute', left: 4, right: 4, bottom: -2, display: 'flex', justifyContent: 'space-around', pointerEvents: 'none' }}>{['🔥','🔥','🔥'].map((s,n) => <span key={n} style={{ fontSize: 12, animation: `auraFire228 ${.8 + n * .11}s ease-in-out infinite` }}>{s}</span>)}</div>}
                  <div style={{ position: 'absolute', inset: '26% 10% 2%', borderRadius: '50%', boxShadow: `0 0 14px 3px ${t.glow}66` }} />
                  <AuraBody drawing={citizen?.drawing || []} size={58} clown={t.clown} cosmetics={cosmetics} />
                  {companions.length>0&&<span title={companions.map(pet=>pet.name).join(', ')} aria-label={companions.map(pet=>pet.name+' the '+pet.pet_type).join(', ')} style={{position:'absolute',right:-27,bottom:1,width:40,display:'flex',justifyContent:'center',flexWrap:'wrap',lineHeight:1,fontSize:companions.length===1?19:15,filter:'drop-shadow(0 2px 2px #0005)',pointerEvents:'none'}}>{companions.map(pet=><span key={pet.id}>{PETS[pet.pet_type]}</span>)}</span>}
                  {online.has(p.id) && <span style={{ position: 'absolute', top: 2, right: 2, width: 9, height: 9, borderRadius: '50%', background: '#22c55e', border: '2px solid #fff' }} />}
                  {t.icon && <span style={{ position: 'absolute', top: -13, left: '50%', transform: 'translateX(-50%)', fontSize: 17 }}>{t.icon}</span>}
                </div>
                <div style={{ marginTop: -5, padding: '2px 5px', borderRadius: 7, ...nameplateStyle(cosmetics), boxShadow: '0 1px 4px rgba(0,0,0,.14)' }}>
                  <div style={{ maxWidth: 104, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 9, fontWeight: 900, color: 'inherit' }}>{p.username} {friendStreak ? streakBadge(friendStreak.streak_count) : ''}</div>
                  <div style={{ fontSize: 8, fontWeight: 800, color: Number(p.aura) >= 0 ? '#245fb0' : '#b52c2c' }}>{fmtAura(Number(p.aura))} aura</div>
                </div>
              </button>
            )
          })}
          {delivery && <div style={{
            position: 'absolute', left: `${delivery.moving ? delivery.to.x : delivery.from.x}%`, top: `${delivery.moving ? delivery.to.y : delivery.from.y}%`,
            transform: 'translate(-50%,-50%)', transition: 'left 1.5s cubic-bezier(.2,.8,.2,1),top 1.5s cubic-bezier(.2,.8,.2,1)', zIndex: 190, pointerEvents: 'none',
          }}><div style={{ position: 'relative', animation: 'auraHop227 .55s ease-in-out infinite' }}><AuraBody drawing={citizenMap.get(profile.id)?.drawing || []} size={43} clown={Number(profile.aura) < 0} cosmetics={citizenMap.get(profile.id)?.cosmetics || {}} /><span style={{ position: 'absolute', right: -10, top: 34, fontSize: 21 }}>✉️</span></div></div>}
          {selected && <div onPointerDown={e => e.stopPropagation()} style={{ position: 'absolute', left: 12, right: 12, bottom: 12, zIndex: 220, padding: 12, borderRadius: 15, background: 'rgba(17,17,17,.96)', border: '1px solid #444', color: '#eee', boxShadow: '0 12px 30px rgba(0,0,0,.35)' }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <div style={{ width: 44, height: 60, borderRadius: 9, background: '#d9d2bc', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><AuraBody drawing={citizenMap.get(selected.id)?.drawing || []} size={32} clown={Number(selected.aura) < 0} cosmetics={citizenMap.get(selected.id)?.cosmetics || {}} /></div>
              <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 800, fontSize: 14 }}>{selected.username} {tier(Number(selected.aura)).icon}</div><div style={{ fontSize: 10, color: '#999' }}>{fmtAura(Number(selected.aura))} aura · {tier(Number(selected.aura)).label}</div>{selectedStreak && <div style={{ fontSize: 9, color: '#f0b84d', marginTop: 3 }}>{streakBadge(selectedStreak.streak_count)} {selectedStreak.streak_count}-day friend streak · best {selectedStreak.best_streak}</div>}</div>
              <button onClick={() => setSelectedId(null)} style={{ border: 0, background: 'transparent', color: '#aaa', fontSize: 20, cursor: 'pointer' }}>×</button>
            </div>
            {selected.id !== profile.id && <div style={{ display: 'flex', gap: 7, marginTop: 9, flexWrap: 'wrap' }}>
              <button
                onClick={() => voteOneAura(selected.id)}
                disabled={!onVote || votingId === selected.id}
                style={{ flex: 1, minWidth: 96, padding: '7px 9px', borderRadius: 8, border: profileVotes[selected.id] === 1 ? '1px solid #3b82f6' : '1px solid #36506f', background: profileVotes[selected.id] === 1 ? '#19345c' : '#142235', color: '#8ab8ff', fontWeight: 800, cursor: !onVote || votingId === selected.id ? 'default' : 'pointer' }}>
                {votingId === selected.id ? 'Voting...' : profileVotes[selected.id] === 1 ? '✓ +1 Aura' : '+1 Aura'}
              </button>
              {friendIds.has(selected.id) && <button onClick={() => beginLetter(selected.id)} style={{ flex: 1, minWidth: 105, padding: '7px 9px', borderRadius: 8, border: 0, background: '#3b82f6', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Deliver letter</button>}
              <button onClick={() => onOpenProfile?.(selected)} style={{ flex: 1, minWidth: 96, padding: '7px 9px', borderRadius: 8, border: '1px solid #444', background: 'transparent', color: '#bbb', fontWeight: 700, cursor: 'pointer' }}>View profile</button>
            </div>}
            <button onClick={()=>{if(selected.id===profile.id)setExtraPanel('pets');else setPetVisitorId(selected.id)}} style={{width:'100%',marginTop:8,padding:'8px 10px',borderRadius:8,border:'1px solid #68805a',background:'#202e1e',color:'#c9eab9',fontWeight:800,cursor:'pointer'}}>{selected.id===profile.id?'🐾 My pets':'🐾 View & vote on pets'} ({(petMap.get(selected.id)||[]).filter(p=>selected.id===profile.id||p.is_visible).length})</button>
            <button onClick={() => setTrophyPlayer({ id: selected.id, username: selected.username })} style={{ width: '100%', marginTop: 8, padding: '9px 12px', borderRadius: 8, border: '1px solid #806335', background: '#30261a', color: '#f8d477', fontWeight: 800, cursor: 'pointer' }}>🏆 Trophy Case</button>
            {selected.id!==profile.id&&<button onClick={()=>setTrophyPlayer({id:profile.id,username:profile.username,rivalry:true})} style={{width:'100%',marginTop:6,padding:'8px 10px',borderRadius:8,border:'1px solid #775c8c',background:'#2d2137',color:'#e0c1f8',fontWeight:800,cursor:'pointer'}}>⚔️ Your rivalry with {selected.username}</button>}
            {selected.id !== profile.id && !friendIds.has(selected.id) && <div style={{ marginTop: 7, fontSize: 9, color: '#777' }}>Become friends to exchange letters.</div>}
          </div>}
        </div>
      )}

      {trophyPlayer && <AuraTrophyCase key={trophyPlayer.id} playerId={trophyPlayer.id} username={trophyPlayer.username} initialRivalId={trophyPlayer.rivalry?selected?.id:undefined} initialRivalName={trophyPlayer.rivalry?selected?.username:undefined} onClose={() => setTrophyPlayer(null)} />}

      {showGiftPanel && <div onClick={() => !giftBusy && setShowGiftPanel(false)} style={{ position: 'fixed', inset: 0, zIndex: 535, background: 'rgba(0,0,0,.86)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 500, maxHeight: '92vh', overflowY: 'auto', borderRadius: 18, background: '#142017', border: '1px solid #496345', color: '#f4f0df', padding: 16, boxShadow: '0 24px 70px rgba(0,0,0,.65)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 12 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 19, fontWeight: 900 }}>🎄 Aura Gifts</div>
              <div style={{ fontSize: 10, color: '#a7b6a1', marginTop: 3, lineHeight: 1.45 }}>Wrap positive Aura for another citizen. The Aura leaves your balance now, but the amount stays hidden from them until they open it on Christmas Day.</div>
            </div>
            <button onClick={() => setShowGiftPanel(false)} disabled={giftBusy} style={{ border: 0, background: 'transparent', color: '#9aa995', fontSize: 22, cursor: 'pointer' }}>×</button>
          </div>

          {openedGift && <div style={{ marginBottom: 13, padding: 16, borderRadius: 14, textAlign: 'center', background: '#f6ead0', color: '#3e3022', border: '2px solid #d2ab56' }}>
            <div style={{ fontSize: 32 }}>🎁</div>
            <div style={{ fontWeight: 900, fontSize: 18, marginTop: 4 }}>You opened {fmtAura(openedGift.amount)} Aura!</div>
            <div style={{ fontSize: 11, marginTop: 4 }}>From {openedGift.sender_username}</div>
            <button onClick={() => setOpenedGift(null)} style={{ marginTop: 10, padding: '6px 12px', borderRadius: 8, border: 0, background: '#315b49', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>Put wrapping away</button>
          </div>}

          {giftState?.can_gift && <div style={{ padding: 13, borderRadius: 14, background: '#1b2b1f', border: '1px solid #38563c', marginBottom: 13 }}>
            <div style={{ fontSize: 13, fontWeight: 900, marginBottom: 8 }}>Put a gift under the tree</div>
            <select value={giftRecipientId} onChange={e => setGiftRecipientId(e.target.value)} style={{ width: '100%', padding: '9px 10px', borderRadius: 9, border: '1px solid #526d52', background: '#101a12', color: '#f0f0e8', fontSize: 14 }}>
              <option value="">Choose a citizen...</option>
              {giftableProfiles.map(p => <option key={p.id} value={p.id}>{p.username}</option>)}
            </select>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
              <input type="number" min="1" max={Math.max(1, maxChristmasGift)} step="1" inputMode="numeric" value={giftAmount}
                onChange={e => setGiftAmount(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="Aura amount"
                style={{ flex: 1, minWidth: 0, padding: '9px 10px', borderRadius: 9, border: '1px solid #526d52', background: '#101a12', color: '#fff', fontSize: 16 }} />
              <button onClick={giveChristmasGift} disabled={giftBusy || !giftRecipientId || !giftAmount || Number(giftAmount) <= 0 || Number(giftAmount) > maxChristmasGift}
                style={{ padding: '9px 12px', borderRadius: 9, border: 0, background: giftRecipientId && Number(giftAmount) > 0 && Number(giftAmount) <= maxChristmasGift ? '#b91c1c' : '#493636', color: '#fff', fontWeight: 900, cursor: giftBusy ? 'default' : 'pointer' }}>{giftBusy ? 'Wrapping...' : 'Wrap Gift'}</button>
            </div>
            <div style={{ marginTop: 6, fontSize: 9, color: '#84907f' }}>Available to gift: {Math.max(0, maxChristmasGift).toLocaleString()} Aura · You can give one wrapped gift to each citizen this Christmas. Zero and negative gifts are blocked.</div>
          </div>}

          {!giftState?.can_gift && giftState?.can_open && <div style={{ padding: 10, borderRadius: 11, background: '#30280f', border: '1px solid #6d5c24', color: '#efd680', fontSize: 11, marginBottom: 12, textAlign: 'center' }}>It’s Christmas. New gifts are closed, but your wrapped gifts can be opened now.</div>}

          <div style={{ marginBottom: 13 }}>
            <div style={{ fontSize: 13, fontWeight: 900, marginBottom: 7 }}>Under the tree for you</div>
            {!giftState?.received.length && <div style={{ padding: 14, borderRadius: 10, background: '#172119', color: '#778374', fontSize: 10, textAlign: 'center' }}>No gifts under the tree for you yet.</div>}
            {giftState?.received.map(gift => <div key={gift.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 9px', borderBottom: '1px solid #2e412f' }}>
              <div style={{ width: 42, height: 36, borderRadius: 7, background: gift.opened_at ? '#6b5b35' : '#b91c1c', border: '2px solid #e8cf83', position: 'relative', flex: '0 0 auto' }}>
                <span style={{ position: 'absolute', left: '45%', top: 0, bottom: 0, width: 4, background: '#f3d36c' }} />
                <span style={{ position: 'absolute', left: 0, right: 0, top: '42%', height: 4, background: '#f3d36c' }} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 800 }}>From {gift.sender_username || 'an Aura citizen'}</div>
                <div style={{ fontSize: 9, color: '#899588', marginTop: 2 }}>
                  {gift.opened_at ? `Opened · ${fmtAura(Number(gift.amount || 0))} Aura` : gift.can_open ? 'Ready to open' : 'Wrapped · amount hidden until Christmas Day'}
                </div>
              </div>
              {!gift.opened_at && gift.can_open && <button onClick={() => openChristmasGift(gift)} disabled={giftBusy} style={{ padding: '7px 9px', borderRadius: 8, border: '1px solid #d1aa4b', background: '#4b3b10', color: '#ffe89b', fontWeight: 900, cursor: 'pointer' }}>Open</button>}
            </div>)}
          </div>

          {!!giftState?.sent.length && <div>
            <div style={{ fontSize: 13, fontWeight: 900, marginBottom: 7 }}>Gifts you wrapped</div>
            {giftState.sent.map(gift => <div key={gift.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', borderBottom: '1px solid #2e412f', fontSize: 10 }}>
              <span>🎁</span>
              <div style={{ flex: 1 }}>To <strong>{gift.recipient_username}</strong></div>
              <div style={{ color: '#e8d18f', fontWeight: 800 }}>{fmtAura(Number(gift.amount || 0))}</div>
              <div style={{ color: gift.opened_at ? '#76b77d' : '#8e998b' }}>{gift.opened_at ? 'Opened' : 'Wrapped'}</div>
            </div>)}
          </div>}
        </div>
      </div>}

      {showStoryComposer && <div onClick={() => !storyBusy && setShowStoryComposer(false)} style={{ position: 'fixed', inset: 0, zIndex: 520, background: 'rgba(0,0,0,.82)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 18 }}>
        <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 450, borderRadius: 18, background: '#151515', border: '1px solid #3c3c3c', padding: 16, boxShadow: '0 22px 70px rgba(0,0,0,.58)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 18, fontWeight: 900 }}>Post in Aura Square</div>
              <div style={{ fontSize: 10, color: '#777', marginTop: 2 }}>Your picture appears above your Aura for exactly 12 hours and replaces your speech bubble while active.</div>
            </div>
            <button onClick={() => setShowStoryComposer(false)} disabled={storyBusy} style={{ border: 0, background: 'transparent', color: '#888', fontSize: 22, cursor: 'pointer' }}>×</button>
          </div>

          <input ref={storyInputRef} type="file" accept="image/*" hidden onChange={e => pickStoryImage(e.target.files?.[0] || null)} />
          <button onClick={() => storyInputRef.current?.click()} style={{ width: '100%', minHeight: 210, borderRadius: 14, border: '1px dashed #666', background: '#202020', overflow: 'hidden', padding: 0, cursor: 'pointer', color: '#aaa' }}>
            {storyPreview
              ? <img src={storyPreview} alt="Square post preview" style={{ width: '100%', maxHeight: 340, objectFit: 'contain', display: 'block', background: '#0d0d0d' }} />
              : <div style={{ padding: 45 }}><div style={{ fontSize: 32, marginBottom: 8 }}>▧</div><div style={{ fontWeight: 800 }}>Choose a picture</div><div style={{ fontSize: 10, color: '#666', marginTop: 4 }}>Tap to pick from your photos</div></div>}
          </button>

          <textarea value={storyCaption} onChange={e => setStoryCaption(e.target.value)} maxLength={280} rows={3} placeholder="Optional caption..." style={{ width: '100%', marginTop: 10, padding: 10, resize: 'vertical', borderRadius: 10, border: '1px solid #3b3b3b', background: '#202020', color: '#eee', fontSize: 16, fontFamily: 'inherit', outline: 'none' }} />
          <div style={{ textAlign: 'right', color: '#555', fontSize: 8 }}>{storyCaption.length}/280</div>
          <button onClick={postSquareStory} disabled={storyBusy || !storyFile} style={{ width: '100%', marginTop: 8, padding: '10px 12px', borderRadius: 10, border: 0, background: storyFile ? '#e5b62f' : '#4e452d', color: storyFile ? '#15120a' : '#8b8168', fontWeight: 900, cursor: storyBusy || !storyFile ? 'default' : 'pointer' }}>{storyBusy ? 'Posting...' : myStory ? 'Replace my 12-hour post' : 'Post for 12 hours'}</button>
        </div>
      </div>}

      {openStory && <div onClick={() => setOpenStory(null)} style={{ position: 'fixed', inset: 0, zIndex: 515, background: 'rgba(0,0,0,.9)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 470, maxHeight: '92vh', overflowY: 'auto', borderRadius: 18, background: '#111', border: '1px solid #353535', color: '#eee', boxShadow: '0 20px 70px rgba(0,0,0,.6)' }}>
          <div style={{ padding: '11px 13px', display: 'flex', alignItems: 'center', gap: 9 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 900 }}>{openStoryOwner?.username || 'Aura citizen'} · Square Post</div>
              <div style={{ fontSize: 9, color: '#777', marginTop: 2 }}>{storyTimeLeft(openStory.expires_at, storyNow)} · {fmtAura(Number(openStory.aura))} story aura</div>
            </div>
            <button onClick={() => setOpenStory(null)} style={{ border: 0, background: 'transparent', color: '#888', fontSize: 22, cursor: 'pointer' }}>×</button>
          </div>
          <div style={{ background: '#050505', minHeight: 230, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {storyUrls[openStory.id]
              ? <img src={storyUrls[openStory.id]} alt={`${openStoryOwner?.username || 'Aura'} Square post`} style={{ width: '100%', maxHeight: '62vh', objectFit: 'contain', display: 'block' }} />
              : <div style={{ padding: 70, color: '#777' }}>Story image is refreshing...</div>}
          </div>
          {openStory.caption && <div style={{ padding: '12px 14px 3px', fontSize: 14, lineHeight: 1.45, overflowWrap: 'anywhere' }}>{openStory.caption}</div>}
          <div style={{ padding: 14 }}>
            {openStory.user_id === profile.id
              ? <div style={{ padding: '9px 10px', borderRadius: 10, background: '#1b1b1b', color: '#888', fontSize: 10, textAlign: 'center' }}>This is your Square post. Other citizens can vote on it until it expires.</div>
              : <>
                <div style={{ fontSize: 10, color: '#777', marginBottom: 7, textAlign: 'center' }}>Vote Aura on this Square post</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 6 }}>
                  {[5, 1, 0, -1, -5].map(value => {
                    const active = storyVotes[openStory.id] === value
                    return <button key={value} onClick={() => castStoryVote(openStory, value)} disabled={storyVotingId === openStory.id} style={{ padding: '9px 3px', borderRadius: 9, border: `1px solid ${active ? '#eab308' : '#3d3d3d'}`, background: active ? '#3d3212' : '#1b1b1b', color: value > 0 ? '#7db5ff' : value < 0 ? '#ff8c8c' : '#ddd', fontSize: 12, fontWeight: 900, cursor: storyVotingId === openStory.id ? 'default' : 'pointer' }}>{value > 0 ? '+' : ''}{value}</button>
                  })}
                </div>
              </>}
          </div>
        </div>
      </div>}

      {mode === 'customize' && <div style={{ background: '#161616', border: '1px solid #333', borderRadius: 18, padding: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ fontSize: 18, fontWeight: 800 }}>Customize your Aura</div>
          <button type="button" onClick={()=>setExtraPanel('pets')} style={{padding:'8px 11px',borderRadius:9,border:'1px solid #68805a',background:'#202e1e',color:'#c9eab9',fontWeight:800,cursor:'pointer'}}>🐾 Pets</button>
        </div>
        <div style={{ fontSize: 11, color: '#777', lineHeight: 1.45, margin: '3px 0 13px' }}>Draw clothes, hair, a face, a hat, or anything else directly over the black citizen.</div>
        <div className="aura-custom-grid-227" style={{ display: 'grid', gridTemplateColumns: 'minmax(270px,360px) 1fr', gap: 16 }}>
          <div>
            <div style={{ borderRadius: 14, background: '#e8e5dc', border: '1px solid #555', padding: 10, display: 'flex', justifyContent: 'center' }}>
              <svg ref={drawRef} className="aura-draw-canvas-227" viewBox="0 0 100 140"
                onPointerDown={startStroke} onPointerMove={extendStroke}
                onPointerUp={finishStroke} onPointerCancel={finishStroke} onLostPointerCapture={finishStroke}
                onContextMenu={e => e.preventDefault()}
                style={{ width: 'min(100%,340px)', height: 'auto', aspectRatio: '5 / 7', touchAction: 'none', overscrollBehavior: 'contain', userSelect: 'none', WebkitUserSelect: 'none', cursor: 'crosshair', display: 'block' }}>
                <circle cx="50" cy="20" r="16" fill="#080808" /><rect x="35" y="36" width="30" height="58" rx="14" fill="#080808" />
                <line x1="35" y1="48" x2="20" y2="86" stroke="#080808" strokeWidth="12" strokeLinecap="round" /><line x1="65" y1="48" x2="80" y2="86" stroke="#080808" strokeWidth="12" strokeLinecap="round" />
                <line x1="43" y1="88" x2="38" y2="130" stroke="#080808" strokeWidth="13" strokeLinecap="round" /><line x1="57" y1="88" x2="62" y2="130" stroke="#080808" strokeWidth="13" strokeLinecap="round" />
                {drawing.map((s, i) => <path key={i} d={completedStrokePath(s.points)} fill="none" stroke={s.color} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" />)}
                <path ref={activePathRef} d="" fill="none" stroke={brushColor} strokeWidth={brushWidth} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
                {Number(profile.aura) < 0 && <ClownFace />}
              </svg>
            </div>
            <div style={{ marginTop: 9, padding: 10, borderRadius: 12, background: '#202020', border: '1px solid #333' }}>
              <div style={{ display: 'flex', gap: 9, alignItems: 'center', flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 10, color: '#aaa', fontWeight: 700 }}>
                  Color
                  <input aria-label="Brush color" type="color" value={brushColor} onChange={e => setBrushColor(e.target.value)}
                    style={{ width: 42, height: 36, padding: 2, borderRadius: 8, border: '1px solid #555', background: '#151515', cursor: 'pointer' }} />
                </label>
                <label style={{ flex: 1, minWidth: 145, display: 'flex', alignItems: 'center', gap: 8, fontSize: 10, color: '#aaa', fontWeight: 700 }}>
                  Brush {brushWidth}
                  <input aria-label="Brush size" type="range" min="2" max="12" value={brushWidth} onChange={e => setBrushWidth(Number(e.target.value))} style={{ flex: 1, minWidth: 95 }} />
                </label>
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 9 }}>
                <button onClick={() => setDrawing(d => d.slice(0, -1))} disabled={!drawing.length}
                  style={{ flex: 1, minHeight: 38, padding: '7px 10px', borderRadius: 9, border: '1px solid #4a4a4a', background: drawing.length ? '#2a2a2a' : '#1c1c1c', color: drawing.length ? '#ddd' : '#555', fontWeight: 700, cursor: drawing.length ? 'pointer' : 'default' }}>Undo last stroke</button>
                <button onClick={() => setDrawing([])} disabled={!drawing.length}
                  style={{ minHeight: 38, padding: '7px 11px', borderRadius: 9, border: '1px solid #5b2a2a', background: drawing.length ? '#281919' : '#1c1717', color: drawing.length ? '#ef9a9a' : '#614747', fontWeight: 700, cursor: drawing.length ? 'pointer' : 'default' }}>Clear</button>
              </div>
              <div style={{ marginTop: 8, fontSize: 9, color: '#666', lineHeight: 1.4 }}>Draw with your finger, mouse, or stylus. Strokes are smoothed and compressed automatically to make room for more detail.</div>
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
