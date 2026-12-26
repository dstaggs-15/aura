'use client'
import { useState, useEffect, useRef, memo } from 'react'
import { supabase } from '@/lib/supabase'
import { Profile, Post, Comment, LedgerEntry, Friendship, Announcement } from '@/lib/types'
import { AURA_RANKS, getAuraRank, normalizeShowcasedBadges } from '@/lib/auraRanks'
import AuraSquare from './AuraSquare'
import AuraWisps, { StarredWisps, useWisps } from './AuraWisps'
import { isOptimizedPostImage, preparePostPhoto, uploadPostPhoto, withAbortDeadline, withDeadline } from '@/lib/postPhotoUpload'

const VOTE_OPTS = [-50, -25, -10, -5, -1, 1, 5, 10, 25, 50]
const AURA_TIME_ZONE = 'America/Chicago'
const auraToday = () => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: AURA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const get = (type: string) => parts.find(p => p.type === type)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')}`
}
const fmtAura = (n: number) => (n >= 0 ? "+" : "") + n.toLocaleString()
const clownCount = (a: number) => a < -499 ? 3 : a < -99 ? 2 : a < 0 ? 1 : 0
const clownTitle = (a: number) => a <= -500 ? 'Mega Clown' : a <= -100 ? 'Big Clown' : a < 0 ? 'Clown' : null
const auraRankTitle = (a: number) => getAuraRank(a)?.label ?? null
const auraRankIcon = (a: number) => getAuraRank(a)?.icon ?? ''
const jesterId = (profiles: any[]) => [...profiles].sort((a, b) => a.aura - b.aura || new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || String(a.id).localeCompare(String(b.id)))[0]?.id || null
const isJester = (p: any, profiles: any[]) => !!p && p.id === jesterId(profiles)
const currentWeekStart = () => {
  const d = new Date()
  const diff = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - diff)
  d.setUTCHours(0, 0, 0, 0)
  return d
}
const urlBase64ToUint8Array = (value: string) => {
  const padding = '='.repeat((4 - value.length % 4) % 4)
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64)
  return Uint8Array.from([...raw].map(ch => ch.charCodeAt(0)))
}
const timeAgo = (ts: string) => {
  const mins = Math.round((Date.now() - new Date(ts).getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`
  return `${Math.round(mins / 1440)}d ago`
}

const S = {
  bg: '#0d0d0d', card: '#161616', card2: '#1e1e1e', border: '#2a2a2a', border2: '#333',
  text: '#f0f0f0', text2: '#888', text3: '#555', blue: '#3b82f6', blueDim: '#1e3a5f',
  red: '#ef4444', redDim: '#3b1515', fire: '#f97316',
}
const APP_UPDATES = [
  {
    key: 'BIG_UPDATE230_WISPS',
    title: 'BIG UPDATE 230 · Wisps',
    heading: 'Wisps have arrived',
    summary: 'Share six-second videos that vanish in 24 hours, or star two to keep.',
    intro: 'Enter Wisps, right beside Feed, and share a fleeting glimpse of your day.',
    features: [
      ['✦', 'Release a Wisp', 'Post a video up to six seconds long. Longer clips are trimmed during preparation. Wisps live in their own tab, not in the normal Feed.'],
      ['⏳', 'Vanish in 24 hours', 'Unstarred Wisps disappear after 24 hours. Their video files are automatically removed from storage.'],
      ['★', 'Keep two forever', 'Star up to two of your own Wisps to keep them on your profile. You can remove a star or delete a Wisp at any time.'],
      ['1', 'One active Wisp', 'You can keep one active unstarred Wisp at a time. Star or delete it to release another.'],
      ['🗳️', 'Vote Aura on Wisps', 'Vote on videos just like normal posts with the same Aura costs, taxes, and anti-glaze rules. Aura you earn stays with you after a Wisp vanishes.'],
      ['●', 'Unwatched Wisps', 'A dot beside Wisps signals new videos. Watch them through to the end to clear it.'],
    ],
  },
  {
    key: 'BIG_UPDATE229_1',
    title: 'BIG UPDATE 229.1',
    heading: 'A bigger, better Aura Square',
    summary: 'New games, rivalries, trophy cases, Wordle?, pets, events and post sharing.',
    intro: 'There is a lot more to do with your friends in Aura Square. Here is what is new.',
    features: [
      ['🎮', 'Three new multiplayer games', 'Challenge your friends in Four in a Row, Checkers and Fleet Hunt, a hidden-fleet strategy game.'],
      ['⚔️', 'Rivalries', 'See your head-to-head wins, losses and draws against friends across all multiplayer games.'],
      ['🏆', 'Trophy Cases', 'Tap a stickman in Aura Square to open their Trophy Case. See their overall record, win percentage, game-by-game statistics and trophies for wins.'],
      ['🔤', 'Wordle?', 'Solve the daily secret five-letter word in six guesses or fewer. A new puzzle starts every day at 5 a.m. Central time.'],
      ['20', 'Daily Wordle? prize', 'The player who solves the word in the fewest guesses wins 20 Aura from the prize pool when funded. Tied players compete in sudden-death Rock Paper Scissors.'],
      ['📊', 'Wordle? leaderboard', 'See daily results, lifetime standings and championship trophies in the Trophy Case.'],
      ['🐾', 'Aura Pets', 'Open Customize → Pets to adopt and name a dog, cat, fox, rabbit, frog or duck. Your pet follows your stickman around the Square.'],
      ['⭐', 'Quests & Events', 'Open the combined Quests & Events menu to claim your daily and weekly quests and track your own and the community’s progress in the weekly scavenger hunt.'],
      ['↗', 'Share posts', 'Share community posts in texts with a preview that anyone with the link can open. Friends-only posts remain private.'],
      ['🏙️', 'A bigger Square', 'The plaza is taller, giving citizens and their pets more room to move around.'],
      ['✓', 'Easier posting', 'Vote on the two most recent eligible posts by other people before you post, instead of three. Votes you already cast count.'],
    ],
  },
  {
    key: 'BIG_UPDATE228',
    title: 'BIG UPDATE228',
    heading: 'More reasons to use Aura',
    summary: 'Quests, Aura Shop, games, friend streaks, Square changes and the weekly 2× bonus.',
    intro: 'Aura Square now has repeatable things to do without turning the app into a complicated game.',
    features: [
      ['✓', 'Daily & weekly quests', 'Complete simple goals based on posting, voting, Square posts and letters. Daily quests pay +1 Aura and weekly quests pay +3 Aura.'],
      ['2×', 'Complete all 3 weekly goals', 'Finish the entire weekly set and the 9 Aura from those quests is doubled to 18 total with a +9 completion bonus.'],
      ['🛍', 'Aura Shop', 'Spend Aura on permanent Square cosmetics. Shop spending goes into the existing weekly top-post prize pool.'],
      ['🎮', 'Friend games', 'Challenge friends to Rock Paper Scissors or Tic Tac Toe for 1–100 Aura. Wagers are held safely until the game ends.'],
      ['🤝', 'Friend streaks', 'Letters, comments, votes, Square votes and completed games can keep a once-per-day friend streak going.'],
      ['✏️', 'Only customized citizens enter the Square', 'Inactive default stickmen no longer crowd the plaza. Customize your Aura once to become a visible citizen.'],
      ['👆', 'Simple Square movement', 'The joystick has been removed. Tap the plaza where you want your Aura to walk.'],
      ['🏆', 'Everything feeds the same economy', 'Shop spending and a small game fee make the weekly top-post prize larger, so good posts matter more too.'],
    ],
  },
]
const PUSH_REMINDER_KEY = 'PUSH_REMINDER_20261212'
const PUSH_REMINDER_SECOND_KEY = 'PUSH_REMINDER_SECOND_20261212'

const PROFILE_THEME_CARDS: any = {
  clean: ['#161616','#1e1e1e'],
  neon: ['#101317','#151b22'],
  retro: ['#201a17','#2b211c'],
  clown: ['#1e1216','#2b171d'],
  fire: ['#1d1510','#2a1b12'],
  darkblue: ['#101722','#151f2e'],
}
const profileAccent = (p: any) => p?.accent_color || S.blue
const usernameColor = (p: any) => p?.username_color || S.text
const FOUNDER_ID = '47001ee1-c4b8-4661-9657-016e9e6299ff'
const isFounder = (p: any) => p?.id === FOUNDER_ID
const FounderTag = ({ p }: { p: any }) => isFounder(p) ? <span title="Founder of Aura" style={{ fontSize: 11, fontWeight: 700, color: '#fbbf24', whiteSpace: 'nowrap' }}>🐐 Father Aura · Founder</span> : null
const profileCard = (p: any) => (PROFILE_THEME_CARDS[p?.profile_theme] || PROFILE_THEME_CARDS.clean)[0]
const profileCard2 = (p: any) => (PROFILE_THEME_CARDS[p?.profile_theme] || PROFILE_THEME_CARDS.clean)[1]

const optimizeImage = async (file: File, maxSide: number, quality = 0.8) => {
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
    if (!blob) return file
    if (scale === 1 && blob.size >= file.size) return file

    const base = file.name.replace(/\.[^.]+$/, '') || 'image'
    return new File([blob], `${base}.webp`, { type: 'image/webp', lastModified: Date.now() })
  } catch {
    return file
  }
}

const imageExt = (file: File) => {
  if (file.type === 'image/webp') return 'webp'
  if (file.type === 'image/png') return 'png'
  if (file.type === 'image/jpeg') return 'jpg'
  return file.name.split('.').pop()?.toLowerCase() || 'jpg'
}

const PostPhotoPreview = ({ file, index, height }: { file: File; index: number; height: number }) => {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])
  return url ? <img src={url} alt={`preview ${index + 1}`} style={{ width: '100%', height, borderRadius: 10, objectFit: 'cover', background: S.card2 }} /> : null
}

const Av = ({ p, size = 36 }: { p: any; size?: number }) => (
  <div style={{
    width: size, height: size, borderRadius: '50%', flexShrink: 0,
    overflow: 'hidden', border: `1.5px solid ${S.border2}`,
    background: p.avatar_url ? 'transparent' : S.blue,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: size * 0.33, fontWeight: 700, color: '#fff',
  }}>
    {p.avatar_url
      ? <img src={p.avatar_url} alt={p.username} loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      : p.username.slice(0, 2).toUpperCase()}
  </div>
)

const Card = ({ children, style = {}, ...props }: any) => (
  <div {...props} style={{ background: S.card, border: `1px solid ${S.border}`, borderRadius: 16, ...style }}>{children}</div>
)

type AllTimePostRecord = Pick<Post, 'id' | 'user_id' | 'aura'>

const ProfileStyleShowcase = ({ p, pinnedPost, badges, postRecord }: { p: any; pinnedPost: any; badges: string[]; postRecord: AllTimePostRecord | null }) => {
  const accent = profileAccent(p)
  const compact = p?.profile_layout === 'compact'
  const cards = p?.profile_layout === 'cards'
  const banner = p?.profile_layout === 'banner'
  return (
    <div style={{ background: profileCard(p), border: `1px solid ${accent}66`, borderRadius: 14, padding: compact ? 10 : 14, margin: '10px 0 14px' }}>
      <div style={{ height: banner ? 56 : 5, borderRadius: 8, marginBottom: compact ? 8 : 11, background: `linear-gradient(90deg,${accent},${profileCard2(p)})` }} />
      {p?.custom_title && <div style={{ color: accent, fontSize: compact ? 11 : 13, fontWeight: 700, marginBottom: 8 }}>{p.custom_title}</div>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: pinnedPost ? 10 : 0 }}>
        {postRecord && postRecord.user_id === p.id && <a href={`/?post=${postRecord.id}`} title="Highest-scoring community post of all time — view post" aria-label={`Post GOAT: ${fmtAura(postRecord.aura)} Aura. View highest-scoring community post of all time`} style={{ fontSize: 11, fontWeight: 700, padding: '4px 9px', borderRadius: cards ? 7 : 20, background: '#382a12', border: '1px solid #cba557', color: '#ffdc88', textDecoration: 'none' }}>🐐 Post GOAT · {fmtAura(postRecord.aura)} Aura</a>}
        {badges.slice(0, 3).map(b => <span key={b} style={{ fontSize: 10, padding: '4px 8px', borderRadius: cards ? 7 : 20, background: profileCard2(p), border: `1px solid ${accent}55`, color: S.text2 }}>{b}</span>)}
      </div>
      {pinnedPost && <div style={{ background: profileCard2(p), borderRadius: 10, padding: compact ? 8 : 11, border: `1px solid ${accent}33` }}>
        <div style={{ color: accent, fontSize: 10, fontWeight: 700, marginBottom: 5 }}>📌 PINNED POST</div>
        <div style={{ fontSize: compact ? 11 : 12, color: S.text, lineHeight: 1.4 }}>{pinnedPost.text}</div>
      </div>}
    </div>
  )
}

const CommentInput = memo(({ postId, profile, profiles, onSubmit, parentCommentId = null, replyUsername = '' }: {
  postId: number; profile: any; profiles: any[]; parentCommentId?: number | null; replyUsername?: string;
  onSubmit: (postId: number, text: string, parentCommentId?: number | null) => Promise<boolean>
}) => {
  const inputRef = useRef<HTMLInputElement>(null)
  const [mentionQuery, setMentionQuery] = useState<string | null>(null)
  const updateMentionQuery = (value: string, caret = value.length) => {
    const beforeCaret = value.slice(0, caret)
    const match = beforeCaret.match(/(?:^|\\s)@([^\\s@]*)$/)
    setMentionQuery(match ? match[1].toLowerCase() : null)
  }
  const suggestions = mentionQuery === null ? [] : profiles
    .filter(p => p.id !== profile.id && p.username.toLowerCase().startsWith(mentionQuery))
    .slice(0, 6)
  const chooseMention = (username: string) => {
    const input = inputRef.current
    if (!input) return
    const caret = input.selectionStart ?? input.value.length
    const before = input.value.slice(0, caret).replace(/(?:^|\\s)@[^\\s@]*$/, m => {
      const prefix = m.startsWith(' ') ? ' ' : ''
      return `${prefix}@${username} `
    })
    input.value = before + input.value.slice(caret)
    setMentionQuery(null)
    input.focus()
    requestAnimationFrame(() => input.setSelectionRange(before.length, before.length))
  }
  const handleSubmit = async () => {
    const text = inputRef.current?.value?.trim()
    if (!text) return
    const posted = await onSubmit(postId, text, parentCommentId)
    if (!posted) return
    if (inputRef.current) inputRef.current.value = ''
    setMentionQuery(null)
  }
  return (
    <div style={{ display: 'flex', gap: 8, marginTop: 6, position: 'relative' }}>
      <Av p={profile} size={26} />
      <div style={{ flex: 1, position: 'relative' }}>
        {suggestions.length > 0 && (
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 'calc(100% + 6px)', zIndex: 120, background: S.card, border: `1px solid ${S.border2}`, borderRadius: 12, overflow: 'hidden', boxShadow: '0 8px 30px rgba(0,0,0,.45)' }}>
            {suggestions.map(p => (
              <button key={p.id} type="button" onMouseDown={e => e.preventDefault()} onClick={() => chooseMention(p.username)}
                style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 9, padding: '9px 12px', background: 'transparent', border: 'none', borderBottom: `1px solid ${S.border}`, color: S.text, cursor: 'pointer', textAlign: 'left' }}>
                <Av p={p} size={26} />
                <span style={{ fontSize: 13, fontWeight: 600, color: usernameColor(p) }}>@{p.username}</span>
              </button>
            ))}
          </div>
        )}
        <input ref={inputRef} type="text" placeholder={replyUsername ? `reply to @${replyUsername}...` : "add a comment..."} dir="ltr"
          onChange={e => updateMentionQuery(e.target.value, e.target.selectionStart ?? e.target.value.length)}
          onKeyUp={e => { if (e.key !== 'Enter') updateMentionQuery(e.currentTarget.value, e.currentTarget.selectionStart ?? e.currentTarget.value.length) }}
          onKeyDown={e => { if (e.key === 'Enter' && suggestions.length === 0) handleSubmit() }}
          style={{ width: '100%', boxSizing: 'border-box', background: S.card2, border: `1px solid ${S.border2}`, borderRadius: 20, padding: '7px 14px', fontSize: 16, color: S.text, outline: 'none', fontFamily: 'inherit', direction: 'ltr' } as any} />
      </div>
      <button onClick={handleSubmit} style={{ padding: '7px 14px', borderRadius: 20, background: S.blue, border: 'none', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>Post</button>
    </div>
  )
})
CommentInput.displayName = 'CommentInput'

const normalizeHashtag = (tag: string) => tag.replace(/^#/, '').trim().toLowerCase()
const hasHashtag = (text: string, tag: string) => {
  const wanted = normalizeHashtag(tag)
  if (!wanted) return false
  const found = text.match(/#[\p{L}\p{N}_]+/gu) || []
  return found.some(value => normalizeHashtag(value) === wanted)
}
const renderText = (text: string, color = '#ccc', onHashtag?: (tag: string) => void) => {
  const parts = text.split(/(#[\p{L}\p{N}_]+|@[^\s@#]+)/gu)
  return (
    <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color, unicodeBidi: 'plaintext', textAlign: 'left' } as any}>
      {parts.map((part, i) => {
        if (part.startsWith('@')) return <span key={i} style={{ color: S.blue, fontWeight: 600 }}>{part}</span>
        if (part.startsWith('#') && onHashtag) return <button key={i} type="button" onClick={e => { e.stopPropagation(); onHashtag(part) }} style={{ display: 'inline', padding: 0, border: 0, background: 'transparent', color: '#60a5fa', font: 'inherit', fontWeight: 700, cursor: 'pointer' }}>{part}</button>
        return part
      })}
    </p>
  )
}

// Private deep links remain available for friends-only posts. Community posts
// use an opaque share token for external previews.
const requestedPostId = (): number | null => {
  if (typeof window === 'undefined') return null
  const value = new URLSearchParams(window.location.search).get('post')
  const id = value && /^\d{1,16}$/.test(value) ? Number(value) : 0
  return Number.isSafeInteger(id)&&id>0?id:null
}
const authPostPath = () => { const id=requestedPostId(); return id?'/auth?post='+id:new URLSearchParams(window.location.search).get('tab')==='wisps'?'/auth?tab=wisps':'/auth' }
function PostShare({id,visibility}:{id:number;visibility:'public'|'friends'}){
  const [open,setOpen]=useState(false)
  const [url,setUrl]=useState('')
  const [busy,setBusy]=useState(false)
  const [copied,setCopied]=useState(false)
  const [error,setError]=useState('')
  const privatePost=visibility!=='public'
  const prepare=async()=>{
    if(busy)return
    setOpen(true);setCopied(false);setError('');setUrl('')
    if(privatePost){setUrl(new URL('/?post='+id,window.location.origin).href);return}
    setBusy(true)
    const {data,error}=await supabase.rpc('create_public_post_share',{p_post_id:id})
    setBusy(false)
    if(error||typeof data!=='string'){setError(error?.message||'Could not create a share link. Try again.');return}
    setUrl(new URL('/share/'+data+'?v=2',window.location.origin).href)
  }
  const copy=async()=>{
    if(!url)return
    try{await navigator.clipboard.writeText(url);setCopied(true)}
    catch{window.prompt('Copy this Aura post link:',url)}
  }
  const share=async()=>{
    if(!url)return
    if(navigator.share){
      try{await navigator.share({url});return}
      catch(error){if(error instanceof DOMException&&error.name==='AbortError')return}
    }
    await copy()
  }
  const buttonStyle={padding:'12px 14px',borderRadius:10,fontWeight:700,cursor:'pointer',fontSize:14}
  return <>
    <button type="button" onClick={()=>void prepare()} aria-label="Share post" style={{padding:'9px 12px',background:'transparent',border:'none',color:S.text2,fontSize:12,fontWeight:700,cursor:'pointer',whiteSpace:'nowrap'}}>↗ Share</button>
    {open&&<div role="dialog" aria-modal="true" aria-label="Share Aura post" onClick={()=>setOpen(false)} style={{position:'fixed',inset:0,zIndex:650,background:'#000b',display:'grid',placeItems:'center',padding:16}}>
      <div onClick={e=>e.stopPropagation()} style={{background:S.card,border:'1px solid '+S.border2,borderRadius:16,padding:18,width:'min(100%,400px)',boxSizing:'border-box'}}>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,marginBottom:10}}><strong style={{fontSize:18,color:S.text}}>Share post</strong><button aria-label="Close share" onClick={()=>setOpen(false)} style={{background:'transparent',border:0,color:S.text2,fontSize:24,cursor:'pointer'}}>×</button></div>
        <p style={{color:S.text2,fontSize:13,lineHeight:1.5,margin:'0 0 14px'}}>{privatePost?'Friends-only post. Recipients must sign in and have permission to view it.':'Anyone with this link can view this post and its photos, even without an Aura account. The rest of Aura stays private.'}</p>
        {busy&&<div style={{fontSize:13,color:S.text3}}>Preparing share link…</div>}
        {error&&<div role="alert" style={{color:'#f5aaaa',fontSize:13,marginBottom:10}}>{error} <button onClick={()=>void prepare()} style={{color:S.blue,background:'transparent',border:0,cursor:'pointer'}}>Retry</button></div>}
        {url&&<><input readOnly aria-label="Share link" value={url} onFocus={e=>e.target.select()} style={{width:'100%',boxSizing:'border-box',background:S.card2,border:'1px solid '+S.border2,borderRadius:9,color:S.text,padding:10,fontSize:13}}/>
          <div style={{display:'flex',flexWrap:'wrap',gap:8,marginTop:12}}><button onClick={()=>void share()} style={{...buttonStyle,flex:1,background:S.blue,border:0,color:'#fff'}}>Share in Messages / apps</button><button onClick={()=>void copy()} style={{...buttonStyle,background:'transparent',border:'1px solid '+S.border2,color:copied?'#8ddeb0':S.text}}>{copied?'✓ Copied':'Copy link'}</button></div></>}
      </div>
    </div>}
  </>
}

const PostCard = memo(({ post, profile, profiles, friendProfiles, myVote, comments, commentCount, isCommentsOpen, tags, calloutTargetIds, commentVotes, postVotes, onVote, onCommentVote, onOpenProfile, onToggleComments, onComment, onEdit, onLoadVotes, onHashtag }: {
  post: any; profile: any; profiles: any[]; myVote: number | undefined;
  friendProfiles: Profile[];
  comments: any[]; commentCount: number; isCommentsOpen: boolean; tags: string[]; calloutTargetIds: string[]; commentVotes: Record<number, number>; postVotes: any[];
  onVote: (postId: number, val: number) => void; onCommentVote: (commentId: number, val: number) => void;
  onOpenProfile: (p: any) => void;
  onToggleComments: (postId: number) => void;
  onComment: (postId: number, text: string, parentCommentId?: number | null) => Promise<boolean>;
  onEdit: (postId: number, text: string, calloutTargets: string[] | null) => Promise<boolean>;
  onLoadVotes: (postId: number) => Promise<void>;
  onHashtag: (tag: string) => void;
}) => {
  const owner = profiles.find((p: any) => p.id === post.user_id)
  if (!owner) return null
  const isOwn = post.user_id === profile?.id
  const cc = clownCount(owner.aura)
  const taggedUsers = tags.map(id => profiles.find((p: any) => p.id === id)).filter(Boolean)
  const fallbackCalloutTarget = post.callout_target_id ? profiles.find((p: any) => p.id === post.callout_target_id) : null
  const calloutTargets = post.callout_sentiment
    ? (calloutTargetIds.length > 0
        ? calloutTargetIds.map(id => profiles.find((p: any) => p.id === id)).filter(Boolean)
        : (fallbackCalloutTarget ? [fallbackCalloutTarget] : []))
    : []
  const [showVotes, setShowVotes] = useState(false)
  const [votesLoading, setVotesLoading] = useState(false)
  const [customVote, setCustomVote] = useState('')
  const [editingPost, setEditingPost] = useState(false)
  const [editCalloutTargets, setEditCalloutTargets] = useState<string[]>([])
  const [originalCalloutTargets, setOriginalCalloutTargets] = useState<string[]>([])
  const [loadingEdit, setLoadingEdit] = useState(false)
  const [editError, setEditError] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const editTextRef = useRef<HTMLTextAreaElement>(null)
  const editLocked = Boolean(post.has_votes) || Number(post.aura || 0) !== 0 || postVotes.length > 0
  const editOptions = (post.visibility === 'friends' ? friendProfiles : profiles).filter(p => p.id !== profile?.id)
  const startEdit = async () => {
    setEditError('')
    setLoadingEdit(true)
    try {
      // Load the exact roster, even when the feed's target query was capped.
      let targets: string[] = []
      if (post.callout_sentiment) {
        const { data, error } = await supabase.from('post_callout_targets').select('user_id').eq('post_id', post.id)
        if (error) { setEditError('Could not load callout targets. Try again.'); return }
        targets = data?.length ? data.map(row => row.user_id) : post.callout_target_id ? [post.callout_target_id] : []
      }
      setOriginalCalloutTargets(targets)
      setEditCalloutTargets(targets)
      setEditingPost(true)
    } finally { setLoadingEdit(false) }
  }
  const [replyingTo, setReplyingTo] = useState<number | null>(null)
  const [activePhoto, setActivePhoto] = useState(0)
  const [showLegacyPhotos, setShowLegacyPhotos] = useState(false)
  const postImageUrls = Array.isArray(post.image_urls) && post.image_urls.length > 0
    ? post.image_urls.slice(0, 3)
    : (post.image_url ? [post.image_url] : [])
  const isLegacyHeavyPost = postImageUrls.length > 0
    && postImageUrls.some((url: string) => !isOptimizedPostImage(url))
  const shouldRenderPhotos = !isLegacyHeavyPost || showLegacyPhotos

  return (
    <Card style={{ marginBottom: 8 }}>
      <div style={{ padding: '14px 16px 12px', display: 'flex', gap: 11 }}>
        <div onClick={() => onOpenProfile(owner)} style={{ cursor: 'pointer', marginTop: 1 }}>
          <Av p={owner} size={38} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 5 }}>
            <span onClick={() => onOpenProfile(owner)} style={{ fontWeight: 600, fontSize: 14, cursor: 'pointer', color: usernameColor(owner) }}>{owner.username}</span>
            {isFounder(owner) && <span title="Father Aura · Founder" style={{ fontSize: 13 }}>🐐</span>}
            {isJester(owner, profiles) && <span title="Jester — lowest Aura" style={{ fontSize: 14 }}>🃏</span>}
            {cc > 0 && <span style={{ fontSize: 13 }}>{'🤡'.repeat(cc)}</span>}
            {owner.streak >= 3 && <span style={{ fontSize: 12, color: S.fire }}>🔥{owner.streak}</span>}
            {post.visibility === 'friends' && <span title="Only accepted friends can see this" style={{ fontSize: 9, fontWeight: 700, color: '#a7c7ff', background: S.blueDim, border: `1px solid ${S.blue}55`, padding: '2px 6px', borderRadius: 20 }}>👥 friends</span>}
            <span style={{ fontSize: 11, color: S.text3, marginLeft: 'auto' }}>{timeAgo(post.created_at)}</span>
          </div>
          {editingPost ? (
            <div>
              <textarea ref={editTextRef} defaultValue={post.text} rows={3} maxLength={2000}
                disabled={editLocked || savingEdit}
                style={{ width: '100%', border: `1px solid ${S.border2}`, borderRadius: 10, padding: '9px 11px', fontSize: 16, background: S.card2, color: S.text, lineHeight: 1.5, resize: 'vertical', fontFamily: 'inherit', outline: 'none' }} />
              {post.callout_sentiment && <div style={{ marginTop: 8, border: `1px solid ${S.border2}`, borderRadius: 10, padding: 9 }}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 5 }}>🎯 Edit {post.callout_sentiment} callout targets</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 7 }}>
                  {editCalloutTargets.map(id => <button key={id} type="button" disabled={editLocked || savingEdit} onClick={() => setEditCalloutTargets(ids => ids.filter(x => x !== id))} style={{ padding: '5px 8px', borderRadius: 20, border: `1px solid ${S.fire}`, background: '#2a1b12', color: S.fire, fontSize: 11, cursor: 'pointer' }}>{profiles.find(p => p.id === id)?.username ? `@${profiles.find(p => p.id === id)?.username}` : 'Unavailable member'} ✕</button>)}
                  {editCalloutTargets.length === 0 && <span style={{ color: S.text3, fontSize: 11 }}>Select at least one person.</span>}
                </div>
                <div style={{ maxHeight: 180, overflowY: 'auto' }}>
                  {editOptions.map(p => <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '7px 4px', borderBottom: `1px solid ${S.border}`, fontSize: 13, cursor: 'pointer' }}>
                    <input type="checkbox" checked={editCalloutTargets.includes(p.id)} disabled={editLocked || savingEdit} onChange={e => { const checked = e.target.checked; setEditCalloutTargets(ids => checked ? [...new Set([...ids, p.id])] : ids.filter(id => id !== p.id)) }} />
                    <Av p={p} size={24} /><span style={{ color: usernameColor(p) }}>@{p.username}</span>
                  </label>)}
                </div>
              </div>}
              <div style={{ marginTop: 6, fontSize: 11, color: editLocked ? '#ffb4b4' : S.text3 }}>{editLocked ? 'This post has received a vote and is now locked.' : 'You can edit once, before the first vote.'}</div>
              <div style={{ display: 'flex', gap: 7, marginTop: 7 }}>
                <button disabled={editLocked || savingEdit || !!post.callout_sentiment && editCalloutTargets.length === 0} onClick={async () => {
                  const text = editTextRef.current?.value || ''
                  const changed = originalCalloutTargets.length !== editCalloutTargets.length || originalCalloutTargets.some(id => !editCalloutTargets.includes(id))
                  setSavingEdit(true)
                  try { if (await onEdit(post.id, text, post.callout_sentiment && changed ? editCalloutTargets : null)) setEditingPost(false) }
                  finally { setSavingEdit(false) }
                }} style={{ padding: '5px 11px', borderRadius: 7, border: 'none', background: S.blue, color: '#fff', fontSize: 11, cursor: 'pointer', opacity: editLocked || savingEdit || !!post.callout_sentiment && editCalloutTargets.length === 0 ? .5 : 1 }}>{savingEdit ? 'Saving…' : 'Save edit'}</button>
                <button disabled={savingEdit} onClick={() => setEditingPost(false)} style={{ padding: '5px 11px', borderRadius: 7, border: `1px solid ${S.border2}`, background: 'transparent', color: S.text2, fontSize: 11, cursor: 'pointer' }}>Cancel</button>
              </div>
            </div>
          ) : renderText(post.text, '#ccc', onHashtag)}
          {!editingPost && calloutTargets.length > 0 && (
            <div style={{ marginTop: 9, padding: '7px 10px', borderRadius: 9, background: post.callout_sentiment === 'good' ? '#12351d' : S.redDim, border: `1px solid ${post.callout_sentiment === 'good' ? '#205f34' : S.red}`, fontSize: 11, fontWeight: 700, color: post.callout_sentiment === 'good' ? '#98e8ae' : '#ffb4b4' }}>
              {post.callout_sentiment === 'good' ? '🙂 GOOD CALLOUT' : '😡 BAD CALLOUT'} → {calloutTargets.map((u: any) => `@${u.username}`).join(', ')} split all Aura from this post
              {Number(post.callout_penalty || 0) > 0 && <span> · poster penalty {fmtAura(-Number(post.callout_penalty))}</span>}
            </div>
          )}
          {taggedUsers.length > 0 && (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 8 }}>
              {taggedUsers.map((u: any) => (
                <span key={u.id} onClick={() => onOpenProfile(u)} style={{ fontSize: 11, color: usernameColor(u), background: S.blueDim, padding: '2px 8px', borderRadius: 20, cursor: 'pointer', fontWeight: 500 }}>
                  📍 {u.username}
                </span>
              ))}
            </div>
          )}
          {postImageUrls.length > 0 && !shouldRenderPhotos && (
            <button
              onClick={() => setShowLegacyPhotos(true)}
              style={{
                width: '100%',
                marginTop: 10,
                padding: '28px 14px',
                borderRadius: 10,
                border: `1px solid ${S.border2}`,
                background: S.card2,
                color: S.text2,
                cursor: 'pointer',
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              📷 Tap to load {postImageUrls.length > 1 ? `${postImageUrls.length} photos` : 'photo'}
              <div style={{ marginTop: 5, fontSize: 10, fontWeight: 400, color: S.text3 }}>Data saver for older full-size uploads</div>
            </button>
          )}
          {postImageUrls.length > 0 && shouldRenderPhotos && (
            <div style={{ position: 'relative', marginTop: 10 }}>
              <div
                className="photo-carousel"
                onScroll={e => {
                  const el = e.currentTarget
                  const next = Math.round(el.scrollLeft / Math.max(1, el.clientWidth))
                  if (next !== activePhoto) setActivePhoto(next)
                }}
                style={{
                  display: 'flex',
                  overflowX: 'auto',
                  scrollSnapType: 'x mandatory',
                  WebkitOverflowScrolling: 'touch',
                  borderRadius: 10,
                  background: S.card2,
                  scrollbarWidth: 'none',
                } as any}
              >
                {postImageUrls.map((url: string, index: number) => (
                  <div key={url + index} style={{ flex: '0 0 100%', width: '100%', scrollSnapAlign: 'start', scrollSnapStop: 'always' }}>
                    <img
                      src={url}
                      alt={postImageUrls.length === 1 ? 'post' : `post photo ${index + 1}`}
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                      style={{
                        display: 'block',
                        width: '100%',
                        height: 'min(68vh, 520px)',
                        objectFit: 'contain',
                        background: S.card2,
                      }}
                    />
                  </div>
                ))}
              </div>
              {postImageUrls.length > 1 && (
                <>
                  <div style={{ position: 'absolute', top: 9, right: 9, padding: '3px 8px', borderRadius: 12, background: 'rgba(0,0,0,.65)', color: '#fff', fontSize: 10, fontWeight: 700 }}>
                    {activePhoto + 1}/{postImageUrls.length}
                  </div>
                  <div style={{ position: 'absolute', left: '50%', bottom: 9, transform: 'translateX(-50%)', display: 'flex', gap: 5, padding: '4px 7px', borderRadius: 12, background: 'rgba(0,0,0,.45)' }}>
                    {postImageUrls.map((_: string, index: number) => (
                      <span key={index} style={{ width: 6, height: 6, borderRadius: '50%', background: index === activePhoto ? '#fff' : 'rgba(255,255,255,.4)' }} />
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div style={{ padding: '10px 16px 12px', borderTop: `1px solid ${S.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <button onClick={async () => {
          const next = !showVotes
          setShowVotes(next)
          if (next) {
            setVotesLoading(true)
            await onLoadVotes(post.id)
            setVotesLoading(false)
          }
        }} style={{ background: 'transparent', border: 'none', padding: 0, fontFamily: 'monospace', fontSize: 14, fontWeight: 700, color: post.aura >= 0 ? S.blue : S.red, cursor: 'pointer' }}>{fmtAura(post.aura)}</button>
        {isOwn
          ? <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <span style={{ fontSize: 11, color: S.text3 }}>your post</span>
              {Number(post.edit_count || 0) === 0 && !editingPost && !editLocked && <button disabled={loadingEdit} onClick={() => void startEdit()} style={{ padding: '4px 8px', borderRadius: 7, border: `1px solid ${S.border2}`, background: 'transparent', color: S.text2, fontSize: 10, cursor: 'pointer' }}>{loadingEdit ? 'Loading…' : '✏️ Edit once'}</button>}
              {editError && !editingPost && !editLocked && <span style={{ fontSize: 10, color: '#ffb4b4' }}>{editError}</span>}
              {Number(post.edit_count || 0) === 0 && !editingPost && editLocked && <span style={{ fontSize: 10, color: S.text3 }} title="Posts cannot be edited after receiving a vote">🔒 Voted · edit locked</span>}
              {Number(post.edit_count || 0) > 0 && <span style={{ fontSize: 10, color: S.text3 }}>edited</span>}
            </div>
          : <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center' }}>
              {VOTE_OPTS.map(v => {
                const active = myVote === v
                const neg = v < 0
                return (
                  <button key={v} onClick={() => onVote(post.id, v)} style={{
                    padding: '4px 8px', borderRadius: 7, fontSize: 11, fontWeight: 700,
                    fontFamily: 'monospace', cursor: 'pointer',
                    border: `1px solid ${active ? 'transparent' : S.border2}`,
                    background: active ? (neg ? S.red : S.blue) : S.card2,
                    color: active ? '#fff' : (neg ? S.red : S.blue),
                  }}>{v > 0 ? `+${v}` : v}</button>
                )
              })}
              <input value={customVote} inputMode="numeric" placeholder="Custom" aria-label="Custom Aura vote"
                onChange={e => { if (/^-?\d*$/.test(e.target.value)) setCustomVote(e.target.value) }}
                style={{ width: 58, padding: '4px 6px', borderRadius: 7, border: `1px solid ${S.border2}`, background: S.card2, color: S.text, fontSize: 10, fontFamily: 'monospace', textAlign: 'center', letterSpacing: 0 }} />
              <button disabled={!customVote || Number(customVote) === 0 || Math.abs(Number(customVote)) > 100} onClick={() => { const v = Number(customVote); if (Number.isInteger(v) && v !== 0 && Math.abs(v) <= 100) onVote(post.id, v) }}
                style={{ padding: '4px 8px', borderRadius: 7, fontSize: 10, fontWeight: 700, border: `1px solid ${S.border2}`, background: 'transparent', color: S.text2, cursor: 'pointer' }}>Vote</button>
            </div>
        }
      </div>

      {showVotes && <div style={{ padding: '8px 16px 10px', borderTop: `1px solid ${S.border}`, fontSize: 12 }}>
        {votesLoading
          ? <span style={{ color: S.text3 }}>Loading votes...</span>
          : postVotes.length === 0
            ? <span style={{ color: S.text3 }}>No votes yet.</span>
            : postVotes.map((v: any) => { const vp=profiles.find((p:any)=>p.id===v.voter_id); return <div key={v.voter_id} style={{ display:'flex',justifyContent:'space-between',padding:'4px 0' }}><span style={{ color: vp ? usernameColor(vp) : S.text2 }}>@{vp?.username || 'user'}</span><b style={{ color:v.value>=0?S.blue:S.red }}>{fmtAura(v.value)}</b></div> })}
      </div>}
      <div style={{ borderTop: `1px solid ${S.border}` }}>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:4}}>
        <button onClick={() => onToggleComments(post.id)} style={{ flex:1, padding: '10px 16px', background: 'transparent', border: 'none', color: S.text3, fontSize: 12, cursor: 'pointer', textAlign: 'left', display: 'flex', alignItems: 'center', gap: 6 }}>
          💬 {commentCount > 0 ? `${commentCount} comment${commentCount !== 1 ? 's' : ''}` : 'Add a comment'} {isCommentsOpen ? '▲' : '▼'}
        </button>
        <PostShare id={post.id} visibility={post.visibility}/>
        </div>
        {isCommentsOpen && (
          <div style={{ padding: '0 16px 14px' }}>
            {comments.length === 0 && <p style={{ fontSize: 12, color: S.text3, marginBottom: 10 }}>No comments yet.</p>}
            {comments.filter((c: any) => !c.parent_comment_id).map((c: any) => {
              const cu = profiles.find((p: any) => p.id === c.user_id)
              if (!cu) return null
              const replies = comments.filter((r: any) => r.parent_comment_id === c.id)
              return (
                <div key={c.id} style={{ marginBottom: 10 }}>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <Av p={cu} size={26} />
                    <div style={{ flex: 1, background: S.card2, borderRadius: 10, padding: '8px 12px' }}>
                      <div style={{ fontWeight: 600, fontSize: 12, color: usernameColor(cu), marginBottom: 3 }}>{cu.username}</div>
                      {renderText(c.text, '#ccc')}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 7 }}>
                        <span style={{ fontFamily: 'monospace', fontSize: 11, fontWeight: 700, color: (c.aura || 0) >= 0 ? S.blue : S.red }}>{fmtAura(c.aura || 0)}</span>
                        {cu.id !== profile.id && [-1, 1].map(v => <button key={v} onClick={() => onCommentVote(c.id, v)} style={{ padding: '2px 7px', borderRadius: 6, fontSize: 10, fontWeight: 700, border: `1px solid ${commentVotes[c.id] === v ? 'transparent' : S.border2}`, background: commentVotes[c.id] === v ? (v > 0 ? S.blue : S.red) : 'transparent', color: commentVotes[c.id] === v ? '#fff' : (v > 0 ? S.blue : S.red), cursor: 'pointer' }}>{v > 0 ? '+1' : '-1'}</button>)}
                        <button onClick={() => setReplyingTo(replyingTo === c.id ? null : c.id)} style={{ padding: '2px 7px', borderRadius: 6, fontSize: 10, border: 'none', background: 'transparent', color: S.text3, cursor: 'pointer' }}>Reply</button>
                      </div>
                    </div>
                  </div>
                  {replies.map((r: any) => {
                    const ru = profiles.find((p: any) => p.id === r.user_id)
                    if (!ru) return null
                    return <div key={r.id} style={{ display: 'flex', gap: 7, marginTop: 7, marginLeft: 34 }}>
                      <Av p={ru} size={22} />
                      <div style={{ flex: 1, background: '#1b1b1b', borderRadius: 9, padding: '7px 10px', borderLeft: `2px solid ${S.border2}` }}>
                        <div style={{ fontWeight: 600, fontSize: 11, color: usernameColor(ru), marginBottom: 2 }}>{ru.username}</div>
                        {renderText(r.text, '#ccc')}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 5 }}>
                          <span style={{ fontFamily: 'monospace', fontSize: 10, fontWeight: 700, color: (r.aura || 0) >= 0 ? S.blue : S.red }}>{fmtAura(r.aura || 0)}</span>
                          {ru.id !== profile.id && [-1, 1].map(v => <button key={v} onClick={() => onCommentVote(r.id, v)} style={{ padding: '1px 6px', borderRadius: 6, fontSize: 9, fontWeight: 700, border: `1px solid ${commentVotes[r.id] === v ? 'transparent' : S.border2}`, background: commentVotes[r.id] === v ? (v > 0 ? S.blue : S.red) : 'transparent', color: commentVotes[r.id] === v ? '#fff' : (v > 0 ? S.blue : S.red), cursor: 'pointer' }}>{v > 0 ? '+1' : '-1'}</button>)}
                          <button onClick={() => setReplyingTo(replyingTo === c.id ? null : c.id)} style={{ padding: '1px 6px', borderRadius: 6, fontSize: 9, border: 'none', background: 'transparent', color: S.text3, cursor: 'pointer' }}>Reply</button>
                        </div>
                      </div>
                    </div>
                  })}
                  {replyingTo === c.id && <div style={{ marginLeft: 34, marginTop: 7 }}><CommentInput postId={post.id} profile={profile} profiles={profiles} parentCommentId={c.id} replyUsername={cu.username} onSubmit={async (...args) => { const ok = await onComment(...args); if (ok) setReplyingTo(null); return ok }} /></div>}
                </div>
              )
            })}
            <CommentInput postId={post.id} profile={profile} profiles={profiles} onSubmit={onComment} />
          </div>
        )}
      </div>
    </Card>
  )
})
PostCard.displayName = 'PostCard'

const TagPicker = ({ profiles, selected, onToggle }: { profiles: any[], selected: string[], onToggle: (id: string) => void }) => (
  <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 100, background: S.card, border: `1px solid ${S.border2}`, borderRadius: 12, maxHeight: 200, overflowY: 'auto', marginTop: 4 }}>
    {profiles.map(p => (
      <div key={p.id} onClick={() => onToggle(p.id)} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', cursor: 'pointer', background: selected.includes(p.id) ? S.blueDim : 'transparent', borderBottom: `1px solid ${S.border}` }}>
        <Av p={p} size={28} />
        <span style={{ fontSize: 13, color: usernameColor(p) }}>{p.username}</span>
        {selected.includes(p.id) && <span style={{ marginLeft: 'auto', color: S.blue, fontSize: 12 }}>✓ Tagged</span>}
      </div>
    ))}
  </div>
)

export default function Home() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const wisps = useWisps(profile?.id, () => profile ? loadAll(profile.id) : Promise.resolve())
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [posts, setPosts] = useState<Post[]>([])
  const [allTimePostRecord, setAllTimePostRecord] = useState<AllTimePostRecord | null>(null)
  const [sharedPostId,setSharedPostId]=useState<number|null>(null)
  const [sharedLoaded,setSharedLoaded]=useState(false)
  const [myVotes, setMyVotes] = useState<Record<number, number>>({})
  const [commentCounts, setCommentCounts] = useState<Record<number, number>>({})
  const [postTags, setPostTags] = useState<Record<number, string[]>>({})
  const [postCalloutTargets, setPostCalloutTargets] = useState<Record<number, string[]>>({})
  const [tab, setTab] = useState('feed')
  const [lbTab, setLbTab] = useState('people')
  const [filter, setFilter] = useState('recent')
  const [postVisibility, setPostVisibility] = useState<'public' | 'friends'>('public')
  const [unreadLetters, setUnreadLetters] = useState(0)
  const [squareRecipientId, setSquareRecipientId] = useState<string | null>(null)
  const [showHelp, setShowHelp] = useState(false)
  const [visibleFeedPosts, setVisibleFeedPosts] = useState(40)
  const [composing, setComposing] = useState(false)
  const [requiredVoteIds, setRequiredVoteIds] = useState<number[] | null>(null)
  const [checkingParticipation, setCheckingParticipation] = useState(false)
  const [posting, setPosting] = useState(false)
  const [postStage, setPostStage] = useState('')
  const postingRef = useRef(false)
  const pendingPublication = useRef<{ userId: string; text: string; urls: string[]; startedAt: string; signature: string; visibility: 'public' | 'friends' } | null>(null)
  const [postImages, setPostImages] = useState<File[]>([])
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [showTagPicker, setShowTagPicker] = useState(false)
  const [selectedCalloutTargets, setSelectedCalloutTargets] = useState<string[]>([])
  const [showCalloutPicker, setShowCalloutPicker] = useState(false)
  const [calloutMode, setCalloutMode] = useState(false)
  const [calloutSentiment, setCalloutSentiment] = useState<'good' | 'bad'>('good')
  const [taxBucket, setTaxBucket] = useState(0)
  const [toast, setToast] = useState<{ msg: string; type: string } | null>(null)
  const [modalProfile, setModalProfile] = useState<Profile | null>(null)
  const [editingBio, setEditingBio] = useState(false)
  const [profileVotes, setProfileVotes] = useState<Record<string, number>>({})
  const [comments, setComments] = useState<Record<number, Comment[]>>({})
  const [commentVotes, setCommentVotes] = useState<Record<number, number>>({})
  const [allPostVotes, setAllPostVotes] = useState<any[]>([])
  const [openComments, setOpenComments] = useState<Record<number, boolean>>({})
  const [ledger, setLedger] = useState<LedgerEntry[]>([])
  const [showLedger, setShowLedger] = useState(false)
  const [modalLedger, setModalLedger] = useState<LedgerEntry[]>([])
  const [showModalLedger, setShowModalLedger] = useState(false)
  const [showCustomize, setShowCustomize] = useState(false)
  const [showAnnounce, setShowAnnounce] = useState(false)
  const [announceBusy, setAnnounceBusy] = useState(false)
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [activeUpdate, setActiveUpdate] = useState<(typeof APP_UPDATES)[number] | null>(null)
  const [updateReads, setUpdateReads] = useState<Record<string, boolean>>({})
  const [friendships, setFriendships] = useState<Friendship[]>([])
  const [pushEnabled, setPushEnabled] = useState(false)
  const [pushBusy, setPushBusy] = useState(false)
  const [securityOpen, setSecurityOpen] = useState(false)
  const [securityRows, setSecurityRows] = useState<any[]>([])
  const [securityActivity, setSecurityActivity] = useState<any>(null)
  const [securityActivityError, setSecurityActivityError] = useState(false)
  const [securityError, setSecurityError] = useState('')
  const openSecurity = async () => {
    setSecurityOpen(true)
    setSecurityError('')
    const {data,error} = await supabase.from('aura_security_checks').select('checked_at,findings').order('checked_at',{ascending:false}).limit(24)
    if(error) setSecurityError(error.message)
    else setSecurityRows(data || [])
    const activity = await supabase.rpc('get_founder_security_activity')
    setSecurityActivityError(!!activity.error)
    setSecurityActivity(activity.error ? null : activity.data)
  }
  const [showPushReminder, setShowPushReminder] = useState(false)
  const [secondPushReminder, setSecondPushReminder] = useState(false)
  const [reminderBusy, setReminderBusy] = useState(false)
  const [activeHashtag, setActiveHashtag] = useState<string | null>(null)
  const [unreadGameNotifications, setUnreadGameNotifications] = useState(0)
  const toastTimer = useRef<any>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const postImageRef = useRef<HTMLInputElement>(null)
  const bannerRef = useRef<HTMLInputElement>(null)
  const profileCustomVoteRef = useRef<HTMLInputElement>(null)
  const draftRef = useRef<string>('')
  const bioRef = useRef<string>('')
  const titleRef = useRef<string>('')
  const usernameRef = useRef<string>('')
  const announceRef = useRef<string>('')
  const loadPromiseRef = useRef<Promise<void> | null>(null)
  const loadAgainRef = useRef(false)
  const realtimeReloadTimer = useRef<any>(null)

  useEffect(() => {
    setSharedPostId(requestedPostId())
    if (new URLSearchParams(window.location.search).get('tab') === 'wisps') setTab('wisps')
    supabase.auth.getUser().then(({ data }) => {
      if (!data.user) { window.location.href = authPostPath(); return }
      loadAll(data.user.id)
    })
  }, [])

  useEffect(() => {
    if (!profile?.id) return
    let cancelled = false
    setUpdateReads({})
    supabase.from('app_update_reads')
      .select('update_key')
      .eq('user_id', profile.id)
      .in('update_key', APP_UPDATES.map(update => update.key))
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) {
          console.warn('Could not load update read status:', error.message)
          return
        }
        const readKeys = new Set(data?.map(row => row.update_key))
        setUpdateReads(previous => Object.fromEntries(APP_UPDATES.map(update => [
          update.key, previous[update.key] === true || readKeys.has(update.key),
        ])))
      })
    return () => { cancelled = true }
  }, [profile?.id])

  useEffect(() => {
    if (!profile?.id || !('serviceWorker' in navigator) || !('PushManager' in window)) return
    navigator.serviceWorker.register('/sw.js').then(async registration => {
      const subscription = await registration.pushManager.getSubscription()
      if (!subscription) { setPushEnabled(false); return }
      const { data } = await supabase.from('push_subscriptions').select('endpoint').eq('user_id', profile.id).eq('endpoint', subscription.endpoint).maybeSingle()
      setPushEnabled(!!data)
    }).catch(() => setPushEnabled(false))
  }, [profile?.id])

  useEffect(() => {
    if (!profile?.id) return
    let cancelled = false
    Promise.all([
      supabase.from('app_update_reads').select('update_key').eq('user_id', profile.id).in('update_key', [PUSH_REMINDER_KEY, PUSH_REMINDER_SECOND_KEY]),
      supabase.from('push_subscriptions').select('id', { count: 'exact', head: true }).eq('user_id', profile.id),
    ]).then(([reads, subscriptions]) => {
      if (cancelled || reads.error || subscriptions.error) return
      const keys = new Set((reads.data || []).map(r => r.update_key))
      if (!keys.has(PUSH_REMINDER_KEY)) {
        setSecondPushReminder(false)
        setShowPushReminder(true)
      } else if (!keys.has(PUSH_REMINDER_SECOND_KEY) && !subscriptions.count) {
        setSecondPushReminder(true)
        setShowPushReminder(true)
      }
    })
    return () => { cancelled = true }
  }, [profile?.id])

  const dismissPushReminder = async () => {
    if (!profile || reminderBusy) return
    setReminderBusy(true)
    const { error } = await supabase.from('app_update_reads').insert({ user_id: profile.id, update_key: secondPushReminder ? PUSH_REMINDER_SECOND_KEY : PUSH_REMINDER_KEY })
    setReminderBusy(false)
    if (error && error.code !== '23505') { notify('Could not save reminder preference. Please try again.', 'neg'); return }
    setShowPushReminder(false)
  }

  const loadAll = async (uid: string) => {
    if (loadPromiseRef.current) {
      loadAgainRef.current = true
      await loadPromiseRef.current
      return
    }

    const run = (async () => {
      const [
        { data: profs }, { data: ps }, { data: bucket }, { data: vs },
        { data: counts }, { data: tags }, { data: calloutRows }, { data: pvs }, { data: friendshipRows }, { data: announcementRows },
        { data: postRecord, error: postRecordError },
      ] = await Promise.all([
        supabase.from('profiles').select('*'),
        supabase.from('posts').select('*').order('created_at', { ascending: false }),
        supabase.from('tax_bucket').select('*').single(),
        supabase.from('votes').select('*').eq('voter_id', uid),
        supabase.from('post_comment_counts').select('*'),
        supabase.from('post_tags').select('*'),
        supabase.from('post_callout_targets').select('*'),
        supabase.from('profile_votes').select('*').eq('voter_id', uid),
        supabase.from('friendships').select('*').order('created_at', { ascending: false }),
        supabase.from('announcements').select('*').order('created_at', { ascending: false }).limit(100),
        // Query the entire community, not the capped feed. Friends-only posts stay private.
        supabase.from('posts').select('id,user_id,aura,author:profiles!posts_user_id_fkey!inner(is_member)')
          .eq('visibility', 'public').eq('author.is_member', true)
          .order('aura', { ascending: false, nullsFirst: false }).order('created_at', { ascending: true }).order('id', { ascending: true }).limit(1).maybeSingle(),
      ])

      if (profs) {
        const visible = profs.filter((p: Profile) => p.is_member)
        setProfiles(visible)
        const myProf = visible.find((p: Profile) => p.id === uid)
        if (!myProf) {
          await supabase.auth.signOut()
          window.location.href = authPostPath()
          return
        }
        setProfile(myProf)
      }
      // A direct link can point beyond the normal feed page. Fetch exactly
      // that row through the caller's existing posts RLS, not a public API.
      const target=requestedPostId()
      if(ps){
        if(target&&!ps.some((p:Post)=>p.id===target)){
          const {data:one}=await supabase.from('posts').select('*').eq('id',target).maybeSingle()
          setPosts(one?[...ps,one as Post]:ps)
        }else setPosts(ps)
      }
      if(target)setSharedLoaded(true)
      if (!postRecordError) setAllTimePostRecord(postRecord ? { id: postRecord.id, user_id: postRecord.user_id, aura: postRecord.aura } : null)
      if (bucket) setTaxBucket(Number(bucket.amount) || 0)
      if (vs) { const m: Record<number, number> = {}; vs.forEach((v: any) => m[v.post_id] = v.value); setMyVotes(m) }
      if (counts) { const m: Record<number, number> = {}; counts.forEach((x: any) => m[x.post_id] = Number(x.count)); setCommentCounts(m) }
      if (tags) {
        const m: Record<number, string[]> = {}
        tags.forEach((t: any) => { if (!m[t.post_id]) m[t.post_id] = []; if (!m[t.post_id].includes(t.tagged_user_id)) m[t.post_id].push(t.tagged_user_id) })
        setPostTags(m)
      }
      if (calloutRows) {
        const m: Record<number, string[]> = {}
        calloutRows.forEach((t: any) => { if (!m[t.post_id]) m[t.post_id] = []; if (!m[t.post_id].includes(t.user_id)) m[t.post_id].push(t.user_id) })
        setPostCalloutTargets(m)
      }
      if (pvs) { const m: Record<string, number> = {}; pvs.forEach((v: any) => m[v.target_id] = v.value); setProfileVotes(m) }
      if (friendshipRows) setFriendships(friendshipRows)
      if (announcementRows) setAnnouncements(announcementRows)
    })()

    loadPromiseRef.current = run
    try {
      await run
    } finally {
      loadPromiseRef.current = null
    }

    if (loadAgainRef.current) {
      loadAgainRef.current = false
      await loadAll(uid)
    }
  }

  useEffect(() => {
    if (!profile?.id) return
    const scheduleReload = () => {
      if (realtimeReloadTimer.current) clearTimeout(realtimeReloadTimer.current)
      realtimeReloadTimer.current = setTimeout(() => loadAll(profile.id), 500)
    }
    const channel = supabase.channel('aura-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'posts' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'comments' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, scheduleReload)
      .subscribe()
    return () => {
      if (realtimeReloadTimer.current) clearTimeout(realtimeReloadTimer.current)
      supabase.removeChannel(channel)
    }
  }, [profile?.id])

  useEffect(() => {
    if (!profile?.id) return

    const loadUnreadGameNotifications = async () => {
      const { count, error } = await supabase.from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', profile.id)
        .in('type', ['game_challenge', 'game_turn'])
        .is('read_at', null)
      if (!error) setUnreadGameNotifications(count || 0)
    }

    const handleGameNotification = async (payload: any) => {
      const row = payload?.new
      if (!row || row.user_id !== profile.id || !['game_challenge', 'game_turn'].includes(row.type)) return
      await loadUnreadGameNotifications()
      notify(String(row.message || 'You have a new game alert.'), 'pos')
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
        try {
          const registration = await navigator.serviceWorker.ready
          await registration.showNotification(row.type === 'game_challenge' ? 'Aura game challenge' : 'Your turn in Aura', {
            body: String(row.message || ''),
            tag: `aura-game-${row.id}`,
            data: { url: '/' },
          })
        } catch {}
      }
    }

    loadUnreadGameNotifications()
    const notificationChannel = supabase.channel(`aura-game-alerts-${profile.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${profile.id}` }, handleGameNotification)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'notifications', filter: `user_id=eq.${profile.id}` }, loadUnreadGameNotifications)
      .subscribe()

    return () => { supabase.removeChannel(notificationChannel) }
  }, [profile?.id])

  useEffect(() => {
    if (!profile?.id) return
    const loadUnreadLetters = async () => {
      const { count, error } = await supabase.from('aura_letters').select('id', { count: 'exact', head: true }).eq('recipient_id', profile.id).is('opened_at', null)
      if (!error) setUnreadLetters(count || 0)
    }
    loadUnreadLetters()
    const letterChannel = supabase.channel(`aura-letter-badge-${profile.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'aura_letters' }, loadUnreadLetters)
      .subscribe()
    return () => { supabase.removeChannel(letterChannel) }
  }, [profile?.id])

  const notify = (msg: string, type = 'neutral') => {
    setToast({ msg, type })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2400)
  }

  const loadVotesForPost = async (postId: number) => {
    const { data, error } = await supabase.from('votes')
      .select('post_id,voter_id,value')
      .eq('post_id', postId)
      .order('value', { ascending: false })
    if (error) {
      console.warn('Could not load post votes:', error.message)
      return
    }
    setAllPostVotes(current => [
      ...current.filter(v => v.post_id !== postId),
      ...(data || []),
    ])
  }

  const handleVote = async (postId: number, val: number) => {
    if (!profile) return
    const { data, error } = await supabase.rpc('cast_post_vote', { p_post_id: postId, p_value: val })
    if (error) { notify(error.message, 'neg'); return }
    if (data?.reason === 'anti_glaze') notify('🚫 Anti-glaze penalty: −50 aura', 'neg')
    else notify(val > 0 ? `+${val} vote sent` : `${val} vote sent`, val > 0 ? 'pos' : 'neg')
    await loadAll(profile.id)
    await loadVotesForPost(postId)
    if (requiredVoteIds !== null) await refreshRequiredVotes(false)
  }

  const handleProfileVote = async (targetId: string, val: number) => {
    if (!profile || targetId === profile.id) return
    const { data, error } = await supabase.rpc('cast_profile_vote', { p_target_id: targetId, p_value: val })
    if (error) { notify(error.message, 'neg'); return }
    if (data?.reason === 'anti_glaze') notify('🚫 Anti-glaze penalty: −50 aura', 'neg')
    else notify(val > 0 ? `+${val} profile vote` : `${val} profile vote`, val > 0 ? 'pos' : 'neg')
    await loadAll(profile.id)
  }

  const handleCheckIn = async () => {
    if (!profile) return
    const { data, error } = await supabase.rpc('daily_checkin')
    if (error) { notify(error.message, 'neg'); return }
    if (!data?.ok) { notify('Already checked in today'); return }
    notify(`🔥 +${data.reward} aura — ${data.streak} day streak!`, 'pos')
    await loadAll(profile.id)
  }

  const friendshipWith = (targetId: string) =>
    friendships.find(f =>
      (f.requester_id === profile?.id && f.addressee_id === targetId) ||
      (f.addressee_id === profile?.id && f.requester_id === targetId)
    )

  const handleFriend = async (targetId: string, action: 'request' | 'accept' | 'remove') => {
    if (!profile) return
    const { error } = await supabase.rpc('manage_friend_request', { p_target_id: targetId, p_action: action })
    if (error) { notify(error.message, 'neg'); return }
    notify(action === 'accept' ? 'Friend added' : action === 'remove' ? 'Friend removed' : 'Friend request sent', 'pos')
    await loadAll(profile.id)
  }

  const enablePushNotifications = async () => {
    if (!profile || pushBusy) return
    setPushBusy(true)
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('Push is not supported in this browser.')
      const publicKey = 'BEbse352LwkSuMmgi3olJXrLjjVlbiCVU7JdSiBcJJBwRhaVGWFOf1IyscziCFBky_rQudsQlUrCzHs-PLy1cJM'
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') throw new Error('Notifications were not allowed.')
      const registration = await navigator.serviceWorker.register('/sw.js')
      const existing = await registration.pushManager.getSubscription()
      const subscription = existing || await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      })
      const json = subscription.toJSON()
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) throw new Error('Could not create a push subscription.')
      const { error } = await supabase.from('push_subscriptions').upsert({
        user_id: profile.id,
        endpoint: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'endpoint' })
      if (error) throw error
      setPushEnabled(true)
      notify('Browser notifications enabled', 'pos')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not enable notifications', 'neg')
    } finally {
      setPushBusy(false)
    }
  }

  const refreshRequiredVotes = async (explain: boolean) => {
    const { data, error } = await withAbortDeadline(signal => supabase.rpc('aura_missing_recent_votes').abortSignal(signal), 10000)
    if (error) { if(explain) notify('Could not check posting eligibility. Please try again.', 'neg'); return false }
    const missing = ((data || []) as (number|string)[]).map(Number)
    if (missing.length) {
      setRequiredVoteIds(missing)
      if (explain) {
        setFilter('recent')
        setActiveHashtag(null)
        setVisibleFeedPosts(40)
        window.scrollTo({top:0,behavior:'smooth'})
      }
      // Fetch the exact missing posts from the same RLS-protected source, even if
      // the local feed is stale or paginated. Never change a user's votes.
      const {data: needed,error: neededError} = await withAbortDeadline(signal => supabase.from('posts').select('*').in('id',missing).abortSignal(signal), 10000)
      if (!neededError && needed) setPosts(old => [...needed, ...old.filter(p=>!needed.some(n=>n.id===p.id))])
      if (explain && (neededError || needed?.length !== missing.length)) notify('The feed has changed. Refresh the required posts and try again.', 'neg')
      return false
    }
    setRequiredVoteIds(null)
    if (!explain) notify('You are caught up. You can post now.', 'pos')
    return true
  }

  const checkPostingParticipation = async () => {
    if(checkingParticipation) return false
    setCheckingParticipation(true)
    try { return await refreshRequiredVotes(true) } finally { setCheckingParticipation(false) }
  }

  const openComposer = async () => {
    if (await checkPostingParticipation()) setComposing(true)
  }

  const handlePost = async () => {
    const text = draftRef.current.trim()
    if (!text || !profile || postingRef.current) return
    if (calloutMode && selectedCalloutTargets.length < 1) {
      notify('A callout must choose at least one person', 'neg')
      return
    }
    if (postImages.length > 3) {
      notify('You can add up to 3 photos per post', 'neg')
      return
    }

    const signature = JSON.stringify([text, postVisibility, calloutMode ? calloutSentiment : null,
      selectedTags, selectedCalloutTargets, postImages.map(file => [file.name, file.lastModified, file.size, file.type])])
    postingRef.current = true
    setPosting(true)
    setPostStage('Checking posting eligibility…')
    const imageUrls: string[] = []
    const attemptedPaths: string[] = []
    const cleanup = () => {
      // Cleanup is best-effort and cannot hold the Post button hostage.
      if (attemptedPaths.length) void supabase.storage.from('posts').remove(attemptedPaths.slice()).then(({ error }) => {
        if (error) console.warn('Unused photo cleanup failed:', error.message)
      }).catch(() => {})
    }
    const finish = (data: Post) => {
      if (selectedTags.length > 0) setPostTags(t => ({ ...t, [data.id]: selectedTags }))
      if (calloutMode && selectedCalloutTargets.length > 0) setPostCalloutTargets(t => ({ ...t, [data.id]: selectedCalloutTargets }))
      setPosts(ps => [data, ...ps.filter(p => p.id !== data.id)])
      draftRef.current = ''
      const ta = document.getElementById('post-textarea') as HTMLTextAreaElement | null
      if (ta) ta.value = ''
      setPostImages([])
      setSelectedTags([])
      setSelectedCalloutTargets([])
      setShowTagPicker(false)
      setShowCalloutPicker(false)
      setCalloutMode(false)
      setCalloutSentiment('good')
      setPostVisibility('public')
      setComposing(false)
      notify(data.visibility === 'friends' ? 'Posted to friends 🔒' : 'Posted 🔥')
      // Notification delivery must not delay successful publication.
      if (data.visibility === 'public') void supabase.functions.invoke('send-new-post-push', { body: { post_id: data.id } }).then(({ error }) => {
        if (error) console.warn('Push fanout failed:', error.message)
      }).catch(() => {})
    }
    const findPublished = async (pending: NonNullable<typeof pendingPublication.current>) => {
      let query = supabase.from('posts').select('*').eq('user_id', pending.userId)
      if (pending.urls.length) query = query.eq('image_url', pending.urls[0])
      else query = query.eq('text', pending.text).eq('visibility', pending.visibility).gte('created_at', pending.startedAt)
      return await withAbortDeadline(signal => query.order('id', { ascending: false }).limit(1).abortSignal(signal).maybeSingle(), 10000)
    }

    let publicationStarted = false
    try {
      // A lost response may mean the database committed successfully. Check the
      // previous attempt before allowing a fresh upload/insert.
      const previous = pendingPublication.current
      if (previous?.userId === profile.id) {
        setPostStage('Checking previous post…')
        const { data, error } = await findPublished(previous)
        if (error) throw new Error('Could not check your previous post. Please try again when connected.')
        pendingPublication.current = null
        if (data) {
          setPosts(ps => [data as Post, ...ps.filter(p => p.id !== data.id)])
          if (signature === previous.signature) { finish(data as Post); return }
          notify('Your previous post was published. Tap Post again to send this new draft.', 'pos')
          return
        }
      }
      if (!(await checkPostingParticipation())) return

      if (postImages.length) {
        setPostStage('Preparing photos…')
        const { data: { session }, error } = await withDeadline(supabase.auth.getSession(), 10000, 'Could not connect to your session. Please try again.')
        if (error || !session || session.user.id !== profile.id) throw new Error('Please sign in again before posting.')
        const submissionId = crypto.randomUUID()
        for (let index = 0; index < postImages.length; index++) {
          setPostStage(`Preparing photo ${index + 1}/${postImages.length}…`)
          const optimized = await preparePostPhoto(postImages[index])
          const ext = imageExt(optimized)
          const path = `${profile.id}-${submissionId}-${index}-optimized.${ext}`
          attemptedPaths.push(path)
          setPostStage(`Uploading photo ${index + 1}/${postImages.length}…`)
          await uploadPostPhoto({
            baseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL!,
            apiKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
            accessToken: session.access_token,
            path,
            file: optimized,
            onRetry: () => setPostStage(`Retrying photo ${index + 1}/${postImages.length}…`),
          })
          const { data: urlData } = supabase.storage.from('posts').getPublicUrl(path)
          imageUrls.push(urlData.publicUrl)
        }
      }

      setPostStage('Publishing post…')
      const pending = { userId: profile.id, text, urls: imageUrls.slice(), startedAt: new Date().toISOString(), signature, visibility: postVisibility }
      pendingPublication.current = pending
      publicationStarted = true
      const { data: createdPost, error: postError, status } = await withAbortDeadline(signal => supabase.rpc('create_my_post_with_targets', {
        p_text: text,
        p_image_urls: imageUrls,
        p_visibility: postVisibility,
        p_callout_sentiment: calloutMode ? calloutSentiment : null,
        p_callout_target_ids: calloutMode ? selectedCalloutTargets : [],
        p_tag_ids: selectedTags,
      }).abortSignal(signal).single(), 15000)

      if (postError) {
        // Only delete uploaded media for a definite server rejection, not a
        // lost network response: the post may already exist in the database.
        if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
          pendingPublication.current = null
          cleanup()
          if (postError.message.startsWith('Vote on ')) await refreshRequiredVotes(true)
          else notify(`Could not post: ${postError.message}`, 'neg')
          return
        }
        setPostStage('Confirming post…')
        const { data } = await findPublished(pending)
        if (data) {
          pendingPublication.current = null
          finish(data as Post)
          return
        }
        throw new Error('Could not confirm the post. Your draft is saved; check your connection and tap Post to check again.')
      }
      if (!createdPost) throw new Error('Could not confirm the post. Your draft is saved; tap Post to check again.')
      pendingPublication.current = null
      finish(createdPost as Post)
    } catch (err) {
      if (!publicationStarted) cleanup()
      notify(err instanceof Error ? err.message : 'Could not post. Your draft is saved; please try again.', 'neg')
    } finally {
      postingRef.current = false
      setPosting(false)
      setPostStage('')
    }
  }

  const handleEditPost = async (postId: number, text: string, calloutTargets: string[] | null): Promise<boolean> => {
    if (!profile || !text.trim()) return false
    const { error } = await supabase.rpc('edit_my_post_with_callout', { p_post_id: postId, p_text: text.trim(), p_callout_target_ids: calloutTargets })
    if (error) { notify(error.message, 'neg'); await loadAll(profile.id); return false }
    notify('Post edited — that was your one edit', 'pos')
    await loadAll(profile.id)
    return true
  }

  const openUpdate = async (update: (typeof APP_UPDATES)[number]) => {
    setActiveUpdate(update)
    if (!profile || updateReads[update.key] === true) return
    const { error } = await supabase.from('app_update_reads').insert({
      user_id: profile.id,
      update_key: update.key,
    })
    if (!error || error.code === '23505') {
      setUpdateReads(previous => ({ ...previous, [update.key]: true }))
    } else {
      console.warn('Could not mark update as read:', error.message)
    }
  }

  const handleAnnounce = async () => {
    if (!profile || !isFounder(profile) || announceBusy) return
    const message = announceRef.current.trim()
    if (!message) { notify('Type an announcement first', 'neg'); return }
    setAnnounceBusy(true)
    try {
      const { data, error } = await supabase.functions.invoke('send-new-post-push', {
        body: { announcement: message },
      })
      if (error) throw error
      notify(`Announcement sent to ${data?.sent ?? 0} device${data?.sent === 1 ? '' : 's'} 🔥`, 'pos')
      await loadAll(profile.id)
      announceRef.current = ''
      const box = document.getElementById('announce-text') as HTMLTextAreaElement | null
      if (box) box.value = ''
      setShowAnnounce(false)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not send announcement', 'neg')
    } finally {
      setAnnounceBusy(false)
    }
  }

  const handleComment = async (postId: number, text: string, parentCommentId: number | null = null): Promise<boolean> => {
    if (!profile || !text.trim()) return false
    const { data, error } = await supabase.from('comments').insert({ post_id: postId, user_id: profile.id, text: text.trim(), parent_comment_id: parentCommentId }).select('*').single()
    if (error) { notify(`Could not post comment: ${error.message}`, 'neg'); return false }
    if (data) {
      setComments(c => ({ ...c, [postId]: [...(c[postId] || []), data] }))
      setCommentCounts(c => ({ ...c, [postId]: (c[postId] || 0) + 1 }))
      // Re-read from the database so the open thread always matches the server.
      setTimeout(() => loadCommentsForPost(postId), 0)
      if (parentCommentId) {
        const { error: pushError } = await supabase.functions.invoke('send-new-post-push', { body: { reply_comment_id: data.id } })
        if (pushError) console.warn('Reply push failed:', pushError.message)
      }
      return true
    }
    return false
  }

  const handleCommentVote = async (commentId: number, val: number) => {
    if (!profile) return
    const { error } = await supabase.rpc('cast_comment_vote', { p_comment_id: commentId, p_value: val })
    if (error) { notify(error.message, 'neg'); return }
    setCommentVotes(v => ({ ...v, [commentId]: val }))
    setComments(groups => Object.fromEntries(Object.entries(groups).map(([postId, rows]) => [postId, rows.map((row: any) => row.id === commentId ? { ...row, aura: (row.aura || 0) + val - (commentVotes[commentId] || 0) } : row)])))
    await loadAll(profile.id)
  }

  const loadCommentsForPost = async (postId: number) => {
    const { data, error } = await supabase.from('comments').select('*').eq('post_id', postId).order('created_at', { ascending: true })
    if (error) { notify(`Could not load comments: ${error.message}`, 'neg'); return }
    const rows = data || []
    setComments(c => ({ ...c, [postId]: rows }))
    setCommentCounts(c => ({ ...c, [postId]: rows.length }))
    const ids = rows.map((x: any) => x.id)
    if (ids.length) {
      const { data: votes } = await supabase.from('comment_votes').select('comment_id,value').eq('voter_id', profile!.id).in('comment_id', ids)
      if (votes) setCommentVotes(v => ({ ...v, ...Object.fromEntries(votes.map((x: any) => [x.comment_id, x.value])) }))
    }
  }

  const handleToggleComments = async (postId: number) => {
    const nowOpen = !openComments[postId]
    setOpenComments(o => ({ ...o, [postId]: nowOpen }))
    if (nowOpen) await loadCommentsForPost(postId)
  }

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!profile || !e.target.files?.[0]) return
    const file = await optimizeImage(e.target.files[0], 512, 0.82)
    const ext = imageExt(file)
    const path = `${profile.id}.${ext}`
    const { error: uploadError } = await supabase.storage.from('avatars').upload(path, file, {
      upsert: true,
      cacheControl: '86400',
      contentType: file.type || undefined,
    })
    if (uploadError) { notify(`Photo upload failed: ${uploadError.message}`, 'neg'); return }
    const { data } = supabase.storage.from('avatars').getPublicUrl(path)
    const avatarUrl = `${data.publicUrl}?v=${Date.now()}`
    const { error: profileError } = await supabase.rpc('update_my_profile', { p_patch: { avatar_url: avatarUrl } })
    if (profileError) { notify(profileError.message, 'neg'); return }
    setProfile(p => p ? { ...p, avatar_url: avatarUrl } : p)
    setProfiles(ps => ps.map(p => p.id === profile.id ? { ...p, avatar_url: avatarUrl } : p))
    notify('Photo updated', 'pos')
  }

  const handleBannerUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!profile || !e.target.files?.[0]) return
    const file = await optimizeImage(e.target.files[0], 1600, 0.8)
    const ext = imageExt(file)
    const path = `banner-${profile.id}-${Date.now()}.${ext}`
    const { error: uploadError } = await supabase.storage.from('avatars').upload(path, file, {
      cacheControl: '31536000',
      contentType: file.type || undefined,
    })
    if (uploadError) { notify(uploadError.message, 'neg'); return }
    const { data } = supabase.storage.from('avatars').getPublicUrl(path)
    const bannerUrl = data.publicUrl
    const { error: updateError } = await supabase.rpc('update_my_profile', { p_patch: { banner_url: bannerUrl } })
    if (updateError) { notify(updateError.message, 'neg'); return }
    setProfile(p => p ? { ...p, banner_url: bannerUrl } : p)
    setProfiles(ps => ps.map(p => p.id === profile.id ? { ...p, banner_url: bannerUrl } : p))
    notify('Banner updated', 'pos')
  }

  const handleSaveBio = async () => {
    if (!profile) return
    const bio = bioRef.current
    const { error } = await supabase.rpc('update_my_profile', { p_patch: { bio } })
    if (error) { notify(error.message, 'neg'); return }
    setProfile(p => p ? { ...p, bio } : p)
    setProfiles(ps => ps.map(p => p.id === profile.id ? { ...p, bio } : p))
    setEditingBio(false)
    notify('Bio saved', 'pos')
  }

  const saveProfileCustomization = async (patch: any, message = 'Profile updated') => {
    if (!profile) return
    const { error } = await supabase.rpc('update_my_profile', { p_patch: patch })
    if (error) { notify(error.message, 'neg'); return }
    setProfile(p => p ? { ...p, ...patch } : p)
    setProfiles(ps => ps.map(p => p.id === profile.id ? { ...p, ...patch } : p))
    notify(message, 'pos')
  }

  const toggleBadgeShowcase = async (badge: string) => {
    if (!profile) return
    const current = normalizeShowcasedBadges(profile.showcased_badges)
    let next = current.includes(badge) ? current.filter((x: string) => x !== badge) : [...current, badge]
    if (next.length > 3) next = next.slice(next.length - 3)
    await saveProfileCustomization({ showcased_badges: next }, 'Badge showcase updated')
  }

  const loadLedger = async () => {
    if (!profile) return
    const { data } = await supabase.from('aura_ledger').select('*').eq('user_id', profile.id).order('created_at', { ascending: false }).limit(50)
    if (data) setLedger(data)
  }

  useEffect(() => {
    setShowModalLedger(false)
    setModalLedger([])
  }, [modalProfile?.id])

  const loadPublicLedger = async (userId: string) => {
    const { data, error } = await supabase.from('aura_ledger').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(50)
    if (error) { notify(error.message, 'neg'); return }
    setModalLedger(data || [])
  }

  const handleLogout = async () => {
    await supabase.auth.signOut()
    window.location.href = '/auth'
  }

  const checkedInToday = profile?.last_checkin === auraToday()
  const weeklyPosts = posts.filter(p => p.visibility !== 'friends' && new Date(p.created_at) >= currentWeekStart())
  const topPost = [...weeklyPosts].sort((a, b) => b.aura - a.aura)[0]
  const topPostUser = topPost ? profiles.find(p => p.id === topPost.user_id) : null
  const acceptedFriendIds = new Set(friendships.filter(f => f.status === 'accepted').map(f => f.requester_id === profile?.id ? f.addressee_id : f.requester_id))
  const friendProfiles = profiles.filter(p => acceptedFriendIds.has(p.id))
  const requiredVoteSet = new Set(requiredVoteIds || [])
  const sorted = [...posts]
    .filter(p => requiredVoteSet.has(p.id) || (filter === 'friends' ? acceptedFriendIds.has(p.user_id) : true))
    .filter(p => requiredVoteSet.has(p.id) || (activeHashtag ? hasHashtag(p.text, activeHashtag) : true))
    .sort((a, b) => Number(requiredVoteSet.has(b.id)) - Number(requiredVoteSet.has(a.id)) || (filter === 'trending' ? b.aura - a.aura : new Date(b.created_at).getTime() - new Date(a.created_at).getTime() || b.id-a.id))

  const sharedPost=sharedPostId?posts.find(p=>p.id===sharedPostId&&profiles.some(u=>u.id===p.user_id)):undefined
  const returnToFeed=()=>{setSharedPostId(null);window.history.replaceState({},'',window.location.pathname);window.scrollTo({top:0,behavior:'smooth'})}

  const getBadges = (p: any) => {
    const b = ['🌐 Joined']
    const rank = getAuraRank(p.aura)
    if (rank) b.push(`${rank.icon} ${rank.label}`)
    if (isJester(p, profiles)) b.push('🃏 Jester')
    if (p.streak >= 7) b.push('🔥 Streaker')
    if (p.streak >= 30) b.push('💀 Obsessed')
    if (p.aura >= 1000) b.push('⚡ Legendary')
    if (p.aura >= 500) b.push('👑 Elite')
    if (p.aura < 0) b.push('🤡 ' + (clownCount(p.aura) === 1 ? 'Clown' : clownCount(p.aura) === 2 ? 'Big Clown' : 'Mega Clown'))
    return b
  }

  if (!profile) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: S.bg }}>
      <div style={{ fontSize: 40 }}>🔥</div>
    </div>
  )

  const otherProfiles = profiles.filter(p => p.id !== profile.id)
  const composerProfiles = postVisibility === 'friends' ? friendProfiles : otherProfiles
  const TABS = ['feed', 'wisps', 'leaderboard', 'square', 'friends', 'announcements', 'profile']

  return (
    <div style={{ minHeight: '100vh', width: '100%', maxWidth: '100vw', overflowX: 'hidden', background: S.bg, fontFamily: "'Outfit', sans-serif", color: S.text }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&display=swap');
        * { box-sizing: border-box; margin: 0; padding: 0; }
        html { -webkit-text-size-adjust: 100%; }
        @keyframes toastIn { from { opacity:0; transform:translateX(-50%) translateY(-10px) } to { opacity:1; transform:translateX(-50%) translateY(0) } }
        ::-webkit-scrollbar { width: 4px; }
        ::-webkit-scrollbar-track { background: ${S.bg}; }
        ::-webkit-scrollbar-thumb { background: ${S.border2}; border-radius: 4px; }
        .photo-carousel::-webkit-scrollbar { display: none; }
        .aura-main-nav { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); }
        @media (max-width: 640px) { .aura-main-nav { grid-template-columns:repeat(12,minmax(0,1fr)); } .aura-main-nav > button {grid-column:span 3;} .aura-main-nav > button:nth-child(n+5) {grid-column:span 4;} }
        textarea, input[type="text"], input[type="email"], input[type="password"] {
          direction: ltr !important; unicode-bidi: plaintext !important; text-align: left !important;
        }
      `}</style>

      {toast && (
        <div style={{ position: 'fixed', top: 16, left: '50%', zIndex: 999, pointerEvents: 'none', transform: 'translateX(-50%)', animation: 'toastIn .2s ease', background: toast.type === 'pos' ? S.blue : toast.type === 'neg' ? S.red : '#222', color: '#fff', padding: '9px 20px', borderRadius: 99, fontSize: 13, fontWeight: 500, whiteSpace: 'normal', overflowWrap: 'anywhere', textAlign: 'center', maxWidth: 'calc(100vw - 24px)' }}>{toast.msg}</div>
      )}

      
      {isFounder(profile) && securityOpen && <div role="dialog" aria-modal="true" aria-label="Aura security" style={{position:'fixed',inset:0,zIndex:950,background:S.bg,color:S.text,padding:'max(20px, env(safe-area-inset-top)) 16px 32px',overflowY:'auto'}}>
        <div style={{maxWidth:680,margin:'0 auto'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12}}>
            <h2 style={{fontSize:24,margin:0}}>Aura security</h2>
            <button onClick={()=>setSecurityOpen(false)} style={{background:S.card2,color:S.text,border:'1px solid '+S.border2,borderRadius:10,padding:10}}>Close</button>
          </div>
          <p style={{color:'#aaa',lineHeight:1.5}}>A quick look at whether Aura's recorded scores and balances add up. Checks run every 30 minutes.</p>
          <button onClick={openSecurity} style={{background:S.blue,color:'#fff',border:0,borderRadius:10,padding:'10px 16px'}}>Refresh reports</button>
          {securityError ? <p role="alert" style={{color:'#fca5a5'}}>Could not load reports. Try refreshing.</p> : !securityRows.length ? <p>Loading reports, or no reports available yet.</p> : (() => {
            const latest=securityRows[0]
            const checks=[
              {key:'balance_mismatches',label:'Aura balances',detail:'Accounts whose balance differs from their latest ledger entry.'},
              {key:'post_score_mismatches',label:'Post scores',detail:'Posts whose score differs from recorded votes.'},
              {key:'comment_score_mismatches',label:'Comment scores',detail:'Comments whose score differs from recorded votes.'},
              {key:'duplicate_checkins',label:'Historical check-ins',detail:'Account/day groups with multiple recorded rewards. Includes older records; not proof of cheating.'}
            ]
            const values=checks.map(x=>latest.findings?.[x.key])
            const complete=values.every(v=>typeof v==='number')
            const flagged=values.some(v=>typeof v==='number'&&v>0)
            return <>
              <div style={{background:S.card,border:'1px solid '+S.border2,borderRadius:14,padding:16,marginTop:16}}>
                <strong style={{fontSize:20,color:!complete?'#aaa':flagged?'#fbbf24':'#4ade80'}}>{!complete?'Report incomplete':flagged?'Some records need review':'No discrepancies found'}</strong>
                <p style={{color:'#aaa',fontSize:13,marginBottom:0}}>Last check: {new Date(latest.checked_at).toLocaleString()}</p>
              </div>
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(145px,1fr))',gap:10,marginTop:12}}>
                {checks.map(x=>{const v=latest.findings?.[x.key];return <div key={x.key} style={{background:S.card,border:'1px solid '+S.border2,borderRadius:12,padding:14}}>
                  <div style={{fontWeight:600,fontSize:14}}>{x.label}</div>
                  <div style={{fontSize:30,fontWeight:700,color:typeof v!=='number'?'#aaa':v===0?'#4ade80':'#fbbf24'}}>{typeof v==='number'?v:'—'}</div>
                  <div style={{fontSize:12,color:'#bbb',lineHeight:1.5}}>{x.detail}</div>
                </div>})}
              </div>
              <p style={{fontSize:13,color:'#aaa',lineHeight:1.6}}>A flag means a record needs checking, not that someone hacked Aura. These checks do not detect every attack or monitor activity outside the app.</p>
              <h3>Live activity</h3>
              {securityActivityError && <p>Activity report unavailable.</p>}
              {securityActivity && <>
                <p style={{color:'#aaa',fontSize:12}}>As of {new Date(securityActivity.as_of).toLocaleString()}</p>
                {[
                  ['New accounts (24 hours)','new_accounts_24h'],
                  ['Vote events (24 hours)','votes_24h'],
                  ['Quest claims (24 hours)','claims_24h'],
                  ['Ledger transactions (24 hours)','ledger_entries_24h'],
                  ['Duplicate check-in groups (7 days)','recent_duplicate_checkins']
                ].map(([label,key])=><div key={key} style={{display:'flex',justifyContent:'space-between',padding:12,background:S.card,marginBottom:4,borderRadius:8}}><span>{label}</span><strong>{securityActivity[key]??'Unavailable'}</strong></div>)}
                <h3>Voting activity — last 24 hours</h3>
                <p style={{color:'#aaa',fontSize:13}}>Counts recorded vote events, including vote changes. High activity alone is not abuse.</p>
                {(securityActivity.vote_activity||[]).map((r:any,i:number)=><div key={i} style={{display:'flex',justifyContent:'space-between',padding:10,borderBottom:'1px solid '+S.border}}><span>{r.username}</span><strong>{r.votes}</strong></div>)}
                <h3>Administrative corrections — last 7 days</h3>
                {!(securityActivity.recent_corrections||[]).length && <p>None recorded.</p>}
                {(securityActivity.recent_corrections||[]).map((r:any,i:number)=><div key={i} style={{padding:10,background:S.card,marginBottom:4,borderRadius:8}}><strong>{r.username}: {r.amount>0?'+':''}{r.amount} Aura</strong><div style={{color:'#aaa',fontSize:12}}>{new Date(r.created_at).toLocaleString()}</div></div>)}
                <h3>Balance discrepancies</h3>
                {!(securityActivity.balance_flags||[]).length && <p>No mismatches found.</p>}
                {(securityActivity.balance_flags||[]).map((r:any,i:number)=><p key={i}>{r.username}: balance {r.balance}, ledger {r.ledger_balance}</p>)}
              </>}
              <h3>Recent reports</h3>
              {securityRows.map((r,i)=><details key={i} style={{background:S.card,border:'1px solid '+S.border2,padding:12,marginTop:8,borderRadius:10}}>
                <summary style={{cursor:'pointer',lineHeight:1.5}}>{new Date(r.checked_at).toLocaleString()} · {Object.values(r.findings||{}).some(v=>typeof v==='number'&&v>0)?'Review needed':'No flags recorded'}</summary>
                {checks.map(x=><div key={x.key} style={{display:'flex',justifyContent:'space-between',gap:10,padding:'8px 0',borderBottom:'1px solid '+S.border}}><span>{x.label}</span><strong>{String(r.findings?.[x.key]??'Not checked')}</strong></div>)}
              </details>)}
            </>
          })()}
        </div>
      </div>}
      {showPushReminder && !activeUpdate && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 900, background: 'rgba(0,0,0,.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div role="dialog" aria-modal="true" aria-labelledby="push-reminder-title" style={{ width: '100%', maxWidth: 400, background: S.card, border: '1px solid '+S.border2, borderRadius: 20, padding: 22 }}>
            <h2 id="push-reminder-title" style={{ fontSize: 22, marginBottom: 10 }}>{secondPushReminder ? 'cmon bruh I saw you reject notifications- but you need them on!' : 'Stay connected to Aura'}</h2>
            <p style={{ color: S.text2, fontSize: 14, lineHeight: 1.6, marginBottom: 16 }}>Enable push notifications so you don't miss new posts, game challenges, or when it's your turn to play.</p>
            <p style={{ color: S.text2, fontSize: 12, marginBottom: 16 }}>On iPhone, add Aura to your Home Screen and open it from there to enable notifications.</p>
            <button disabled={pushBusy || reminderBusy || pushEnabled} onClick={enablePushNotifications} style={{ width: '100%', padding: 12, border: 0, borderRadius: 10, background: S.blue, color: '#fff', fontWeight: 700 }}>{pushEnabled ? 'Notifications enabled' : pushBusy ? 'Enabling...' : secondPushReminder ? 'Enable :)' : 'Enable notifications'}</button>
            <button disabled={reminderBusy || pushBusy} onClick={dismissPushReminder} style={{ width: '100%', marginTop: 10, padding: 10, border: 0, background: 'transparent', color: S.text2, cursor: 'pointer' }}>{reminderBusy ? 'Saving...' : pushEnabled ? 'Done' : secondPushReminder ? 'don’t enable :(' : 'Not now'}</button>
          </div>
        </div>
      )}

      {activeUpdate && (
        <div onClick={() => setActiveUpdate(null)} style={{ position: 'fixed', inset: 0, zIndex: 850, background: 'rgba(0,0,0,.88)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 500, maxHeight: '90vh', overflowY: 'auto', borderRadius: 20, background: '#121212', border: '1px solid #3a4e68', boxShadow: '0 24px 80px rgba(0,0,0,.65)' }}>
            <div style={{ padding: '18px 18px 14px', borderBottom: '1px solid #2a2a2a', background: 'linear-gradient(145deg,#17263b,#121212)', borderRadius: '20px 20px 0 0' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ color: '#8ab8ff', fontSize: 10, fontWeight: 900, letterSpacing: 1.1 }}>{activeUpdate.title}</div>
                  <div style={{ fontSize: 23, fontWeight: 900, marginTop: 3 }}>{activeUpdate.heading}</div>
                  <div style={{ fontSize: 11, color: '#7f8b99', lineHeight: 1.5, marginTop: 5 }}>{activeUpdate.intro}</div>
                </div>
                <button onClick={() => setActiveUpdate(null)} style={{ border: 0, background: 'transparent', color: '#888', fontSize: 24, cursor: 'pointer' }}>×</button>
              </div>
            </div>
            <div style={{ padding: 18 }}>
              {activeUpdate.features.map(([icon, title, body]) => (
                <div key={title} style={{ display: 'flex', gap: 10, padding: '11px 0', borderBottom: '1px solid #242424' }}>
                  <div style={{ width: 34, height: 34, flex: '0 0 auto', borderRadius: 10, background: '#1b2635', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9bc4fb', fontSize: icon === '2×' ? 12 : 18, fontWeight: 900 }}>{icon}</div>
                  <div><div style={{ fontSize: 13, fontWeight: 900 }}>{title}</div><div style={{ fontSize: 10, color: '#777', lineHeight: 1.5, marginTop: 3 }}>{body}</div></div>
                </div>
              ))}
              <button onClick={() => setActiveUpdate(null)} style={{ width: '100%', marginTop: 15, padding: '10px 12px', borderRadius: 10, border: 0, background: S.blue, color: '#fff', fontWeight: 900, cursor: 'pointer' }}>Got it</button>
            </div>
          </div>
        </div>
      )}

      {modalProfile && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.88)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
          onClick={() => { setModalProfile(null); setEditingBio(false); setShowModalLedger(false); setModalLedger([]) }}>
          <div onClick={e => e.stopPropagation()} style={{ background: S.card, border: `1px solid ${S.border}`, borderRadius: 20, width: '100%', maxWidth: 440, maxHeight: '88vh', overflowY: 'auto' }}>
            <div style={{ height: 90, background: clownCount(modalProfile.aura) > 0 ? `repeating-linear-gradient(45deg,${S.redDim} 0,${S.redDim} 12px,${S.card} 12px,${S.card} 24px)` : `linear-gradient(135deg, ${S.blueDim}, ${S.card})`, backgroundImage: modalProfile.banner_url ? `url(${modalProfile.banner_url})` : undefined, backgroundSize: 'cover', backgroundPosition: 'center', borderRadius: '20px 20px 0 0', position: 'relative' }}>
              <button onClick={() => { setModalProfile(null); setShowModalLedger(false); setModalLedger([]) }} style={{ position: 'absolute', top: 12, right: 12, width: 30, height: 30, borderRadius: '50%', background: 'rgba(0,0,0,.5)', border: `1px solid ${S.border2}`, cursor: 'pointer', fontSize: 14, color: '#fff' }}>✕</button>
            </div>
            <div style={{ padding: '0 20px 24px', marginTop: -22 }}>
              <Av p={modalProfile} size={54} />
              <ProfileStyleShowcase
                p={modalProfile}
                postRecord={allTimePostRecord}
                pinnedPost={posts.find(x => x.id === modalProfile.pinned_post_id && x.user_id === modalProfile.id)}
                badges={modalProfile.showcased_badges?.length ? normalizeShowcasedBadges(modalProfile.showcased_badges).filter(b => getBadges(modalProfile).includes(b)) : getBadges(modalProfile).slice(0, 3)}
              />
              <div style={{ marginTop: 10, marginBottom: 2, fontWeight: 700, fontSize: 20, color: usernameColor(modalProfile) }}>
                {modalProfile.username} {isFounder(modalProfile) && '🐐'} {isJester(modalProfile, profiles) && '🃏'} {clownCount(modalProfile.aura) > 0 && '🤡'.repeat(clownCount(modalProfile.aura))}
              </div>
              {isFounder(modalProfile) && <div style={{ marginBottom: 8 }}><FounderTag p={modalProfile} /></div>}
              {(auraRankTitle(modalProfile.aura) || isJester(modalProfile, profiles)) && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                {auraRankTitle(modalProfile.aura) && <span style={{ fontSize: 12, fontWeight: 700, color: profileAccent(modalProfile) }}>{auraRankIcon(modalProfile.aura)} {auraRankTitle(modalProfile.aura)}</span>}
                {isJester(modalProfile, profiles) && <span style={{ fontSize: 12, fontWeight: 700, color: S.fire }}>🃏 Jester</span>}
              </div>}
              {modalProfile.bio && <p style={{ fontSize: 13, color: S.text2, marginBottom: 14, lineHeight: 1.55 }}>{modalProfile.bio}</p>}
              <div style={{ display: 'flex', gap: 24, margin: '14px 0' }}>
                {[
                  { label: 'Aura', val: fmtAura(modalProfile.aura), color: modalProfile.aura >= 0 ? S.blue : S.red },
                  { label: 'All-time', val: fmtAura(modalProfile.aura_all_time || 0), color: S.fire },
                  { label: 'Streak', val: `🔥${modalProfile.streak}`, color: S.text },
                  { label: 'Posts', val: posts.filter(p => p.user_id === modalProfile.id).length, color: S.text },
                ].map(s => (
                  <div key={s.label}>
                    <div style={{ fontFamily: 'monospace', fontSize: 18, fontWeight: 700, color: s.color }}>{s.val}</div>
                    <div style={{ fontSize: 10, color: S.text3, marginTop: 2 }}>{s.label}</div>
                  </div>
                ))}
              </div>
              <div style={{ marginBottom: 14 }}>
                <button onClick={async () => {
                  const next = !showModalLedger
                  setShowModalLedger(next)
                  if (next) await loadPublicLedger(modalProfile.id)
                }} style={{ padding: '7px 14px', borderRadius: 9, border: `1px solid ${S.border2}`, background: showModalLedger ? S.blue : 'transparent', color: showModalLedger ? '#fff' : S.text2, cursor: 'pointer', fontWeight: 600 }}>
                  📒 {showModalLedger ? 'Hide Ledger' : 'View Ledger'}
                </button>
              </div>
              {showModalLedger && (
                <div style={{ background: S.card2, border: `1px solid ${S.border}`, borderRadius: 12, padding: '4px 12px 8px', marginBottom: 16 }}>
                  {modalLedger.length === 0 && <p style={{ fontSize: 12, color: S.text3, padding: '8px 0' }}>No transactions yet.</p>}
                  {modalLedger.map(e => (
                    <div key={e.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '9px 0', borderBottom: `1px solid ${S.border}` }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12, color: S.text, overflowWrap: 'anywhere' }}>{e.description}</div>
                        <div style={{ fontSize: 10, color: S.text3, marginTop: 2 }}>{timeAgo(e.created_at)}</div>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 700, color: e.amount >= 0 ? S.blue : S.red }}>{e.amount >= 0 ? '+' : ''}{e.amount}</div>
                        <div style={{ fontFamily: 'monospace', fontSize: 10, color: S.text3 }}>bal: {e.balance_after}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {modalProfile.id !== profile.id && (() => {
                const friendship = friendshipWith(modalProfile.id)
                const incoming = friendship?.status === 'pending' && friendship.addressee_id === profile.id
                return (
                  <div style={{ marginBottom: 14 }}>
                    {!friendship && <button onClick={() => handleFriend(modalProfile.id, 'request')} style={{ padding: '7px 14px', borderRadius: 9, border: `1px solid ${S.blue}`, background: S.blueDim, color: S.blue, cursor: 'pointer', fontWeight: 600 }}>＋ Add friend</button>}
                    {incoming && <button onClick={() => handleFriend(modalProfile.id, 'accept')} style={{ padding: '7px 14px', borderRadius: 9, border: 'none', background: S.blue, color: '#fff', cursor: 'pointer', fontWeight: 600 }}>Accept friend request</button>}
                    {friendship?.status === 'pending' && !incoming && <span style={{ fontSize: 12, color: S.text3 }}>Friend request pending</span>}
                    {friendship?.status === 'accepted' && <button onClick={() => handleFriend(modalProfile.id, 'remove')} style={{ padding: '7px 14px', borderRadius: 9, border: `1px solid ${S.border2}`, background: 'transparent', color: S.text2, cursor: 'pointer' }}>✓ Friends · Remove</button>}
                  </div>
                )
              })()}
              {modalProfile.id !== profile.id && (
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 11, color: S.text3, marginBottom: 8, textTransform: 'uppercase', letterSpacing: 1 }}>Rate their vibe</div>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {VOTE_OPTS.map(v => {
                      const active = profileVotes[modalProfile.id] === v
                      const neg = v < 0
                      return (
                        <button key={v} onClick={() => handleProfileVote(modalProfile.id, v)} style={{ padding: '5px 9px', borderRadius: 7, fontSize: 11, fontWeight: 700, fontFamily: 'monospace', cursor: 'pointer', border: `1px solid ${active ? 'transparent' : S.border2}`, background: active ? (neg ? S.red : S.blue) : S.card2, color: active ? '#fff' : (neg ? S.red : S.blue) }}>{v > 0 ? `+${v}` : v}</button>
                      )
                    })}
                    <input ref={profileCustomVoteRef} defaultValue="" inputMode="numeric" placeholder="Custom" aria-label="Custom profile Aura vote"
                      style={{ width: 58, padding: '5px 6px', borderRadius: 7, border: `1px solid ${S.border2}`, background: S.card2, color: S.text, fontSize: 10, fontFamily: 'monospace', textAlign: 'center', letterSpacing: 0 }} />
                    <button
                      onClick={() => {
                        const v = Number(profileCustomVoteRef.current?.value || '')
                        if (Number.isInteger(v) && v !== 0 && Math.abs(v) <= 100) handleProfileVote(modalProfile.id, v)
                        else notify('Vote must be a whole number from -100 to 100, not 0', 'neg')
                      }}
                      style={{ padding: '5px 9px', borderRadius: 7, fontSize: 10, fontWeight: 700, border: `1px solid ${S.border2}`, background: 'transparent', color: S.text2, cursor: 'pointer' }}>Vote</button>
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 18 }}>
                {getBadges(modalProfile).map(b => (
                  <span key={b} style={{ fontSize: 11, padding: '3px 10px', borderRadius: 20, background: S.card2, border: `1px solid ${S.border2}`, color: S.text2 }}>{b}</span>
                ))}
              </div>
              <StarredWisps userId={modalProfile.id} me={profile.id} state={wisps} profiles={profiles} />
              <div style={{ fontSize: 11, color: S.text3, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 10 }}>Posts</div>
              {posts.filter(p => p.user_id === modalProfile.id).length === 0 && <p style={{ fontSize: 13, color: S.text3 }}>No posts yet.</p>}
              {posts.filter(p => p.user_id === modalProfile.id).map(p => (
                <div key={p.id} style={{ background: S.card2, borderRadius: 10, padding: '10px 13px', marginBottom: 8 }}>
                  <p style={{ fontSize: 13, color: '#ccc', marginBottom: 6, lineHeight: 1.5 }}>{p.text}</p>
                  {p.image_url && (
                    isOptimizedPostImage(p.image_url)
                      ? <img src={p.image_url} alt="post" loading="lazy" decoding="async" style={{ width: '100%', borderRadius: 8, marginBottom: 6, maxHeight: 200, objectFit: 'contain', background: S.card }} />
                      : <div style={{ width: '100%', borderRadius: 8, marginBottom: 6, padding: '18px 10px', background: S.card, color: S.text3, textAlign: 'center', fontSize: 11 }}>📷 Older full-size photo</div>
                  )}
                  <span style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 700, color: p.aura >= 0 ? S.blue : S.red }}>{fmtAura(p.aura)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <div style={{ position: 'sticky', top: 0, zIndex: 50, background: S.bg, borderBottom: `1px solid ${S.border}`, padding: '0 16px', height: 56, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <span style={{ fontSize: 22 }}>🔥</span>
          <span style={{ fontWeight: 700, fontSize: 20, letterSpacing: -.5, color: S.text }}>aura</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontFamily: 'monospace', fontSize: 14, fontWeight: 700, color: profile.aura >= 0 ? S.blue : S.red }}>
            {clownCount(profile.aura) > 0 ? '🤡 ' : ''}{fmtAura(profile.aura)}
          </span>
          <button title="Refresh Aura" aria-label="Refresh Aura" onClick={async () => { await loadAll(profile.id); notify('Refreshed', 'pos') }}
            style={{ width: 34, height: 34, borderRadius: '50%', border: `1px solid ${S.border2}`, background: 'transparent', color: S.text2, fontSize: 17, cursor: 'pointer' }}>↻</button>
          <button onClick={handleCheckIn} disabled={checkedInToday} style={{ padding: '7px 14px', borderRadius: 20, fontSize: 12, fontWeight: 600, border: `1px solid ${checkedInToday ? S.border : S.blue}`, cursor: checkedInToday ? 'default' : 'pointer', background: checkedInToday ? 'transparent' : S.blue, color: checkedInToday ? S.text3 : '#fff' }}>
            {checkedInToday ? '✓ Checked in' : '🔥 Check in'}
          </button>
          <button onClick={handleLogout} style={{ fontSize: 12, color: S.text3, background: 'none', border: 'none', cursor: 'pointer' }}>Log out</button>
        </div>
      </div>

      <div style={{ background: S.card, borderBottom: `1px solid ${S.border}`, padding: '8px 16px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: S.text2, flexWrap: 'wrap' }}>
        <span>🏆</span>
        <span style={{ fontFamily: 'monospace', fontWeight: 700, color: S.text }}>{taxBucket.toFixed(1)} aura</span>
        <span style={{ color: S.border2 }}>·</span>
        <span>in the weekly prize pool · funded by clown tax + 1,000+ redistribution · top post wins Monday 00:00 UTC</span>
        {topPostUser && <><span style={{ color: S.border2 }}>·</span><span style={{ color: usernameColor(topPostUser) }}>👑 {topPostUser.username} leading</span></>}
      </div>

      <div className="aura-main-nav" style={{ background: S.card, borderBottom: `1px solid ${S.border}` }}>
        {TABS.map(t => (
          <button key={t} onClick={() => { setTab(t); if(t==='wisps') void wisps.refresh() }} style={{ position: 'relative', minWidth: 0, padding: '12px 5px', fontSize: 12, fontWeight: tab === t ? 700 : 500, color: tab === t ? S.text : S.text3, background: tab === t ? S.card2 : 'transparent', border: 'none', borderBottom: tab === t ? `2px solid ${S.blue}` : '2px solid transparent', cursor: 'pointer', whiteSpace: 'normal', lineHeight: 1.15 }}>
            {t === 'square' ? 'Aura Square' : t === 'announcements' ? 'Announcements' : t.charAt(0).toUpperCase() + t.slice(1)}
            {t === 'wisps' && wisps.unread > 0 && <span aria-label={`${wisps.unread} unwatched Wisps`} style={{ position: 'absolute', top: 6, right: 7, width: 10, height: 10, borderRadius: '50%', background: S.red, border: `1px solid ${S.card}`, boxShadow: '0 0 6px #ef444488' }} />}
            {t === 'square' && (unreadLetters + unreadGameNotifications) > 0 && <span style={{ position: 'absolute', top: 6, right: 7, minWidth: 17, height: 17, padding: '0 4px', borderRadius: 99, background: S.red, color: '#fff', border: `2px solid ${S.card}`, fontSize: 9, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{unreadLetters + unreadGameNotifications}</span>}
            {t === 'announcements' && APP_UPDATES.some(update => updateReads[update.key] === false) && <span aria-label="Unread update" style={{ position: 'absolute', top: 7, right: 8, width: 10, height: 10, borderRadius: '50%', background: S.red, border: `2px solid ${S.card}`, boxShadow: '0 0 0 1px rgba(239,68,68,.25)' }} />}
          </button>
        ))}
      </div>

      <div style={{ maxWidth: tab === 'square' ? 820 : 600, margin: '0 auto', padding: 14 }}>

        {tab === 'wisps' && <AuraWisps profile={profile} profiles={profiles} state={wisps} onProfile={setModalProfile} />}
        {tab==='feed'&&sharedPostId!==null&&<>
          <Card style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:12,marginBottom:10}}>
            <div><div style={{fontWeight:800}}>Shared Aura post</div><div style={{fontSize:11,color:S.text3}}>Members only · original visibility rules apply</div></div>
            <button onClick={returnToFeed} style={{padding:'7px 10px',border:'1px solid '+S.border2,borderRadius:8,color:S.text2,background:S.card2,cursor:'pointer'}}>Back to feed</button>
          </Card>
          {sharedPost?<PostCard post={sharedPost} profile={profile} profiles={profiles} friendProfiles={friendProfiles} myVote={myVotes[sharedPost.id]}
            comments={comments[sharedPost.id]||[]} commentCount={commentCounts[sharedPost.id]||0} isCommentsOpen={openComments[sharedPost.id]||false} tags={postTags[sharedPost.id]||[]} calloutTargetIds={postCalloutTargets[sharedPost.id]||[]} commentVotes={commentVotes} postVotes={allPostVotes.filter(v=>v.post_id===sharedPost.id)} onVote={handleVote} onCommentVote={handleCommentVote} onOpenProfile={setModalProfile} onToggleComments={handleToggleComments} onComment={handleComment} onEdit={handleEditPost} onLoadVotes={loadVotesForPost} onHashtag={tag=>{returnToFeed();setActiveHashtag(normalizeHashtag(tag));setFilter('recent')}}/>:<Card style={{padding:24,textAlign:'center',color:S.text2}}>{sharedLoaded?'This post is unavailable or not shared with you.':'Loading shared post…'}</Card>}
        </>}
        {tab === 'feed' && sharedPostId===null && <>
          {composing ? (
            <Card style={{ padding: 16, marginBottom: 10 }}>
              <div inert={posting}>
              <div style={{ display: 'flex', gap: 11, marginBottom: 12 }}>
                <Av p={profile} size={36} />
                <textarea id="post-textarea" defaultValue={draftRef.current} onChange={e => { draftRef.current = e.target.value }} placeholder="what happened?" rows={3} dir="ltr" autoComplete="off"
                  style={{ flex: 1, border: 'none', background: 'transparent', color: S.text, fontSize: 16, lineHeight: 1.6, resize: 'none', fontFamily: 'inherit', outline: 'none', direction: 'ltr', unicodeBidi: 'plaintext', textAlign: 'left' } as any} />
              </div>
              <div style={{ display: 'flex', gap: 7, alignItems: 'center', flexWrap: 'wrap', marginBottom: 11, padding: '8px 10px', borderRadius: 10, background: S.card2 }}>
                <span style={{ fontSize: 10, color: S.text3, fontWeight: 700, textTransform: 'uppercase', letterSpacing: .7 }}>Who can see this?</span>
                {(['public', 'friends'] as const).map(v => (
                  <button key={v} type="button" onClick={() => { setPostVisibility(v); if (v === 'friends') { setSelectedTags(t => t.filter(id => acceptedFriendIds.has(id))); setSelectedCalloutTargets(t => t.filter(id => acceptedFriendIds.has(id))) } }} style={{ padding: '5px 9px', borderRadius: 20, border: `1px solid ${postVisibility === v ? S.blue : S.border2}`, background: postVisibility === v ? S.blueDim : 'transparent', color: postVisibility === v ? S.blue : S.text2, fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                    {v === 'public' ? 'Everyone' : `Friends only (${friendProfiles.length})`}
                  </button>
                ))}
              </div>
              {postVisibility === 'friends' && <div style={{ fontSize: 10, color: S.text3, margin: '-5px 2px 10px' }}>Only accepted friends can load, vote on, or comment on this post. It will not compete for the public weekly prize.</div>}
              {postImages.length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: postImages.length === 1 ? '1fr' : 'repeat(3, minmax(0, 1fr))', gap: 6, marginBottom: 10 }}>
                  {postImages.map((file, index) => (
                    <div key={file.name + file.lastModified + index} style={{ position: 'relative' }}>
                      <PostPhotoPreview file={file} index={index} height={postImages.length === 1 ? 200 : 110} />
                      <button onClick={() => setPostImages(images => images.filter((_, i) => i !== index))} style={{ position: 'absolute', top: 6, right: 6, background: 'rgba(0,0,0,.7)', border: 'none', color: '#fff', borderRadius: '50%', width: 24, height: 24, cursor: 'pointer', fontSize: 12 }}>✕</button>
                    </div>
                  ))}
                </div>
              )}
              {selectedTags.length > 0 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                  {selectedTags.map(id => {
                    const u = profiles.find(p => p.id === id)
                    return u ? (
                      <span key={id} style={{ fontSize: 12, color: usernameColor(u), background: S.blueDim, padding: '3px 10px', borderRadius: 20, display: 'flex', alignItems: 'center', gap: 5 }}>
                        📍 {u.username}
                        <span onClick={() => setSelectedTags(t => t.filter(x => x !== id))} style={{ cursor: 'pointer', opacity: .7 }}>✕</span>
                      </span>
                    ) : null
                  })}
                </div>
              )}
              <div style={{ marginBottom: 10 }}>
                <button onClick={() => { setCalloutMode(v => !v); setShowTagPicker(true) }}
                  style={{ padding: '7px 11px', borderRadius: 9, border: `1px solid ${calloutMode ? S.fire : S.border2}`, background: calloutMode ? '#2a1b12' : 'transparent', color: calloutMode ? S.fire : S.text2, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                  📣 {calloutMode ? 'Call out ON' : 'Call out'}
                </button>
                {calloutMode && (
                  <div style={{ display: 'flex', gap: 7, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 11, color: S.text3 }}>What kind of callout?</span>
                    <button onClick={() => setCalloutSentiment('good')} style={{ padding: '6px 10px', borderRadius: 8, border: `1px solid ${calloutSentiment === 'good' ? '#22c55e' : S.border2}`, background: calloutSentiment === 'good' ? '#12351d' : 'transparent', color: calloutSentiment === 'good' ? '#98e8ae' : S.text2, cursor: 'pointer' }}>🙂 Good</button>
                    <button onClick={() => setCalloutSentiment('bad')} style={{ padding: '6px 10px', borderRadius: 8, border: `1px solid ${calloutSentiment === 'bad' ? S.red : S.border2}`, background: calloutSentiment === 'bad' ? S.redDim : 'transparent', color: calloutSentiment === 'bad' ? '#ffb4b4' : S.text2, cursor: 'pointer' }}>😡 Bad</button>
                    <span style={{ fontSize: 10, color: S.text3 }}>Choose one or more callout targets. Normal tags stay separate.</span>
                    <div style={{ position: 'relative', width: '100%' }}>
                      <button onClick={() => { setShowCalloutPicker(!showCalloutPicker); setShowTagPicker(false) }} style={{ padding: '6px 10px', borderRadius: 8, border: `1px solid ${selectedCalloutTargets.length ? S.fire : S.border2}`, background: selectedCalloutTargets.length ? '#2a1b12' : 'transparent', color: selectedCalloutTargets.length ? S.fire : S.text2, cursor: 'pointer', fontSize: 11 }}>
                        🎯 {selectedCalloutTargets.length ? `${selectedCalloutTargets.length} callout target${selectedCalloutTargets.length === 1 ? '' : 's'}` : 'Choose callout target'}
                      </button>
                      {showCalloutPicker && (
                        <TagPicker profiles={composerProfiles} selected={selectedCalloutTargets}
                          onToggle={id => {
                            setSelectedCalloutTargets(t => t.includes(id) ? t.filter(x => x !== id) : [...t, id])
                            setShowCalloutPicker(false)
                          }} />
                      )}
                    </div>
                  </div>
                )}
              </div>
              <div style={{ position: 'relative' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <label style={{ cursor: postImages.length >= 3 ? 'default' : 'pointer', color: postImages.length ? S.blue : S.text3, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 8, border: `1px solid ${postImages.length ? S.blue : S.border}`, background: postImages.length ? S.blueDim : 'transparent', opacity: postImages.length >= 3 ? .7 : 1 }}>
                      📷 {postImages.length ? `${postImages.length}/3 photos` : 'Add photos'}
                      <input ref={postImageRef} type="file" accept="image/*" multiple disabled={postImages.length >= 3} style={{ display: 'none' }} onChange={e => {
                        const picked = Array.from(e.target.files || [])
                        const remaining = Math.max(0, 3 - postImages.length)
                        if (picked.length > remaining) notify('You can add up to 3 photos per post', 'neg')
                        setPostImages(images => [...images, ...picked.slice(0, remaining)])
                        e.currentTarget.value = ''
                      }} />
                    </label>
                    <button onClick={() => setShowTagPicker(!showTagPicker)} style={{ cursor: 'pointer', color: selectedTags.length > 0 ? S.blue : S.text3, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 8, border: `1px solid ${selectedTags.length > 0 ? S.blue : S.border}`, background: selectedTags.length > 0 ? S.blueDim : 'transparent' }}>
                      📍 {selectedTags.length > 0 ? `${selectedTags.length} tagged` : 'Tag people'}
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button onClick={() => { setComposing(false); draftRef.current = ''; setPostImages([]); setSelectedTags([]); setSelectedCalloutTargets([]); setShowCalloutPicker(false); setCalloutMode(false); setCalloutSentiment('good') }} style={{ padding: '7px 16px', borderRadius: 10, fontSize: 13, border: `1px solid ${S.border2}`, background: 'transparent', color: S.text2, cursor: 'pointer' }}>Cancel</button>
                    <button onClick={handlePost} disabled={posting} style={{ padding: '7px 18px', borderRadius: 10, fontSize: 13, fontWeight: 600, border: 'none', background: posting ? S.border : S.blue, color: posting ? S.text3 : '#fff', cursor: posting ? 'default' : 'pointer' }}>
                      {posting ? 'Posting…' : 'Post'}
                    </button>
                  </div>
                </div>
                {showTagPicker && (
                  <TagPicker profiles={composerProfiles} selected={selectedTags}
                    onToggle={id => setSelectedTags(t => t.includes(id) ? t.filter(x => x !== id) : [...t, id])} />
                )}
              </div>
              </div>
              {posting && <div role="status" aria-live="polite" style={{ marginTop: 10, color: S.blue, fontSize: 13 }}>{postStage}</div>}
            </Card>
          ) : (
            <button onClick={openComposer} disabled={checkingParticipation} style={{ width: '100%', background: S.card, border: `1px solid ${S.border}`, borderRadius: 16, padding: '13px 16px', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 11, cursor: 'pointer' }}>
              <Av p={profile} size={34} />
              <span style={{ fontSize: 14, color: S.text3 }}>what happened today? 🔥</span>
            </button>
          )}
          {activeHashtag && <Card style={{ padding: '10px 12px', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 9, border: '1px solid #315c8f', background: '#101d2b' }}>
            <div style={{ flex: 1 }}><div style={{ color: '#78b7ff', fontWeight: 900, fontSize: 13 }}>#{activeHashtag}</div><div style={{ color: S.text3, fontSize: 10, marginTop: 2 }}>{sorted.length} matching post{sorted.length === 1 ? '' : 's'}</div></div>
            <button onClick={() => { setActiveHashtag(null); setVisibleFeedPosts(40) }} style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid #34577e', background: 'transparent', color: '#8cc2ff', fontWeight: 800, cursor: 'pointer' }}>Clear hashtag</button>
          </Card>}
          <div style={{ display: 'flex', gap: 7, marginBottom: 14 }}>
            {['recent', 'trending', 'friends'].map(f => (
              <button key={f} onClick={() => { setFilter(f); setVisibleFeedPosts(40) }} style={{ padding: '6px 16px', borderRadius: 20, fontSize: 12, fontWeight: 500, border: `1px solid ${filter === f ? S.blue : S.border2}`, background: filter === f ? S.blueDim : 'transparent', color: filter === f ? S.blue : S.text2, cursor: 'pointer' }}>
                {f === 'trending' ? '🔥 Trending' : f === 'friends' ? '👥 Friends' : 'Recent'}
              </button>
            ))}
          </div>
          {requiredVoteIds && requiredVoteIds.length > 0 && <div role="status" style={{padding:13,marginBottom:10,borderRadius:12,border:'1px solid #607eb0',background:'#17263b',color:'#dbe9ff'}}>
            <div style={{fontSize:14,fontWeight:800}}>Vote on {requiredVoteIds.length} more {requiredVoteIds.length===1?'post':'posts'} to unlock posting</div>
            <div style={{fontSize:12,marginTop:5,lineHeight:1.5}}>The required posts are highlighted below. Any upvote or downvote counts. Your existing votes already count.</div>
            <button onClick={()=>refreshRequiredVotes(true)} style={{marginTop:8,padding:'7px 10px',borderRadius:8,border:'1px solid #607eb0',background:'transparent',color:'#dbe9ff',fontSize:12,cursor:'pointer'}}>Refresh required posts</button>
          </div>}
          {sorted.length === 0 && <p style={{ color: S.text3, fontSize: 14, textAlign: 'center', padding: '40px 0' }}>No posts yet. Be the first 👆</p>}
          {sorted.slice(0, visibleFeedPosts).map(p => (
            <div key={p.id} style={requiredVoteSet.has(p.id)?{border:'2px solid #659aff',borderRadius:17,padding:3,marginBottom:10}:undefined}>
            {requiredVoteSet.has(p.id) && <div style={{padding:'8px 10px',fontSize:12,color:'#9fc5ff',fontWeight:800}}>Vote needed before posting</div>}
            <PostCard post={p} profile={profile} profiles={profiles} friendProfiles={friendProfiles} myVote={myVotes[p.id]}
              comments={comments[p.id] || []} commentCount={commentCounts[p.id] || 0}
              isCommentsOpen={openComments[p.id] || false} tags={postTags[p.id] || []} calloutTargetIds={postCalloutTargets[p.id] || []} commentVotes={commentVotes} postVotes={allPostVotes.filter(v => v.post_id === p.id)}
              onVote={handleVote} onCommentVote={handleCommentVote} onOpenProfile={setModalProfile}
              onToggleComments={handleToggleComments} onComment={handleComment} onEdit={handleEditPost} onLoadVotes={loadVotesForPost}
              onHashtag={tag => { setActiveHashtag(normalizeHashtag(tag)); setFilter('recent'); setVisibleFeedPosts(40); setTab('feed'); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
            </div>
          ))}
          {visibleFeedPosts < sorted.length && (
            <button onClick={() => setVisibleFeedPosts(n => n + 40)}
              style={{ width: '100%', padding: '11px 14px', margin: '4px 0 12px', borderRadius: 12, border: `1px solid ${S.border2}`, background: S.card, color: S.text2, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
              Load older posts
            </button>
          )}
        </>}

        {tab === 'square' && <AuraSquare
          profile={profile}
          profiles={profiles}
          friendships={friendships}
          initialRecipientId={squareRecipientId}
          onRecipientHandled={() => setSquareRecipientId(null)}
          onUnreadChange={setUnreadLetters}
          onOpenProfile={setModalProfile}
          profileVotes={profileVotes}
          onVote={handleProfileVote}
          notify={notify}
        />}

        {tab === 'leaderboard' && <>
          <div style={{ display: 'flex', gap: 7, marginBottom: 14, alignItems: 'center', flexWrap: 'wrap' }}>
            {['people', 'posts'].map(t => (
              <button key={t} onClick={() => setLbTab(t)} style={{ padding: '6px 16px', borderRadius: 20, fontSize: 12, fontWeight: 500, border: `1px solid ${lbTab === t ? S.blue : S.border2}`, background: lbTab === t ? S.blueDim : 'transparent', color: lbTab === t ? S.blue : S.text2, cursor: 'pointer' }}>
                {t === 'posts' ? '🔥 Posts' : '👤 People'}
              </button>
            ))}
            <button onClick={() => setLbTab('bank')} style={{ marginLeft: 'auto', padding: '6px 12px', borderRadius: 9, fontSize: 11, fontWeight: 700, border: `1px solid ${lbTab === 'bank' ? S.blue : S.border2}`, background: lbTab === 'bank' ? S.blueDim : 'transparent', color: lbTab === 'bank' ? S.blue : S.text2, cursor: 'pointer' }}>🏦 Bank</button>
          </div>
          {lbTab === 'people' && [...profiles].sort((a, b) => b.aura - a.aura).map((u, i) => {
            const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : null
            const cc = clownCount(u.aura)
            return (
              <Card key={u.id} style={{ padding: '13px 16px', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer', border: u.id === profile.id ? `1px solid ${S.blue}` : `1px solid ${S.border}` }}
                onClick={() => setModalProfile(u)}>
                <div style={{ width: 28, textAlign: 'center', fontSize: medal ? 18 : 13, color: S.text3, fontWeight: 700, flexShrink: 0 }}>{medal || i + 1}</div>
                <Av p={u} size={38} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, color: usernameColor(u), display: 'flex', alignItems: 'center', gap: 6 }}>
                    {u.username}
                    {isFounder(u) && <span title="Father Aura · Founder" style={{ fontSize: 13 }}>🐐</span>}
                    {u.id === profile.id && <span style={{ fontSize: 10, color: S.blue, background: S.blueDim, padding: '1px 6px', borderRadius: 4 }}>you</span>}
                    {cc > 0 && <span>{'🤡'.repeat(cc)}</span>}
                  </div>
                  <div style={{ fontSize: 11, color: S.text3, marginTop: 2 }}>🔥 {u.streak} day streak · all-time {fmtAura(u.aura_all_time || 0)}</div>
                </div>
                <div style={{ fontFamily: 'monospace', fontSize: 15, fontWeight: 700, color: u.aura >= 0 ? S.blue : S.red }}>{fmtAura(u.aura)}</div>
              </Card>
            )
          })}
          {lbTab === 'posts' && [...weeklyPosts].sort((a, b) => b.aura - a.aura).map((p, i) => {
            const owner = profiles.find(u => u.id === p.user_id)
            if (!owner) return null
            const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : null
            return (
              <Card key={p.id} style={{ padding: '13px 16px', marginBottom: 8, display: 'flex', gap: 12, alignItems: 'center' }}>
                <div style={{ width: 28, textAlign: 'center', fontSize: medal ? 18 : 13, color: S.text3, fontWeight: 700, flexShrink: 0 }}>{medal || i + 1}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ fontSize: 14, color: '#ccc', marginBottom: 7, lineHeight: 1.5 }}>{p.text}</p>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Av p={owner} size={18} />
                    <span style={{ fontSize: 12, color: usernameColor(owner) }}>{owner.username}</span>
                    <span style={{ fontSize: 11, color: S.text3 }}>· {timeAgo(p.created_at)}</span>
                  </div>
                </div>
                <div style={{ fontFamily: 'monospace', fontSize: 14, fontWeight: 700, color: p.aura >= 0 ? S.blue : S.red, flexShrink: 0 }}>{fmtAura(p.aura)}</div>
              </Card>
            )
          })}
        </>}

        {tab === 'friends' && <>
          <Card style={{ padding: 16, marginBottom: 10, background: '#121923', borderColor: '#284367' }}>
            <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 5 }}>Friends do more in BIG UPDATE227</div>
            <div style={{ color: S.text2, fontSize: 12, lineHeight: 1.5, marginBottom: 11 }}>Friends can see friends-only posts and exchange private letters through Aura Square.</div>
            <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
              <button onClick={() => { setFilter('friends'); setVisibleFeedPosts(40); setTab('feed') }} style={{ padding: '7px 11px', borderRadius: 9, border: `1px solid ${S.blue}`, background: S.blueDim, color: S.blue, fontWeight: 700, cursor: 'pointer' }}>👥 Friends feed</button>
              <button onClick={() => setTab('square')} style={{ padding: '7px 11px', borderRadius: 9, border: `1px solid ${S.border2}`, background: 'transparent', color: S.text2, fontWeight: 700, cursor: 'pointer' }}>Go to Aura Square</button>
            </div>
          </Card>
          <Card style={{ padding: 18, marginBottom: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: S.text3, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 12 }}>Friend requests</div>
            {friendships.filter(f => f.status === 'pending' && f.addressee_id === profile.id).length === 0 && <p style={{ fontSize: 13, color: S.text3 }}>No pending requests.</p>}
            {friendships.filter(f => f.status === 'pending' && f.addressee_id === profile.id).map(f => {
              const u = profiles.find(p => p.id === f.requester_id)
              if (!u) return null
              return <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0', borderBottom: `1px solid ${S.border}` }}>
                <Av p={u} size={34} />
                <span onClick={() => setModalProfile(u)} style={{ flex: 1, fontSize: 14, fontWeight: 600, cursor: 'pointer', color: usernameColor(u) }}>{u.username}</span>
                <button onClick={() => handleFriend(u.id, 'accept')} style={{ padding: '6px 12px', borderRadius: 8, border: 'none', background: S.blue, color: '#fff', cursor: 'pointer' }}>Accept</button>
                <button onClick={() => handleFriend(u.id, 'remove')} style={{ padding: '6px 10px', borderRadius: 8, border: `1px solid ${S.border2}`, background: 'transparent', color: S.text2, cursor: 'pointer' }}>Decline</button>
              </div>
            })}
          </Card>
          <Card style={{ padding: 18 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: S.text3, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 12 }}>Your friends</div>
            {friendships.filter(f => f.status === 'accepted').length === 0 && <p style={{ fontSize: 13, color: S.text3 }}>No friends yet. Open a profile to add someone.</p>}
            {friendships.filter(f => f.status === 'accepted').map(f => {
              const friendId = f.requester_id === profile.id ? f.addressee_id : f.requester_id
              const u = profiles.find(p => p.id === friendId)
              if (!u) return null
              const latestFriendPost = posts.find(p => p.user_id === friendId)
              return <div key={f.id} style={{ padding: '11px 0', borderBottom: `1px solid ${S.border}` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Av p={u} size={36} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: usernameColor(u) }}>{u.username} {clownCount(u.aura) > 0 && '🤡'.repeat(clownCount(u.aura))}</div>
                    <div style={{ fontSize: 11, color: S.text3 }}>{fmtAura(u.aura)} aura{latestFriendPost ? ` · last post ${timeAgo(latestFriendPost.created_at)}` : ''}</div>
                  </div>
                </div>
                {latestFriendPost && <div style={{ margin: '8px 0 0 46px', padding: '7px 9px', borderRadius: 8, background: S.card2, color: S.text2, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{latestFriendPost.visibility === 'friends' ? '👥 ' : ''}{latestFriendPost.text}</div>}
                <div style={{ display: 'flex', gap: 7, margin: '9px 0 0 46px', flexWrap: 'wrap' }}>
                  <button onClick={() => setModalProfile(u)} style={{ padding: '6px 9px', borderRadius: 8, border: `1px solid ${S.border2}`, background: 'transparent', color: S.text2, fontSize: 11, cursor: 'pointer' }}>View profile</button>
                  <button onClick={() => { setSquareRecipientId(u.id); setTab('square') }} style={{ padding: '6px 9px', borderRadius: 8, border: `1px solid ${S.blue}`, background: S.blueDim, color: S.blue, fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>✉ Deliver letter</button>
                </div>
              </div>
            })}
          </Card>
        </>}

        {tab === 'leaderboard' && lbTab === 'bank' && <>
          <Card style={{ padding: 24, marginBottom: 10, textAlign: 'center' }}>
            <div style={{ fontSize: 11, color: S.text3, textTransform: 'uppercase', letterSpacing: 2, marginBottom: 8 }}>Weekly Prize Pool</div>
            <div style={{ fontFamily: 'monospace', fontSize: 48, fontWeight: 700, color: S.blue, margin: '4px 0' }}>{taxBucket.toFixed(1)}</div>
            <div style={{ fontSize: 13, color: S.text2 }}>aura points · resets Sunday midnight</div>
            {topPost && topPostUser && (
              <div style={{ background: S.card2, borderRadius: 12, padding: '12px 14px', marginTop: 16, textAlign: 'left' }}>
                <div style={{ fontSize: 11, color: S.text3, marginBottom: 7, textTransform: 'uppercase', letterSpacing: 1 }}>👑 Leading post</div>
                <p style={{ fontSize: 14, color: '#ccc', marginBottom: 8, lineHeight: 1.5 }}>{topPost.text}</p>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Av p={topPostUser} size={20} />
                  <span style={{ fontSize: 12, color: usernameColor(topPostUser) }}>{topPostUser.username}</span>
                  <span style={{ fontFamily: 'monospace', fontSize: 13, fontWeight: 700, color: S.blue, marginLeft: 'auto' }}>{fmtAura(topPost.aura)}</span>
                </div>
              </div>
            )}
          </Card>
          <Card style={{ padding: 20, marginBottom: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: S.text3, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 14 }}>Economy Stats</div>
            {[
              ['Total aura in circulation', fmtAura(profiles.reduce((s, u) => s + u.aura, 0))],
              ['Users in clown mode', `${profiles.filter(u => u.aura < 0).length} 🤡`],
              ['Clown tax tiers', '25% / 35% / 50%'],
              ['1,000+ earnings', 'keep 75% · 25% → pool'],
              ['Daily check-in reward', '+5 🔥'],
              ['Missed day penalty', '−2 per day missed'],
              ['Cost to send +50 vote', '5 aura'],
              ['Negative votes', 'Free'],
              ['Tagged users', 'split a 50% bonus pool'],
            ].map(([label, val]) => (
              <div key={label as string} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: `1px solid ${S.border}` }}>
                <span style={{ fontSize: 13, color: S.text2 }}>{label}</span>
                <span style={{ fontFamily: 'monospace', fontSize: 13, fontWeight: 600, color: S.text }}>{val}</span>
              </div>
            ))}
          </Card>
        </>}

        {tab === 'announcements' && <>
          <Card style={{ padding: 18, marginBottom: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 18, marginBottom: 5 }}>📣 Aura Announcements</div>
            <div style={{ fontSize: 12, color: S.text3, marginBottom: 12 }}>Official announcements are saved here after they are sent.</div>
            {APP_UPDATES.map((update, index) => (
              <button key={update.key} onClick={() => openUpdate(update)} style={{ position: 'relative', marginBottom: index < APP_UPDATES.length - 1 ? 8 : 0, width: '100%', padding: '11px 13px', borderRadius: 11, border: '1px solid #49688f', background: '#152338', color: '#b8d7ff', textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 22 }}>🆕</span>
                <span style={{ flex: 1 }}>
                  <span style={{ display: 'block', fontSize: 13, fontWeight: 900 }}>Read {update.title}</span>
                  <span style={{ display: 'block', fontSize: 10, color: '#7897bd', marginTop: 2 }}>{update.summary}</span>
                </span>
                <span style={{ fontSize: 17 }}>›</span>
                {updateReads[update.key] === false && <span style={{ position: 'absolute', top: -5, right: -5, width: 12, height: 12, borderRadius: '50%', background: S.red, border: `2px solid ${S.card}` }} />}
              </button>
            ))}
          </Card>
          {announcements.length === 0 && (
            <Card style={{ padding: 22, textAlign: 'center', color: S.text3, fontSize: 13 }}>No archived announcements yet.</Card>
          )}
          {announcements.map(a => {
            const author = profiles.find(p => p.id === a.author_id)
            return (
              <Card key={a.id} style={{ padding: 16, marginBottom: 10, borderColor: '#f59e0b44' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 10 }}>
                  {author && <Av p={author} size={30} />}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: author ? usernameColor(author) : '#fbbf24' }}>
                      {author?.username || 'Aura'} {author && isFounder(author) ? '🐐' : ''}
                    </div>
                    <div style={{ fontSize: 10, color: S.text3 }}>{timeAgo(a.created_at)}</div>
                  </div>
                </div>
                <div style={{ fontSize: 15, lineHeight: 1.55, color: S.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{a.message}</div>
              </Card>
            )
          })}
        </>}

        {tab === 'profile' && showHelp && <>
          {[
            { title: 'Posting and voting', body: 'Vote on the two most recent eligible posts by other people before posting. Existing votes count. Post votes become permanent 24 hours after first casting them.' },
            { title: 'The spirit of Aura', body: 'Earn Aura through genuine participation. Deliberately manipulating the economy or automating rewards goes against the spirit of the app.' },
            { title: '🔥 What is aura?', body: 'Your score on this site. Post something, people vote on it, your aura goes up or down. Simple.' },
            { title: '🗳️ Voting', body: 'Vote with presets including ±25, or type any whole-number vote from -100 to +100. Negative votes are free. Positive votes of +1 through +5 are free; above that, the cost is 1 aura per 10 vote power rounded up (so +25 costs 3 and +69 costs 7). Large votes of 50 or more still count toward anti-glaze limits.' },
            { title: '📣 Callouts', body: 'When making a post, turn on Call out, tag one or more people, and choose 🙂 Good or 😡 Bad. The called-out people split 100% of the Aura that post gains or loses. If voters push the post opposite your callout direction, the poster gets an equal false-callout penalty. If the vote swings back, that penalty adjusts back too.' },
            { title: '👑 1,000+ Aura', body: 'Once you reach 1,000 Aura, you keep 75% of new earned Aura and the remaining 25% goes into the weekly prize pool. Negative Aura still hits at the normal full rate. Refunds and corrections stay full value. If a gain crosses 1,000, only the portion above 1,000 uses the 75/25 split.' },
            { title: '📒 Public ledgers', body: 'Aura ledgers are public to Aura members. Open anyone’s profile and tap View Ledger to see their recent Aura transactions.' },
            { title: '✏️ Post edits', body: 'You can edit your text and callout targets once, before the first vote. Once anyone votes (even if the score returns to zero), the post is permanently locked against edits.' },
            { title: '📍 Tagging', body: 'When making a post, tap "Tag people" to tag someone in it. If your post gets votes, tagged people split a 50% bonus pool so tagging cannot multiply aura without limit. Tag people who are actually in the post.' },
            { title: '📊 Profile votes', body: "You can vote on someone's whole profile, not just their posts. Tap their name or avatar anywhere to pull up their profile and rate their vibe." },
            { title: '🤡 Negative aura', body: 'Drop below 0 and clown emojis start showing on your profile. Clown mode now has escalating tiers: Clown, Big Clown, and Mega Clown. Positive gains are taxed 25%, 35%, or 50% into the prize pool, while negative users get a larger daily comeback check-in.' },
            { title: '🏆 Prize pool', body: 'Every Monday at 00:00 UTC, whoever had the highest-aura post in the completed week wins the pool. It is funded by clown tax plus the 25% redirected from earned Aura above 1,000. If a 1,000+ winner receives the prize, they keep 75% and the remaining 25% rolls into the next pool.' },
            { title: '🔥 Streaks', body: 'Hit Check In every day for +5 aura, or +7 while in clown mode. Aura days reset at midnight Central Time. Miss a day and your streak resets and you lose 2 aura per missed day (max 20).' },
            { title: '📷 Photos', body: 'Posts can include up to 3 photos. Aura compresses new uploads so they load faster and use less data.' },
            { title: '⏱️ Post rate limit', body: 'You can make at most 2 posts in any rolling 5-minute window. A third post is blocked until enough time passes.' },
            { title: '⌛ Posting inactivity', body: 'Aura now rewards staying active: no post for 3 days costs 10 Aura, reaching 6 days without a post costs another 50 Aura, and reaching 10.5 days costs another 150 Aura. Posting resets the inactivity ladder.' },
            { title: '🚫 Glazing', body: "Your third large vote of 50 Aura or more to the same person within 24 hours triggers a -50 anti-glaze penalty. Custom votes count exactly the same as preset votes, so custom voting cannot bypass the rule." },
            { title: '💬 Comments', body: 'Tap the comment button on any post to see and leave comments.' },
            { title: '📒 Ledger', body: 'Go to your Profile and tap Ledger to see every aura transaction — what you gained, lost, and when.' },
            { title: '⭐ All-time aura', body: 'Your highest aura ever. Shows on your profile and leaderboard. Even if you lose aura, your all-time record stays.' },
            { title: '👑 Aura titles', body: `Ranks are based on current aura: ${[...AURA_RANKS].reverse().map(rank => `${rank.minimum.toLocaleString('en-US')} — ${rank.icon} ${rank.label}`).join('; ')}. The member with the lowest current aura is the Jester 🃏. Jester status can stack with clown mode.` },
          ].map(item => (
            <Card key={item.title} style={{ padding: 18, marginBottom: 10 }}>
              <div style={{ fontWeight: 600, fontSize: 15, color: S.text, marginBottom: 8 }}>{item.title}</div>
              <p style={{ fontSize: 14, color: S.text2, lineHeight: 1.65 }}>{item.body}</p>
            </Card>
          ))}
        </>}

        {tab === 'profile' && <>
          <Card style={{ overflow: 'hidden', marginBottom: 10 }}>
            <div style={{ height: 120, background: clownCount(profile.aura) > 0 ? `repeating-linear-gradient(45deg,${S.redDim} 0,${S.redDim} 12px,${S.card} 12px,${S.card} 24px)` : `linear-gradient(135deg, ${S.blueDim}, ${S.card})`, backgroundImage: profile.banner_url ? `url(${profile.banner_url})` : undefined, backgroundSize: 'cover', backgroundPosition: 'center', position: 'relative' }}>
              <label style={{ position: 'absolute', bottom: 10, right: 10, cursor: 'pointer', background: 'rgba(0,0,0,.6)', border: `1px solid ${S.border2}`, borderRadius: 8, padding: '5px 12px', fontSize: 12, color: '#fff', display: 'flex', alignItems: 'center', gap: 5 }}>
                📷 Edit banner
                <input ref={bannerRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleBannerUpload} />
              </label>
            </div>
            <div style={{ padding: '0 18px 22px', marginTop: -26 }}>
              <div style={{ position: 'relative', display: 'inline-block', marginBottom: 12 }}>
                <Av p={profile} size={56} />
                <label style={{ position: 'absolute', bottom: 0, right: -3, width: 22, height: 22, borderRadius: '50%', background: S.card2, border: `1px solid ${S.border2}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, cursor: 'pointer' }}>
                  ✏️<input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleAvatarUpload} />
                </label>
              </div>
              <ProfileStyleShowcase
                p={profile}
                postRecord={allTimePostRecord}
                pinnedPost={posts.find(x => x.id === profile.pinned_post_id && x.user_id === profile.id)}
                badges={profile.showcased_badges?.length ? normalizeShowcasedBadges(profile.showcased_badges).filter(b => getBadges(profile).includes(b)) : getBadges(profile).slice(0, 3)}
              />
              <div style={{ fontWeight: 700, fontSize: 20, color: usernameColor(profile), marginBottom: 4 }}>
                {profile.username} {isFounder(profile) && '🐐'} {isJester(profile, profiles) && '🃏'} {clownCount(profile.aura) > 0 && '🤡'.repeat(clownCount(profile.aura))}
              </div>
              {isFounder(profile) && <div style={{ marginBottom: 8 }}><FounderTag p={profile} /></div>}
              {(auraRankTitle(profile.aura) || isJester(profile, profiles)) && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                {auraRankTitle(profile.aura) && <span style={{ fontSize: 12, fontWeight: 700, color: profileAccent(profile) }}>{auraRankIcon(profile.aura)} {auraRankTitle(profile.aura)}</span>}
                {isJester(profile, profiles) && <span style={{ fontSize: 12, fontWeight: 700, color: S.fire }}>🃏 Jester</span>}
              </div>}
              <div style={{ margin: '10px 0 16px' }}>
                {editingBio ? (
                  <div>
                    <textarea defaultValue={profile.bio || ''} onChange={e => { bioRef.current = e.target.value }} placeholder="say something..." rows={2} dir="ltr"
                      style={{ width: '100%', border: `1px solid ${S.border2}`, borderRadius: 10, padding: '9px 12px', fontSize: 14, background: S.card2, color: S.text, lineHeight: 1.55, resize: 'none', fontFamily: 'inherit', outline: 'none', direction: 'ltr', textAlign: 'left' } as any} />
                    <div style={{ display: 'flex', gap: 7, marginTop: 8 }}>
                      <button onClick={handleSaveBio} style={{ padding: '6px 16px', borderRadius: 9, fontSize: 12, fontWeight: 600, background: S.blue, color: '#fff', border: 'none', cursor: 'pointer' }}>Save</button>
                      <button onClick={() => setEditingBio(false)} style={{ padding: '6px 16px', borderRadius: 9, fontSize: 12, border: `1px solid ${S.border2}`, background: 'transparent', color: S.text2, cursor: 'pointer' }}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                    <p style={{ fontSize: 14, color: profile.bio ? S.text2 : S.text3, flex: 1, lineHeight: 1.5 }}>{profile.bio || 'No bio yet.'}</p>
                    <button onClick={() => { setEditingBio(true); bioRef.current = profile.bio || '' }} style={{ fontSize: 11, color: S.text3, background: 'none', border: `1px solid ${S.border}`, borderRadius: 7, padding: '4px 10px', cursor: 'pointer', flexShrink: 0 }}>Edit</button>
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', gap: 20, marginBottom: 16, flexWrap: 'wrap' }}>
                {[
                  { label: 'Aura', val: fmtAura(profile.aura), color: profile.aura >= 0 ? S.blue : S.red },
                  { label: 'All-time', val: fmtAura(profile.aura_all_time || 0), color: S.fire },
                  { label: 'Streak', val: `🔥${profile.streak}`, color: S.text },
                  { label: 'Posts', val: posts.filter(p => p.user_id === profile.id).length, color: S.text },
                ].map(s => (
                  <div key={s.label}>
                    <div style={{ fontFamily: 'monospace', fontSize: 20, fontWeight: 700, color: s.color }}>{s.val}</div>
                    <div style={{ fontSize: 11, color: S.text3, marginTop: 2 }}>{s.label}</div>
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 16 }}>
                {getBadges(profile).map(b => (
                  <span key={b} style={{ fontSize: 11, padding: '4px 11px', borderRadius: 20, background: S.card2, border: `1px solid ${S.border2}`, color: S.text2 }}>{b}</span>
                ))}
              </div>
              {profile.aura < 0 && (
                <div style={{ background: S.redDim, border: `1px solid ${S.red}`, borderRadius: 12, padding: 14, marginBottom: 14 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#fff', marginBottom: 6 }}>🤡 {clownTitle(profile.aura)} mode</div>
                  <div style={{ fontSize: 12, color: '#f3b5b5', marginBottom: 8 }}>{Math.abs(profile.aura).toFixed(1)} aura until you escape. Negative users get a +7 check-in comeback reward; higher clown tiers pay more tax on positive gains.</div>
                  <div style={{ height: 6, background: '#260d0d', borderRadius: 99, overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${Math.max(4, Math.min(100, 100 - Math.abs(profile.aura) / 5))}%`, background: S.red }} />
                  </div>
                </div>
              )}
              <StarredWisps userId={profile.id} me={profile.id} state={wisps} profiles={profiles} />
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button onClick={enablePushNotifications} disabled={pushBusy || pushEnabled} style={{ padding: '8px 18px', borderRadius: 10, fontSize: 13, fontWeight: 600, border: `1px solid ${pushEnabled ? S.blue : S.border2}`, background: pushEnabled ? S.blueDim : 'transparent', color: pushEnabled ? S.blue : S.text2, cursor: pushBusy || pushEnabled ? 'default' : 'pointer' }}>
                  {pushEnabled ? '🔔 Notifications enabled' : pushBusy ? 'Enabling...' : '🔔 Enable post notifications'}
                </button>
                <button onClick={() => { setShowLedger(!showLedger); if (!showLedger) loadLedger() }} style={{ padding: '8px 18px', borderRadius: 10, fontSize: 13, fontWeight: 600, border: `1px solid ${S.border2}`, background: showLedger ? S.blue : 'transparent', color: showLedger ? '#fff' : S.text2, cursor: 'pointer' }}>
                📒 {showLedger ? 'Hide Ledger' : 'View Ledger'}
                </button>
                <button onClick={() => setShowHelp(v => !v)} style={{ padding: '8px 18px', borderRadius: 10, fontSize: 13, fontWeight: 600, border: `1px solid ${S.border2}`, background: showHelp ? S.blueDim : 'transparent', color: showHelp ? S.blue : S.text2, cursor: 'pointer' }}>
                  ❓ {showHelp ? 'Hide Help' : 'Help'}
                </button>
              </div>
            </div>
          </Card>

          {isFounder(profile) && <button onClick={openSecurity} style={{width:'100%',marginBottom:10,padding:12,borderRadius:10,background:S.card,color:S.text,border:'1px solid '+S.border2,fontWeight:600}}>Security dashboard</button>}
          {isFounder(profile) && (
            <div style={{ marginBottom: 10 }}>
              <button onClick={() => setShowAnnounce(v => !v)} style={{ width: '100%', padding: '10px 14px', borderRadius: 12, border: '1px solid #f59e0b66', background: showAnnounce ? '#2a1d0b' : 'transparent', color: '#fbbf24', fontSize: 13, fontWeight: 800, cursor: 'pointer' }}>
                📣 {showAnnounce ? 'Close announce' : 'Announce'}
              </button>
              {showAnnounce && (
                <Card style={{ padding: 14, marginTop: 8, background: '#18130b', border: '1px solid #f59e0b44' }}>
                  <div style={{ fontSize: 11, color: '#fbbf24', fontWeight: 700, marginBottom: 8 }}>Send a push notification to all Aura users with an active push subscription, including you.</div>
                  <textarea id="announce-text" maxLength={220} rows={4} placeholder="Type your announcement..." onChange={e => { announceRef.current = e.target.value }}
                    style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: `1px solid ${S.border2}`, background: S.card2, color: S.text, fontSize: 16, fontFamily: 'inherit', resize: 'vertical', outline: 'none' }} />
                  <button onClick={handleAnnounce} disabled={announceBusy} style={{ width: '100%', marginTop: 9, padding: '10px 14px', borderRadius: 10, border: 'none', background: announceBusy ? S.border2 : '#f59e0b', color: '#111', fontWeight: 800, cursor: announceBusy ? 'default' : 'pointer' }}>
                    {announceBusy ? 'Sending...' : 'Send announcement'}
                  </button>
                </Card>
              )}
            </div>
          )}

          <div style={{ marginBottom: 10 }}>
            <button onClick={() => setShowCustomize(v => !v)} style={{ width: '100%', padding: '10px 14px', borderRadius: 12, border: `1px solid ${profileAccent(profile)}66`, background: showCustomize ? profileCard2(profile) : 'transparent', color: profileAccent(profile), fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
              🎨 {showCustomize ? 'Hide customization' : 'Customize'}
            </button>
          </div>

          {showCustomize && (
          <Card style={{ padding: 18, marginBottom: 10, background: profileCard(profile), border: `1px solid ${profileAccent(profile)}55` }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: profileAccent(profile), textTransform: 'uppercase', letterSpacing: 1, marginBottom: 14 }}>🎨 Customize profile</div>

            <div style={{ fontSize: 11, color: S.text3, marginBottom: 7 }}>Username</div>
            <div style={{ display: 'flex', gap: 7, marginBottom: 15 }}>
              <input defaultValue={profile.username} onChange={e => { usernameRef.current = e.target.value }} maxLength={30} placeholder="your_username" style={{ flex: 1, minWidth: 0, padding: '9px 11px', borderRadius: 9, border: `1px solid ${S.border2}`, background: profileCard2(profile), color: S.text, fontSize: 16 }} />
              <button onClick={async () => {
                const requested = (usernameRef.current || profile.username).trim()
                const normalized = requested.trim().toLowerCase().replace(/\\s+/g, '_')
                await saveProfileCustomization({ username: normalized }, 'Username updated')
              }} style={{ padding: '8px 12px', borderRadius: 9, border: 'none', background: profileAccent(profile), color: '#fff', cursor: 'pointer', fontWeight: 600 }}>Save</button>
            </div>
            <div style={{ fontSize: 10, color: S.text3, marginTop: -9, marginBottom: 15 }}>2–30 characters. Emojis are allowed; spaces become underscores; @ is reserved for mentions.</div>

            <div style={{ fontSize: 11, color: S.text3, marginBottom: 7 }}>Name text color</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 15 }}>
              {['#f0f0f0','#3b82f6','#a855f7','#22c55e','#f97316','#ef4444','#06b6d4','#eab308','#ec4899'].map(color => (
                <button key={color} onClick={() => saveProfileCustomization({ username_color: color }, 'Name color updated')} aria-label={color} style={{ width: 28, height: 28, borderRadius: '50%', background: color, border: profile.username_color === color ? '3px solid white' : '2px solid #444', cursor: 'pointer' }} />
              ))}
              <input type="color" value={profile.username_color || '#f0f0f0'} onChange={e => saveProfileCustomization({ username_color: e.target.value }, 'Name color updated')} style={{ width: 34, height: 30, border: 'none', background: 'transparent' }} />
            </div>

            <div style={{ fontSize: 11, color: S.text3, marginBottom: 7 }}>Accent color</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 15 }}>
              {['#3b82f6','#a855f7','#22c55e','#f97316','#ef4444','#06b6d4','#eab308','#ec4899'].map(color => (
                <button key={color} onClick={() => saveProfileCustomization({ accent_color: color }, 'Accent updated')} style={{ width: 28, height: 28, borderRadius: '50%', background: color, border: profile.accent_color === color ? '3px solid white' : '2px solid #444', cursor: 'pointer' }} />
              ))}
            </div>

            <div style={{ fontSize: 11, color: S.text3, marginBottom: 7 }}>Theme</div>
            <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginBottom: 15 }}>
              {['clean','neon','retro','clown','fire','darkblue'].map(theme => (
                <button key={theme} onClick={() => saveProfileCustomization({ profile_theme: theme }, 'Theme updated')} style={{ padding: '7px 10px', borderRadius: 9, border: `1px solid ${profile.profile_theme === theme ? profileAccent(profile) : S.border2}`, background: profile.profile_theme === theme ? profileCard2(profile) : 'transparent', color: profile.profile_theme === theme ? profileAccent(profile) : S.text2, cursor: 'pointer' }}>{theme}</button>
              ))}
            </div>

            <div style={{ fontSize: 11, color: S.text3, marginBottom: 7 }}>Custom title</div>
            <div style={{ display: 'flex', gap: 7, marginBottom: 15 }}>
              <input defaultValue={profile.custom_title || ''} onChange={e => { titleRef.current = e.target.value }} maxLength={40} placeholder="Certified Glazer" style={{ flex: 1, minWidth: 0, padding: '9px 11px', borderRadius: 9, border: `1px solid ${S.border2}`, background: profileCard2(profile), color: S.text, fontSize: 16 }} />
              <button onClick={() => saveProfileCustomization({ custom_title: titleRef.current.trim() || null }, 'Title updated')} style={{ padding: '8px 12px', borderRadius: 9, border: 'none', background: profileAccent(profile), color: '#fff', cursor: 'pointer', fontWeight: 600 }}>Save</button>
            </div>

            <div style={{ fontSize: 11, color: S.text3, marginBottom: 7 }}>Pinned post</div>
            <select value={profile.pinned_post_id || ''} onChange={e => saveProfileCustomization({ pinned_post_id: e.target.value ? Number(e.target.value) : null }, 'Pinned post updated')} style={{ width: '100%', padding: '9px 11px', borderRadius: 9, border: `1px solid ${S.border2}`, background: profileCard2(profile), color: S.text, fontSize: 16, marginBottom: 15 }}>
              <option value="">No pinned post</option>
              {posts.filter(p => p.user_id === profile.id).map(p => <option key={p.id} value={p.id}>{p.text.slice(0,50)}</option>)}
            </select>

            <div style={{ fontSize: 11, color: S.text3, marginBottom: 7 }}>Badge showcase — choose up to 3</div>
            <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginBottom: 15 }}>
              {getBadges(profile).map(b => {
                const active = normalizeShowcasedBadges(profile.showcased_badges).includes(b)
                return <button key={b} onClick={() => toggleBadgeShowcase(b)} style={{ padding: '6px 10px', borderRadius: 20, border: `1px solid ${active ? profileAccent(profile) : S.border2}`, background: active ? profileCard2(profile) : 'transparent', color: active ? profileAccent(profile) : S.text2, cursor: 'pointer' }}>{b}</button>
              })}
            </div>

            <div style={{ fontSize: 11, color: S.text3, marginBottom: 7 }}>Profile layout</div>
            <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
              {['classic','compact','cards','banner'].map(layout => (
                <button key={layout} onClick={() => saveProfileCustomization({ profile_layout: layout }, 'Layout updated')} style={{ padding: '7px 10px', borderRadius: 9, border: `1px solid ${profile.profile_layout === layout ? profileAccent(profile) : S.border2}`, background: profile.profile_layout === layout ? profileCard2(profile) : 'transparent', color: profile.profile_layout === layout ? profileAccent(profile) : S.text2, cursor: 'pointer' }}>{layout}</button>
              ))}
            </div>
          </Card>
          )}

          {showLedger && (
            <Card style={{ padding: 20, marginBottom: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: S.text3, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 14 }}>Aura Ledger</div>
              {ledger.length === 0 && <p style={{ fontSize: 13, color: S.text3 }}>No transactions yet.</p>}
              {ledger.map(e => (
                <div key={e.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: `1px solid ${S.border}` }}>
                  <div>
                    <div style={{ fontSize: 13, color: S.text }}>{e.description}</div>
                    <div style={{ fontSize: 11, color: S.text3, marginTop: 2 }}>{timeAgo(e.created_at)}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontFamily: 'monospace', fontSize: 14, fontWeight: 700, color: e.amount >= 0 ? S.blue : S.red }}>{e.amount >= 0 ? '+' : ''}{e.amount}</div>
                    <div style={{ fontFamily: 'monospace', fontSize: 11, color: S.text3 }}>bal: {e.balance_after}</div>
                  </div>
                </div>
              ))}
            </Card>
          )}

          <div style={{ fontSize: 11, fontWeight: 600, color: S.text3, textTransform: 'uppercase', letterSpacing: 1.5, marginBottom: 10 }}>Your Posts</div>
          {posts.filter(p => p.user_id === profile.id).length === 0
            ? <p style={{ fontSize: 14, color: S.text3, textAlign: 'center', padding: '30px 0' }}>No posts yet.</p>
            : posts.filter(p => p.user_id === profile.id).map(p => (
                <PostCard key={p.id} post={p} profile={profile} profiles={profiles} friendProfiles={friendProfiles} myVote={myVotes[p.id]}
                comments={comments[p.id] || []} commentCount={commentCounts[p.id] || 0}
                isCommentsOpen={openComments[p.id] || false} tags={postTags[p.id] || []} calloutTargetIds={postCalloutTargets[p.id] || []} commentVotes={commentVotes} postVotes={allPostVotes.filter(v => v.post_id === p.id)}
                onVote={handleVote} onCommentVote={handleCommentVote} onOpenProfile={setModalProfile}
                onToggleComments={handleToggleComments} onComment={handleComment} onEdit={handleEditPost} onLoadVotes={loadVotesForPost}
                onHashtag={tag => { setActiveHashtag(normalizeHashtag(tag)); setFilter('recent'); setVisibleFeedPosts(40); setTab('feed'); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
            ))
          }
        </>}

      </div>
    </div>
  )
}
