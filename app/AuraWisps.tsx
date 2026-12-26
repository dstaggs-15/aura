'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { isActiveWisp, prepareWispVideo, wispRequest, Wisp } from '@/lib/wisps'
import { withAbortDeadline, withDeadline } from '@/lib/postPhotoUpload'
import type { Profile } from '@/lib/types'

const gold = '#e9b96e'
const muted = '#a3978c'
const border = '#59482f'
const button = { background: '#241e18', border: `1px solid ${border}`, borderRadius: 10, color: gold, padding: '10px 13px', fontWeight: 700, cursor: 'pointer', fontSize: 13 } as const
const panel = { background: '#171513', border: `1px solid ${border}`, borderRadius: 15, padding: 14 } as const

export function useWisps(userId?: string) {
  const [rows, setRows] = useState<Wisp[]>([])
  const [watched, setWatched] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const current = useRef(userId)
  current.current = userId
  const refresh = useCallback(async () => {
    if (!userId) return
    try {
      const [videos, views] = await Promise.all([
        withAbortDeadline(signal => supabase.from('wisps').select('id,user_id,storage_path,duration_ms,file_bytes,content_type,created_at,expires_at,starred_at').order('created_at', { ascending: false }).abortSignal(signal), 10000),
        withAbortDeadline(signal => supabase.from('wisp_views').select('wisp_id').eq('viewer_id', userId).abortSignal(signal), 10000),
      ])
      if (current.current !== userId) return
      if (videos.error || views.error) throw new Error('Could not load Wisps. Try refreshing.')
      setRows((videos.data || []) as Wisp[])
      setWatched(previous => new Set([...previous, ...(views.data || []).map(v => v.wisp_id)]))
      setError('')
    } catch (err) {
      if (current.current === userId) setError(err instanceof Error ? err.message : 'Could not load Wisps.')
    } finally { if (current.current === userId) setLoading(false) }
  }, [userId])
  useEffect(() => {
    setRows([]); setWatched(new Set()); setLoading(true)
    if (!userId) return
    void refresh()
    const renew = () => { if (!document.hidden) void refresh() }
    const channel = supabase.channel(`wisps:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wisps' }, renew).subscribe()
    const timer = setInterval(renew, 30000)
    document.addEventListener('visibilitychange', renew)
    window.addEventListener('focus', renew)
    return () => { clearInterval(timer); void supabase.removeChannel(channel); document.removeEventListener('visibilitychange', renew); window.removeEventListener('focus', renew) }
  }, [userId, refresh])
  const markViewed = useCallback(async (wisp: Wisp) => {
    if (!userId || wisp.user_id === userId || !isActiveWisp(wisp)) return
    const { error } = await withAbortDeadline(signal => supabase.from('wisp_views').upsert({ wisp_id: wisp.id, viewer_id: userId }, { onConflict: 'wisp_id,viewer_id', ignoreDuplicates: true }).abortSignal(signal), 10000)
    if (error) throw new Error('Could not mark Wisp watched. Replay it to try again.')
    if (current.current === userId) setWatched(before => new Set([...before, wisp.id]))
  }, [userId])
  return { rows, watched, loading, error, refresh, markViewed,
    unread: rows.filter(w => isActiveWisp(w) && w.user_id !== userId && !watched.has(w.id)).length }
}
export type WispState = ReturnType<typeof useWisps>

function WispPlayer({ wisp, seen, onWatch }: { wisp: Wisp; seen: boolean; onWatch: (w: Wisp) => Promise<void> }) {
  const [url, setUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const marked = useRef(false)
  const watch = async () => {
    setLoading(true); setError('')
    try {
      const remaining = Math.floor((new Date(wisp.expires_at).getTime() - Date.now()) / 1000)
      if (!wisp.starred_at && remaining <= 0) throw new Error('This Wisp has vanished.')
      const { data, error } = await withDeadline(supabase.storage.from('wisps').createSignedUrl(wisp.storage_path, wisp.starred_at ? 180 : Math.max(1, Math.min(180, remaining))), 10000, 'Could not open this Wisp. Try again.')
      if (error || !data?.signedUrl) throw new Error('Could not open this Wisp. Try again.')
      setUrl(data.signedUrl)
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not load video.') }
    finally { setLoading(false) }
  }
  return <div style={{ marginTop: 10 }}>
    {url ? <video key={url} src={url} controls autoPlay playsInline preload="metadata"
      onEnded={() => { if (!marked.current) { marked.current = true; void onWatch(wisp).catch(() => { marked.current = false; setError('Could not mark watched. Replay the Wisp to try again.') }) } }}
      onError={() => { setUrl(''); setError('Video could not play. Tap Watch to try again.') }}
      style={{ display: 'block', width: '100%', maxHeight: 430, borderRadius: 12, background: '#090807', objectFit: 'contain' }} />
      : <button onClick={watch} disabled={loading} aria-label={seen ? 'Replay Wisp' : 'Watch Wisp'}
        style={{ ...button, width: '100%', minHeight: 112, display: 'grid', placeItems: 'center', background: 'radial-gradient(ellipse at 50% 50%,#3d2c1b,#151311 80%)', fontSize: 17 }}>
        {loading ? 'Summoning…' : seen ? '▷ Replay Wisp' : '▷ Watch Wisp'}
      </button>}
    {error && <p role="alert" style={{ marginTop: 7, fontSize: 12, color: '#fca5a5' }}>{error}</p>}
  </div>
}

function WispCard({ wisp, profile, me, state, onProfile, compact = false }: { wisp: Wisp; profile?: Profile; me: string; state: WispState; onProfile?: (p: Profile) => void; compact?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const own = wisp.user_id === me
  const seen = own || state.watched.has(wisp.id)
  const remaining = Math.max(0, new Date(wisp.expires_at).getTime() - Date.now())
  const expires = remaining >= 3600000 ? `${Math.ceil(remaining / 3600000)}h left` : `${Math.max(1, Math.ceil(remaining / 60000))}m left`
  const act = async (action: 'star' | 'unstar' | 'delete') => {
    if (action === 'delete' && !window.confirm('Delete this Wisp permanently?')) return
    if (action === 'unstar' && !isActiveWisp(wisp) && !window.confirm('This Wisp is older than 24 hours. Removing its star will permanently delete it. Continue?')) return
    setBusy(true); setError('')
    try { await wispRequest({ id: wisp.id, action }); await state.refresh() }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not update Wisp.'); await state.refresh() }
    finally { setBusy(false) }
  }
  return <article style={{ ...panel, padding: compact ? 10 : 14, minWidth: 0 }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
      {profile && !compact && <button onClick={() => onProfile?.(profile)} style={{ color: '#f5e6d4', background: 'none', border: 0, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 14, textAlign: 'left', minWidth: 0 }}>
        {profile.avatar_url ? <img src={profile.avatar_url} alt="" style={{ width: 34, height: 34, objectFit: 'cover', borderRadius: '50%' }} /> : <span style={{ width: 34, height: 34, borderRadius: '50%', background: '#463626', display: 'grid', placeItems: 'center' }}>{profile.username.slice(0, 2).toUpperCase()}</span>}
        <strong style={{ overflowWrap: 'anywhere' }}>@{profile.username}</strong>
      </button>}
      <span style={{ marginLeft: compact ? 0 : 'auto', color: wisp.starred_at ? gold : muted, fontSize: 11, flexShrink: 0 }}>{wisp.starred_at ? '★ Starred' : expires}</span>
      {!seen && !compact && <span aria-label="Unwatched" style={{ width: 8, height: 8, borderRadius: 99, background: '#f87171', flexShrink: 0 }} />}
      <span style={{ color: muted, fontSize: 11, marginLeft: compact ? 'auto' : 0 }}>{Math.ceil(wisp.duration_ms / 1000)}s</span>
    </div>
    <WispPlayer wisp={wisp} seen={seen} onWatch={state.markViewed} />
    {own && <div style={{ display: 'flex', gap: 8, marginTop: 9, flexWrap: 'wrap' }}>
      <button disabled={busy} onClick={() => act(wisp.starred_at ? 'unstar' : 'star')} style={{ ...button, flex: 1, padding: '7px 9px', opacity: busy ? .5 : 1 }}>{wisp.starred_at ? '★ Remove star' : '☆ Star'}</button>
      <button disabled={busy} onClick={() => act('delete')} style={{ ...button, color: '#efaaa0', padding: '7px 9px', opacity: busy ? .5 : 1 }}>Delete</button>
    </div>}
    {error && <p role="alert" style={{ fontSize: 12, color: '#fca5a5', marginTop: 7 }}>{error}</p>}
  </article>
}

export function StarredWisps({ userId, me, state }: { userId: string; me: string; state: WispState }) {
  const stars = state.rows.filter(w => w.user_id === userId && w.starred_at)
  if (!stars.length && userId !== me) return null
  return <section style={{ margin: '14px 0 18px', minWidth: 0 }}>
    <div style={{ color: gold, fontSize: 14, fontWeight: 800, marginBottom: 9 }}>★ Starred Wisps <span style={{ color: muted, fontWeight: 400, fontSize: 11 }}>{stars.length}/2</span></div>
    {stars.length ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,140px),1fr))', gap: 8 }}>
      {stars.map(wisp => <WispCard key={wisp.id} wisp={wisp} me={me} state={state} compact />)}
    </div> : <div style={{ color: muted, fontSize: 12 }}>Star up to two of your Wisps to keep them here.</div>}
  </section>
}

export default function AuraWisps({ profile, profiles, state, onProfile }: { profile: Profile; profiles: Profile[]; state: WispState; onProfile: (p: Profile) => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [duration, setDuration] = useState(0)
  const [stage, setStage] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const busy = useRef(false)
  const requestId = useRef('')
  const prepared = useRef<File | null>(null)
  const active = state.rows.filter(w => isActiveWisp(w))
  const ownActive = active.find(w => w.user_id === profile.id && !w.starred_at)
  const ownStars = state.rows.filter(w => w.user_id === profile.id && w.starred_at).length
  const unseen = active.filter(w => w.user_id !== profile.id && !state.watched.has(w.id))
  useEffect(() => { void state.refresh() }, [state.refresh])
  useEffect(() => {
    if (!file) { setPreview(''); return }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  const choose = (picked?: File) => {
    if (!picked || busy.current) return
    if (picked.size > 100 * 1024 * 1024) { setError('Choose a smaller video (100 MB maximum before compression).'); return }
    setFile(picked); setDuration(0); setError(''); setSuccess('')
    requestId.current = crypto.randomUUID()
    prepared.current = null
  }
  const submit = async () => {
    if (!file || duration <= 0 || !Number.isFinite(duration) || busy.current || ownActive) return
    busy.current = true; setError(''); setSuccess('')
    try {
      setStage('Preparing your Wisp…')
      const video = prepared.current || await prepareWispVideo(file, duration)
      prepared.current = video
      const form = new FormData()
      form.append('id', requestId.current)
      form.append('file', video)
      setStage('Sending your Wisp…')
      await wispRequest(form)
      setFile(null); setDuration(0); prepared.current = null
      setSuccess('Your Wisp has arrived. It will vanish in 24 hours unless you star it.')
      await state.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post Wisp.')
      await state.refresh()
    } finally { busy.current = false; setStage('') }
  }
  return <div style={{ display: 'grid', gap: 13 }}>
    <header style={{ ...panel, padding: '23px 17px', background: 'radial-gradient(ellipse at 85% 0%,#4c3421 0%,#201912 43%,#171513 100%)', display: 'flex', alignItems: 'center', gap: 13 }}>
      <span aria-hidden="true" style={{ fontSize: 37, lineHeight: 1, color: gold, textShadow: '0 0 22px #f2b758' }}>✦</span>
      <div><h1 style={{ fontFamily: 'Georgia,serif', fontWeight: 500, letterSpacing: '.06em', fontSize: 30, color: '#f5d49b', lineHeight: 1.1 }}>Wisps</h1>
        <p style={{ color: '#c6b7a4', fontSize: 12, marginTop: 6 }}>Six seconds of life · Gone in 24 hours</p></div>
    </header>
    <section style={panel}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <strong style={{ fontSize: 15, color: '#f5e6d4' }}>Send a Wisp</strong>
        <span style={{ color: muted, fontSize: 11 }}>{ownActive ? '1/1 active' : '0/1 active'} · ★ {ownStars}/2</span>
      </div>
      {ownActive ? <p style={{ color: muted, fontSize: 13 }}>Your Wisp is still in the realm. Star it or delete it to post another.</p> : <>
        <label style={{ ...button, display: 'block', textAlign: 'center', cursor: stage ? 'default' : 'pointer' }}>
          {file ? 'Choose another video' : '＋ Choose a video'}
          <input type="file" accept="video/*,.mov,.mp4,.webm" disabled={!!stage} style={{ display: 'none' }} onChange={e => { choose(e.target.files?.[0]); e.currentTarget.value = '' }} />
        </label>
        {preview && <div style={{ marginTop: 10 }}>
          <video src={preview} controls playsInline preload="metadata" onLoadedMetadata={e => {
            const d = e.currentTarget.duration
            if (Number.isFinite(d) && d > 0) { setDuration(d); setError('') }
            else setError('Could not read the video duration. Choose an MP4 or MOV.')
          }} onError={() => setError('This video cannot be opened. Try another video.')} style={{ width: '100%', maxHeight: 270, borderRadius: 10, background: '#090807' }} />
          <p style={{ color: muted, fontSize: 11, margin: '7px 0' }}>{duration > 6 ? 'Only the first six seconds will be kept.' : duration ? `${duration.toFixed(1)} seconds` : 'Reading video…'}</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button disabled={!!stage} onClick={() => { setFile(null); setDuration(0); setError('') }} style={button}>Cancel</button>
            <button disabled={!!stage || duration <= 0} onClick={submit} style={{ ...button, flex: 1, background: gold, color: '#24190c', opacity: stage || duration <= 0 ? .55 : 1 }}>{stage || 'Release Wisp ✦'}</button>
          </div>
        </div>}
      </>}
      {success && <p role="status" style={{ color: '#a7f3d0', fontSize: 12, marginTop: 10 }}>{success}</p>}
      {error && <p role="alert" style={{ color: '#fca5a5', fontSize: 12, marginTop: 10 }}>{error}</p>}
    </section>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <strong style={{ fontSize: 15, color: gold }}>In the realm {unseen.length ? `· ${unseen.length} unwatched` : ''}</strong>
      <button onClick={() => state.refresh()} style={{ ...button, padding: '5px 9px', fontSize: 11 }}>Refresh</button>
    </div>
    {state.error && <div role="alert" style={{ color: '#fca5a5', fontSize: 13 }}>{state.error}</div>}
    {!active.length && <div style={{ ...panel, color: muted, textAlign: 'center', padding: 26, fontSize: 13 }}>{state.loading ? 'Looking for Wisps…' : 'The realm is quiet. Be the first to release a Wisp.'}</div>}
    {active.map(wisp => <WispCard key={wisp.id} wisp={wisp} profile={profiles.find(p => p.id === wisp.user_id) || (wisp.user_id === profile.id ? profile : undefined)} me={profile.id} state={state} onProfile={onProfile} />)}
  </div>
}
