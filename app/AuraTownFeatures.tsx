'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import type { Friendship, Profile } from '@/lib/types'

import AuraArcadeGame, { ARCADE_NAMES, type ArcadeState, type GameType } from './AuraArcadeGame'
import { HuntProgress, type Hunt } from './AuraSquareExtras'

export type TownPanel = 'quests' | 'shop' | 'games' | null

type Quest = {
  key: string
  title: string
  description: string
  reward: number
  progress: number
  target: number
  completed: boolean
  claimed: boolean
}

type QuestState = {
  today: string
  week_start: string
  daily: Quest[]
  weekly: Quest[]
  weekly_all_complete: boolean
  weekly_bonus_claimed: boolean
  weekly_bonus_reward: number
}

type ShopItem = {
  key: string
  name: string
  category: 'hat' | 'bubble' | 'trail' | 'nameplate' | 'walk'
  price: number
  description: string
  icon: string
}

type Game = {
  id: number
  game_type: GameType
  arcade_state?: ArcadeState | null
  wager: number
  status: 'pending' | 'active' | 'finished' | 'cancelled'
  role: 'challenger' | 'opponent'
  opponent_id: string
  opponent_username: string
  word_state?: { letters?: string; wrong?: number; count?: number; history?: {question:string;answer:string|null}[] }
  secret?: string | null
  masked?: string | null
  board: string[] | null
  your_turn: boolean
  winner_id: string | null
  result: string | null
  your_move: string | null
  opponent_move: string | null
  created_at: string
  updated_at: string
}

type CitizenLite = {
  cosmetics?: Record<string, string | null>
} | null

const gameNames = ARCADE_NAMES
function WordGame({game,busy,play}: {game:Game;busy:boolean;play:(action:string,value:string)=>Promise<void>}) {
  const [entry,setEntry]=useState('')
  const state=game.word_state || {}
  const active=game.status==='active'
  const canPlay=active && game.your_turn && !busy
  const wrong=state.wrong || 0
  const lines=['M50 37a9 9 0 1 0 0 18a9 9 0 1 0 0-18','M50 55v25','M50 60l-15 12','M50 60l15 12','M50 80l-13 17','M50 80l13 17']
  const buttonStyle={padding:'8px 10px',borderRadius:8,border:'1px solid #5e487a',background:'#30233f',color:'#eee',fontWeight:800,cursor:'pointer'}
  const submit=async(action:string)=>{if(!entry.trim())return;await play(action,entry);setEntry('')}
  return <div style={{marginTop:12,padding:12,borderRadius:12,background:'#241c30'}}>
    <div style={{fontSize:12,fontWeight:800,color:'#d7b9fa',marginBottom:8}}>{!active?'Game complete':game.your_turn?'Your turn': 'Waiting for '+game.opponent_username}</div>
    {game.secret && <div style={{fontSize:12,marginBottom:8}}> {active?'Your secret answer':'Answer'}: <strong>{game.secret}</strong></div>}
    {game.game_type==='hangman'?<>
      <svg viewBox="0 0 110 110" width="150" height="150" style={{display:'block',margin:'auto'}} fill="none" stroke="#d5b4ff" strokeWidth="3" strokeLinecap="round">
        <path d="M12 103h82M25 103V12h25v25M25 25l13-13" stroke="#85729f"/>
        {lines.slice(0,wrong).map((line,i)=><path key={i} d={line} className="aura-mark" pathLength="100"/>)}
      </svg>
      <div style={{textAlign:'center',fontSize:22,fontWeight:900,letterSpacing:2,overflowWrap:'anywhere',margin:'9px 0'}}>{game.masked}</div>
      <div style={{textAlign:'center',fontSize:12,marginBottom:9}}>{6-wrong} mistakes remaining</div>
      <div style={{display:'grid',gridTemplateColumns:'repeat(7,minmax(0,1fr))',gap:4}}>
      {'abcdefghijklmnopqrstuvwxyz'.split('').map(l=><button key={l} disabled={!canPlay||(state.letters||'').includes(l)} onClick={()=>play('letter',l)} style={{...buttonStyle,padding:'9px 0',opacity:(state.letters||'').includes(l)?.35:1}}>{l.toUpperCase()}</button>)}
      </div>
    </>:<>
      <div style={{fontWeight:900,fontSize:18,marginBottom:8}}>{20-(state.count||0)} questions or guesses left</div>
      <div style={{maxHeight:240,overflowY:'auto',display:'grid',gap:6}}>
      {(state.history||[]).map((h,i)=><div key={i} style={{background:'#17121e',padding:8,borderRadius:8,fontSize:13,overflowWrap:'anywhere'}}><div>{i+1}. {h.question}</div><div style={{color:'#bca2d8',marginTop:4}}>{h.answer||'Waiting for answer'}</div></div>)}
      </div>
      {active && game.role==='opponent' && <div style={{marginTop:10}}><input value={entry} onChange={e=>setEntry(e.target.value)} maxLength={160} placeholder="Ask a yes/no question or guess" style={{width:'100%',boxSizing:'border-box',padding:10,fontSize:16,borderRadius:8,background:'#17121e',color:'#fff',border:'1px solid #5e487a'}}/><div style={{display:'flex',gap:6,marginTop:7}}><button disabled={!canPlay||!entry.trim()} onClick={()=>submit('question')} style={buttonStyle}>Ask question</button><button disabled={!canPlay||!entry.trim()} onClick={()=>submit('guess')} style={buttonStyle}>Guess answer</button></div></div>}
      {active && game.role==='challenger' && <div style={{display:'flex',gap:6,marginTop:9}}>{['yes','no','unknown'].map(a=><button key={a} disabled={!canPlay} onClick={()=>play('answer',a)} style={buttonStyle}>{a}</button>)}</div>}
    </>}
  </div>
}
const MAX_OPEN_GAMES = 5
const MOVES = ['rock', 'paper', 'scissors'] as const
function MoveArt({move}: {move: string}) {
  return <svg viewBox="0 0 64 64" width="54" height="54" aria-hidden="true" strokeLinejoin="round" strokeLinecap="round">
    {move === 'rock' ? <><path d="M8 43 13 24 28 10 45 14 57 35 49 52 22 55Z" fill="#8494b2" stroke="#c4d0e7" strokeWidth="2"/><path d="m13 24 20 5 12-15M33 29l16 23M33 29 22 55" fill="none" stroke="#53647f" strokeWidth="2"/></> : move === 'paper' ? <><path d="M15 6h25l12 13v39H15Z" fill="#e8e3cd" stroke="#fff" strokeWidth="2"/><path d="M40 6v14h12M23 30h21M23 38h21M23 46h15" fill="none" stroke="#8d91a3" strokeWidth="2"/></> : move === 'scissors' ? <><path d="m25 39 26-32-9 34M39 39 13 7l9 34" fill="#b8c9e2" stroke="#e3edff" strokeWidth="2"/><circle cx="20" cy="48" r="10" fill="none" stroke="#c18cf0" strokeWidth="6"/><circle cx="44" cy="48" r="10" fill="none" stroke="#c18cf0" strokeWidth="6"/><circle cx="32" cy="34" r="3" fill="#555"/></> : <text x="32" y="44" textAnchor="middle" fill="#aaa" fontSize="36">?</text>}
  </svg>
}
function MovePicker({value,onChange,disabled}: {value:string;onChange:(v:string)=>void;disabled:boolean}) {
  return <div className="aura-moves">{MOVES.map(move => <button type="button" key={move} disabled={disabled} aria-pressed={value===move} onClick={()=>onChange(move)} className={'aura-move '+(value===move?'selected':'')}><MoveArt move={move}/><span>{move}</span></button>)}</div>
}
const winningCells = (board: string[]) => [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]].find(line=>board[line[0]] && line.every(i=>board[i]===board[line[0]])) || []

const SHOP: ShopItem[] = [
  { key: 'bubble_blue', name: 'Blue Speech Bubble', category: 'bubble', price: 40, description: 'Changes your Square speech bubble.', icon: '💬' },
  { key: 'trail_sparkle', name: 'Sparkle Trail', category: 'trail', price: 75, description: 'Leaves sparkles behind your Aura.', icon: '✨' },
  { key: 'nameplate_gold', name: 'Gold Nameplate', category: 'nameplate', price: 120, description: 'A gold username plate in the Square.', icon: '🏷️' },
  { key: 'walk_float', name: 'Float Walk', category: 'walk', price: 180, description: 'Your Aura floats instead of hopping.', icon: '☁️' },
  { key: 'hat_halo', name: 'Halo', category: 'hat', price: 250, description: 'A glowing halo above your Aura.', icon: '😇' },
  { key: 'trail_fire', name: 'Fire Trail', category: 'trail', price: 400, description: 'A ridiculous fire trail.', icon: '🔥' },
  { key: 'nameplate_legend', name: 'Legend Nameplate', category: 'nameplate', price: 1000, description: 'The expensive prestige nameplate.', icon: '👑' },
]

const fmt = (n: number) => `${n >= 0 ? '+' : ''}${Number(n || 0).toLocaleString()}`

export default function AuraTownFeatures({
  panel,
  setPanel,
  profile,
  profiles,
  friendships,
  citizen,
  hunt,
  onRefreshHunt,
  onOpenWord,
  onRefresh,
  notify,
}: {
  panel: TownPanel
  setPanel: (panel: TownPanel) => void
  profile: Profile
  profiles: Profile[]
  friendships: Friendship[]
  citizen: CitizenLite
  hunt: Hunt | null
  onRefreshHunt: () => void
  onOpenWord: () => void
  onRefresh: () => Promise<void>
  notify: (message: string, type?: string) => void
}) {
  const [questState, setQuestState] = useState<QuestState | null>(null)
  const [comeback,setComeback]=useState<{eligible:boolean;quests:Quest[]} | null>(null)
  const [secret,setSecret]=useState('')
  const [inventory, setInventory] = useState<Set<string>>(new Set())
  const [weeklyPool, setWeeklyPool] = useState(0)
  const [games, setGames] = useState<Game[]>([])
  const openGameCount = games.filter(game => game.status === 'pending' || game.status === 'active').length
  const gameSlotsFull = openGameCount >= MAX_OPEN_GAMES
  const [busy, setBusy] = useState<string | null>(null)
  const [opponentId, setOpponentId] = useState('')
  const [gameType, setGameType] = useState<GameType>('rps')
  const [wager, setWager] = useState('5')
  const [rpsMove, setRpsMove] = useState('rock')
  const [acceptMoves, setAcceptMoves] = useState<Record<number, string>>({})
  const [unreadGameAlerts, setUnreadGameAlerts] = useState(0)

  const friendIds = useMemo(() => {
    const ids = new Set<string>()
    friendships.filter(f => f.status === 'accepted').forEach(f => {
      if (f.requester_id === profile.id) ids.add(f.addressee_id)
      if (f.addressee_id === profile.id) ids.add(f.requester_id)
    })
    return ids
  }, [friendships, profile.id])

  const friendProfiles = useMemo(
    () => profiles.filter(p => friendIds.has(p.id)),
    [profiles, friendIds]
  )

  const loadQuests = async () => {
    const [{data,error}, extra] = await Promise.all([supabase.rpc('get_aura_quest_state'),supabase.rpc('get_comeback_quests')])
    if(!extra.error) setComeback(extra.data as {eligible:boolean;quests:Quest[]})
    else console.warn('Comeback quests:',extra.error.message)
    if (error) return console.warn('Aura quests:', error.message)
    setQuestState(data as QuestState)
  }

  const loadShop = async () => {
    const [owned, pool] = await Promise.all([
      supabase.from('aura_shop_inventory').select('item_key'),
      supabase.from('tax_bucket').select('amount').eq('id', 1).maybeSingle(),
    ])
    if (!owned.error) setInventory(new Set((owned.data || []).map((x: any) => String(x.item_key))))
    if (!pool.error) setWeeklyPool(Number(pool.data?.amount || 0))
  }

  const loadGames = async () => {
    const { data, error } = await supabase.rpc('list_square_games')
    if (error) return console.warn('Aura Square games:', error.message)
    setGames(((data || []) as Game[]).filter(game => Object.prototype.hasOwnProperty.call(gameNames, game.game_type)))
  }

  const loadUnreadGameAlerts = async () => {
    const { count, error } = await supabase.from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', profile.id)
      .in('type', ['game_challenge', 'game_turn'])
      .is('read_at', null)
    if (!error) setUnreadGameAlerts(count || 0)
  }

  const openGames = async () => {
    setPanel('games')
    if (unreadGameAlerts > 0) {
      const { error } = await supabase.from('notifications')
        .update({ read_at: new Date().toISOString() })
        .eq('user_id', profile.id)
        .in('type', ['game_challenge', 'game_turn'])
        .is('read_at', null)
      if (!error) setUnreadGameAlerts(0)
    }
  }

  const sendGamePush = async (notificationId: number | null | undefined) => {
    if (!notificationId) return
    const { error } = await supabase.functions.invoke('send-new-post-push', {
      body: { game_notification_id: notificationId },
    })
    if (error) console.warn('Game push:', error.message)
  }

  useEffect(() => {
    loadUnreadGameAlerts()
  }, [profile.id])

  useEffect(() => {
    if (panel === 'quests') loadQuests()
    if (panel === 'shop') loadShop()
    if (panel === 'games') loadGames()
  }, [panel])

  useEffect(() => {
    if (panel !== 'games') return
    const timer = window.setInterval(loadGames, 5000)
    return () => window.clearInterval(timer)
  }, [panel])

  const claimQuest = async (quest: Quest) => {
    if (!quest.completed || quest.claimed || busy) return
    setBusy(quest.key)
    const { data, error } = await supabase.rpc(quest.key.startsWith('comeback_') ? 'claim_comeback_quest' : 'claim_aura_quest', { p_quest_key: quest.key })
    setBusy(null)
    if (error) return notify(error.message, 'neg')
    const reward = Number((data as any)?.reward || quest.reward)
    const bonus = Number((data as any)?.bonus_reward || 0)
    notify(bonus > 0 ? `Quest complete: +${reward} Aura and +${bonus} weekly 2× bonus` : `Quest complete: +${reward} Aura`, 'pos')
    await Promise.all([loadQuests(),onRefresh()])
  }

  const buyItem = async (item: ShopItem) => {
    if (busy) return
    setBusy(item.key)
    const { data, error } = await supabase.rpc('buy_aura_shop_item', { p_item_key: item.key })
    setBusy(null)
    if (error) return notify(error.message, 'neg')
    const result = data as any
    notify(`Bought ${item.name}. ${Number(result?.price || item.price)} Aura went into the weekly post pool.`, 'pos')
    await Promise.all([loadShop(), onRefresh()])
  }

  const equipItem = async (item: ShopItem) => {
    if (busy || !citizen) return
    setBusy(`equip-${item.key}`)
    const { error } = await supabase.rpc('equip_aura_shop_item', {
      p_category: item.category,
      p_item_key: item.key,
    })
    setBusy(null)
    if (error) return notify(error.message, 'neg')
    notify(`${item.name} equipped`, 'pos')
    await onRefresh()
  }

  const unequip = async (category: ShopItem['category']) => {
    if (busy || !citizen) return
    setBusy(`unequip-${category}`)
    const { error } = await supabase.rpc('equip_aura_shop_item', {
      p_category: category,
      p_item_key: null,
    })
    setBusy(null)
    if (error) return notify(error.message, 'neg')
    await onRefresh()
  }

  const createGame = async () => {
    const amount = Number(wager)
    if (gameSlotsFull) return notify('All five game slots are occupied. Finish or cancel a game first.', 'neg')
    if (!opponentId) return notify('Choose a friend to challenge', 'neg')
    if (!Number.isInteger(amount) || amount < 1 || amount > 100) return notify('Wager must be 1–100 Aura', 'neg')
    if (amount > Number(profile.aura || 0)) return notify('You do not have enough Aura for that wager', 'neg')
    if (busy) return

    if(gameType==='hangman' && !/^[a-z]{4,20}$/i.test(secret.trim())) return notify('Choose a secret word of 4–20 letters','neg')
    if(gameType==='twenty' && !/^[a-z0-9][a-z0-9 -]{1,59}$/i.test(secret.trim())) return notify('Choose a secret answer of 2–60 letters or numbers','neg')
    setBusy('create-game')
    const { data, error } = await supabase.rpc('create_square_game', {
      p_opponent_id: opponentId,
      p_game_type: gameType,
      p_wager: amount,
      p_move: gameType === 'rps' ? rpsMove : gameType==='hangman'||gameType==='twenty' ? secret.trim() : null,
    })
    setBusy(null)
    if (error) return notify(error.message, 'neg')
    sendGamePush(Number((data as any)?.notification_id || 0))

    notify('Challenge sent. Your wager is held until they answer.', 'pos')
    setOpponentId('')
    setSecret('')
    await loadGames()
  }

  const acceptGame = async (game: Game) => {
    if (busy) return
    setBusy(`accept-${game.id}`)
    const { data, error } = await supabase.rpc('accept_square_game', {
      p_game_id: game.id,
      p_move: game.game_type === 'rps' ? (acceptMoves[game.id] || 'rock') : null,
    })
    setBusy(null)
    if (error) return notify(error.message, 'neg')
    sendGamePush(Number((data as any)?.notification_id || 0))
    await loadGames()
  }

  const cancelGame = async (game: Game, decline = false) => {
    if (busy) return
    setBusy(`cancel-${game.id}`)
    const { error } = decline
      ? await supabase.rpc('decline_square_game', { p_game_id: game.id })
      : await supabase.rpc('cancel_square_game', { p_game_id: game.id })
    setBusy(null)
    if (error) return notify(error.message, 'neg')
    await loadGames()
  }

  const playCell = async (game: Game, index: number) => {
    if (busy || !game.your_turn || game.board?.[index]) return
    setBusy(`cell-${game.id}`)
    const { data, error } = await supabase.rpc('play_ttt_move', { p_game_id: game.id, p_cell: index + 1 })
    setBusy(null)
    if (error) return notify(error.message, 'neg')
    sendGamePush(Number((data as any)?.notification_id || 0))
    await loadGames()
  }

  const playWord = async (game:Game,action:string,value:string) => {
    if(busy || !game.your_turn)return
    setBusy('word-'+game.id)
    const {data,error}=await supabase.rpc('play_word_game',{p_game_id:game.id,p_action:action,p_text:value})
    setBusy(null)
    if(error){notify(error.message,'neg');return}
    sendGamePush(Number(data?.notification_id||0))
    await Promise.all([loadGames(),onRefresh()])
  }

  const playArcade = async (game: Game, move: number) => {
    if (busy || !game.your_turn) return
    setBusy('arcade-'+game.id)
    const {data,error}=await supabase.rpc('play_arcade_game',{p_game_id:game.id,p_move:move})
    setBusy(null)
    if(error){notify(error.message,'neg');return}
    sendGamePush(Number(data?.notification_id||0))
    await Promise.all([loadGames(),onRefresh()])
  }

  const resultText = (game: Game) => {
    if (game.status === 'cancelled') return game.result === 'expired' ? 'Expired · wager refunded' : 'Cancelled · wager refunded'
    if (game.status !== 'finished') return ''
    if (!game.winner_id) return 'Draw · both wagers refunded'
    return game.winner_id === profile.id ? 'You won' : `${game.opponent_username} won`
  }

  const overlay = (body: ReactNode) => panel && (
    <div onClick={() => !busy && setPanel(null)} style={{ position: 'fixed', inset: 0, zIndex: 540, background: 'rgba(0,0,0,.86)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 15 }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 520, maxHeight: '92vh', overflowY: 'auto', borderRadius: 18, background: '#131313', border: '1px solid #383838', color: '#eee', padding: 16, boxShadow: '0 24px 80px rgba(0,0,0,.62)' }}>
        {body}
      </div>
    </div>
  )

  return (
    <>
      <div style={{ display: 'flex', gap: 7, marginBottom: 10, flexWrap: 'wrap' }}>
        <button onClick={() => setPanel('quests')} style={{ flex: 1, minWidth: 92, padding: '8px 10px', borderRadius: 10, border: '1px solid #456b91', background: '#132238', color: '#9cc7ff', fontWeight: 800, cursor: 'pointer' }}>✓ Quests &amp; Events</button>
        <button onClick={() => setPanel('shop')} style={{ flex: 1, minWidth: 92, padding: '8px 10px', borderRadius: 10, border: '1px solid #7a6231', background: '#2a2313', color: '#f3d17e', fontWeight: 800, cursor: 'pointer' }}>🛍 Aura Shop</button>
        <button onClick={openGames} style={{ position: 'relative', flex: 1, minWidth: 92, padding: '8px 10px', borderRadius: 10, border: '1px solid #674786', background: '#21152f', color: '#d5a8ff', fontWeight: 800, cursor: 'pointer' }}>
          🎮 Games
          {unreadGameAlerts > 0 && <span style={{ position: 'absolute', top: -6, right: -6, minWidth: 18, height: 18, padding: '0 4px', borderRadius: 99, background: '#ef4444', color: '#fff', border: '2px solid #0d0d0d', fontSize: 9, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{unreadGameAlerts}</span>}
        </button>
        <button onClick={onOpenWord} style={{flex:1,minWidth:92,padding:'8px 10px',borderRadius:10,border:'1px solid #4b8069',background:'#142b22',color:'#b0edbe',fontWeight:800,cursor:'pointer'}}>🔤 Wordle?{hunt?.word_ties?(' · ⚡ '+hunt.word_ties):''}</button>
      </div>

      {panel === 'quests' && overlay(
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <div style={{ flex: 1 }}><div style={{ fontSize: 20, fontWeight: 900 }}>Quests &amp; Events</div><div style={{ fontSize: 10, color: '#777', marginTop: 3 }}>Complete quests and join the weekly community hunt.</div></div>
            <button onClick={() => setPanel(null)} style={{ border: 0, background: 'transparent', color: '#777', fontSize: 22, cursor: 'pointer' }}>×</button>
          </div>
          <HuntProgress hunt={hunt} onRefresh={onRefreshHunt} />
          {!questState && <div style={{ padding: 25, textAlign: 'center', color: '#666' }}>Loading quests...</div>}
          {questState && <>
            {([['Daily', questState.daily], ['Weekly', questState.weekly], ...(comeback?.eligible ? [['Comeback Quest Set · 50 Aura',comeback.quests]] : [])] as [string, Quest[]][]).map(([label, quests]) => (
              <div key={label} style={{ marginBottom: 15 }}>
                <div style={{ fontSize: 11, fontWeight: 900, color: '#888', textTransform: 'uppercase', letterSpacing: .8, marginBottom: 7 }}>{label}</div>
                {label.startsWith('Comeback') && <div style={{padding:10,marginBottom:8,borderRadius:10,background:'#20332b',color:'#b0e3c3',fontSize:12}}>Available if your balance was 100 Aura or less at the start of the week. Claim each reward once; finish all four for the final +10 bonus.</div>}
                {label === 'Weekly' && <div style={{ marginBottom: 8, padding: 10, borderRadius: 11, background: questState.weekly_all_complete ? '#1d3822' : '#1d2330', border: `1px solid ${questState.weekly_all_complete ? '#477851' : '#3d4d68'}` }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 11, fontWeight: 900, color: questState.weekly_all_complete ? '#8dd398' : '#9eb9de' }}>2× WEEKLY BONUS</div>
                      <div style={{ fontSize: 9, color: '#7d8a84', marginTop: 2 }}>Finish all 3 weekly goals and the 9 Aura from the set is doubled to 18 total.</div>
                    </div>
                    <div style={{ fontSize: 11, fontWeight: 900, color: questState.weekly_all_complete ? '#8dd398' : '#67758c' }}>{questState.weekly_all_complete ? 'UNLOCKED' : `${questState.weekly.filter(q => q.completed).length}/3`}</div>
                  </div>
                  {questState.weekly_all_complete && !questState.weekly_bonus_claimed && <button onClick={() => claimQuest({ key: 'weekly_all3_bonus', title: '2× weekly bonus', description: '', reward: questState.weekly_bonus_reward, progress: 1, target: 1, completed: true, claimed: false })} disabled={!!busy} style={{ width: '100%', marginTop: 8, padding: '7px 9px', borderRadius: 8, border: 0, background: '#3c6e47', color: '#fff', fontWeight: 900, cursor: 'pointer' }}>Claim +{questState.weekly_bonus_reward} Aura bonus</button>}
                  {questState.weekly_bonus_claimed && <div style={{ marginTop: 7, color: '#75b881', fontSize: 9, fontWeight: 800 }}>2× bonus claimed for this week</div>}
                </div>}
                {quests.map(q => {
                  const pct = Math.min(100, (q.progress / Math.max(1, q.target)) * 100)
                  return <div key={q.key} style={{ padding: 11, borderRadius: 12, background: '#1b1b1b', border: `1px solid ${q.claimed ? '#31563a' : q.completed ? '#6f612c' : '#303030'}`, marginBottom: 7 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 800, fontSize: 13 }}>{q.title}</div>
                        <div style={{ color: '#888', fontSize: 10, marginTop: 2 }}>{q.description}</div>
                      </div>
                      <div style={{ color: '#8ab8ff', fontWeight: 900, fontSize: 12 }}>+{q.reward}</div>
                    </div>
                    <div style={{ height: 5, background: '#292929', borderRadius: 99, overflow: 'hidden', marginTop: 8 }}><div style={{ width: `${pct}%`, height: '100%', background: q.completed ? '#79a86e' : '#557da6' }} /></div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 7 }}>
                      <div style={{ flex: 1, color: '#666', fontSize: 9 }}>{q.progress}/{q.target}</div>
                      <button onClick={() => claimQuest(q)} disabled={!q.completed || q.claimed || !!busy} style={{ padding: '6px 9px', borderRadius: 8, border: 0, background: q.claimed ? '#1d3523' : q.completed ? '#3c6e47' : '#292929', color: q.claimed ? '#7bc286' : q.completed ? '#fff' : '#666', fontWeight: 800, cursor: q.completed && !q.claimed ? 'pointer' : 'default' }}>{q.claimed ? 'Claimed' : q.completed ? 'Claim Aura' : 'Not yet'}</button>
                    </div>
                  </div>
                })}
              </div>
            ))}
            <div style={{ fontSize: 9, color: '#5f5f5f', lineHeight: 1.45 }}>Maximum quest rewards are intentionally small so Quests encourage activity without becoming the main source of Aura.</div>
          </>}
        </>
      )}

      {panel === 'shop' && overlay(
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <div style={{ flex: 1 }}><div style={{ fontSize: 20, fontWeight: 900 }}>Aura Shop</div><div style={{ fontSize: 10, color: '#8c7b57', marginTop: 3 }}>Every Aura spent here goes into this week’s top-post prize.</div></div>
            <button onClick={() => setPanel(null)} style={{ border: 0, background: 'transparent', color: '#777', fontSize: 22, cursor: 'pointer' }}>×</button>
          </div>
          <div style={{ padding: '9px 11px', borderRadius: 11, background: '#211d12', border: '1px solid #594c2a', marginBottom: 11, display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ flex: 1, fontSize: 10, color: '#b6a77c' }}>Current weekly top-post pool</div>
            <div style={{ fontSize: 17, fontWeight: 900, color: '#f3cf73' }}>{Number(weeklyPool).toLocaleString()} Aura</div>
          </div>
          {!citizen && <div style={{ padding: 10, borderRadius: 10, marginBottom: 10, background: '#2b1c15', border: '1px solid #704330', color: '#d9a784', fontSize: 10 }}>You can buy items now, but customize an Aura citizen before equipping them.</div>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))', gap: 8 }}>
            {SHOP.map(item => {
              const owned = inventory.has(item.key)
              const equipped = citizen?.cosmetics?.[item.category] === item.key
              const canBuy = Number(profile.aura || 0) >= item.price
              return <div key={item.key} style={{ padding: 11, borderRadius: 13, background: '#1b1b1b', border: `1px solid ${equipped ? '#7e6a32' : '#303030'}` }}>
                <div style={{ display: 'flex', gap: 9, alignItems: 'center' }}><div style={{ fontSize: 25 }}>{item.icon}</div><div style={{ flex: 1 }}><div style={{ fontWeight: 900, fontSize: 13 }}>{item.name}</div><div style={{ color: '#777', fontSize: 9 }}>{item.description}</div></div></div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 9 }}>
                  <div style={{ flex: 1, color: '#edca72', fontWeight: 900, fontSize: 11 }}>{item.price.toLocaleString()} Aura</div>
                  {!owned && <button onClick={() => buyItem(item)} disabled={!!busy || !canBuy} style={{ padding: '6px 9px', borderRadius: 8, border: 0, background: canBuy ? '#765f25' : '#29261e', color: canBuy ? '#fff0bb' : '#5d594b', fontWeight: 800, cursor: canBuy ? 'pointer' : 'default' }}>Buy</button>}
                  {owned && !equipped && <button onClick={() => equipItem(item)} disabled={!!busy || !citizen} style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid #4e6990', background: '#17243a', color: '#9dc3f5', fontWeight: 800, cursor: citizen ? 'pointer' : 'default' }}>Equip</button>}
                  {equipped && <button onClick={() => unequip(item.category)} disabled={!!busy} style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid #5d5132', background: '#2c2617', color: '#e8cf89', fontWeight: 800, cursor: 'pointer' }}>Equipped</button>}
                </div>
              </div>
            })}
          </div>
        </>
      )}

      {panel === 'games' && overlay(
        <>
          <style>{`
.aura-moves{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:10px 0}
.aura-move{display:flex;flex-direction:column;align-items:center;gap:5px;padding:9px 2px;border:1px solid #514461;border-radius:12px;background:#211b2c;color:#e6d9f5;font-weight:800;text-transform:capitalize;cursor:pointer;transition:transform .15s,background .15s}
.aura-move.selected{background:#493063;border-color:#d0a1ff;box-shadow:inset 0 0 0 1px #d0a1ff}
.aura-move:active:not(:disabled){transform:scale(.95)}
.aura-reveal{animation:auraReveal .45s ease-out both}
.aura-reveal:nth-child(3){animation-delay:.15s}
.aura-mark{animation:auraDraw .35s ease-out both;stroke-dasharray:100;stroke-dashoffset:0}
.aura-win{animation:auraWin .65s ease-out both}
@keyframes auraReveal{from{opacity:0;transform:translateY(10px) scale(.85)}to{opacity:1;transform:none}}
@keyframes auraDraw{from{stroke-dashoffset:100}to{stroke-dashoffset:0}}
@keyframes auraWin{0%{transform:scale(.94)}65%{transform:scale(1.025)}100%{transform:none}}
@media(prefers-reduced-motion:reduce){.aura-reveal,.aura-mark,.aura-win{animation:none}.aura-move{transition:none}}
`}</style>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <div style={{ flex: 1 }}><div style={{ fontSize: 20, fontWeight: 900 }}>Aura Games</div><div style={{ fontSize: 10, color: '#777', marginTop: 3 }}>Play friends for Aura. Wagers are 1–100. Winner gets 95% of the pot; 5% goes to the weekly post pool.</div></div>
            <button onClick={() => setPanel(null)} style={{ border: 0, background: 'transparent', color: '#777', fontSize: 22, cursor: 'pointer' }}>×</button>
          </div>

          <div style={{ padding: 12, borderRadius: 13, background: '#1b1720', border: '1px solid #453454', marginBottom: 13 }}>
            <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,marginBottom:8}}><div style={{fontWeight:900,fontSize:13}}>Challenge a friend</div><span style={{fontSize:11,color:gameSlotsFull?'#efb1b1':'#c4a8e7',fontWeight:700}}>{openGameCount}/{MAX_OPEN_GAMES} slots used</span></div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 7 }}>
              <select value={opponentId} onChange={e => setOpponentId(e.target.value)} style={{ padding: 9, borderRadius: 9, border: '1px solid #4a4051', background: '#111', color: '#eee' }}>
                <option value="">Choose friend...</option>
                {friendProfiles.map(p => <option key={p.id} value={p.id}>{p.username}</option>)}
              </select>
              <select value={gameType} onChange={e => setGameType(e.target.value as GameType)} style={{ padding: 9, borderRadius: 9, border: '1px solid #4a4051', background: '#111', color: '#eee' }}>
                {Object.entries(gameNames).map(([key,name])=><option key={key} value={key}>{name}</option>)}
              </select>
            </div>
            {(gameType==='hangman'||gameType==='twenty') && <div style={{marginTop:9}}><input type="password" autoComplete="off" maxLength={gameType==='hangman'?20:60} value={secret} onChange={e=>setSecret(e.target.value)} placeholder={gameType==='hangman'?'Secret word (4–20 letters)':'Secret answer (2–60 characters)'} style={{width:'100%',boxSizing:'border-box',padding:10,borderRadius:8,background:'#111',color:'#eee',border:'1px solid #4a4051',fontSize:16}}/><div style={{fontSize:11,color:'#bba7cf',marginTop:6}}>{gameType==='hangman'?'Your friend guesses letters before six mistakes.':'Your friend asks up to 20 yes/no questions or guesses. Answer truthfully. Exact answer wins.'}</div></div>}
            {gameType === 'rps' && <MovePicker value={rpsMove} onChange={setRpsMove} disabled={!!busy}/>}
            <div style={{ display: 'flex', gap: 7, marginTop: 7 }}>
              <input type="number" min="1" max="100" step="1" value={wager} onChange={e => setWager(e.target.value.replace(/[^0-9]/g,''))} placeholder="Wager" style={{ width: 105, padding: 9, borderRadius: 9, border: '1px solid #4a4051', background: '#111', color: '#eee' }} />
              
              <button onClick={createGame} disabled={!!busy || !opponentId || gameSlotsFull} style={{ marginLeft: 'auto', padding: '8px 11px', borderRadius: 9, border: 0, background: opponentId && !gameSlotsFull ? '#64408a' : '#302738', color: '#fff', fontWeight: 900, cursor: opponentId && !gameSlotsFull ? 'pointer' : 'default' }}>{gameSlotsFull?'Slots full':'Challenge'}</button>
            </div>
            <div style={{ marginTop: 6, color: '#625c67', fontSize: 9 }}>Pending and active games count toward your five slots. Your wager is held until the game ends, is declined, or expires.</div>
          </div>

          <div style={{ fontSize: 11, fontWeight: 900, color: '#888', textTransform: 'uppercase', letterSpacing: .7, marginBottom: 7 }}>Your games</div>
          {!games.length && <div style={{ padding: 20, borderRadius: 11, background: '#181818', textAlign: 'center', color: '#666', fontSize: 10 }}>No games yet.</div>}
          {games.slice(0, 20).map(game => (
            <div key={game.id} style={{ padding: 11, borderRadius: 13, marginBottom: 8, background: '#191919', border: `1px solid ${game.status === 'active' ? '#5d4380' : game.status === 'pending' ? '#51472e' : '#303030'}` }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <div style={{ fontSize: 22 }}>{game.game_type === 'rps' ? '✊' : '❎'}</div>
                <div style={{ flex: 1 }}><div style={{ fontWeight: 900, fontSize: 13 }}>{gameNames[game.game_type]} vs {game.opponent_username}</div><div style={{ fontSize: 9, color: '#777', marginTop: 2 }}>{game.wager} Aura each · {game.status}</div></div>
                {game.status === 'finished' || game.status === 'cancelled' ? <div style={{ fontSize: 10, fontWeight: 800, color: game.winner_id === profile.id ? '#79c285' : '#aaa' }}>{resultText(game)}</div> : null}
              </div>

              {game.game_type === 'rps' && game.status === 'pending' && game.role === 'opponent' && <div style={{ display: 'flex', flexWrap:'wrap', gap: 7, marginTop: 9 }}>
                <div style={{flex:'1 0 100%'}}><MovePicker value={acceptMoves[game.id] || 'rock'} onChange={move=>setAcceptMoves(old=>({...old,[game.id]:move}))} disabled={!!busy}/></div>
                <button onClick={() => acceptGame(game)} style={{ padding: '7px 10px', borderRadius: 8, border: 0, background: '#426b49', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>Play</button>
                <button onClick={() => cancelGame(game, true)} style={{ padding: '7px 9px', borderRadius: 8, border: '1px solid #663838', background: 'transparent', color: '#d58d8d', fontWeight: 800, cursor: 'pointer' }}>Decline</button>
              </div>}

              {game.game_type !== 'rps' && game.status === 'pending' && game.role === 'opponent' && <div style={{ display: 'flex', gap: 7, marginTop: 9 }}><button onClick={() => acceptGame(game)} style={{ flex: 1, padding: '7px 10px', borderRadius: 8, border: 0, background: '#426b49', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>Accept & escrow {game.wager}</button><button onClick={() => cancelGame(game, true)} style={{ padding: '7px 9px', borderRadius: 8, border: '1px solid #663838', background: 'transparent', color: '#d58d8d', fontWeight: 800, cursor: 'pointer' }}>Decline</button></div>}

              {game.status === 'pending' && game.role === 'challenger' && <button onClick={() => cancelGame(game)} style={{ marginTop: 8, width: '100%', padding: '6px 9px', borderRadius: 8, border: '1px solid #4d4d4d', background: 'transparent', color: '#aaa', fontWeight: 700, cursor: 'pointer' }}>Cancel challenge & refund wager</button>}

              {game.arcade_state && (game.status==='active'||game.status==='finished') && <AuraArcadeGame type={game.game_type} state={game.arcade_state} side={game.role==='challenger'?1:2} active={game.status==='active'} yourTurn={game.your_turn} busy={!!busy} play={move=>playArcade(game,move)} />}
              {(game.game_type==='hangman'||game.game_type==='twenty') && (game.status==='active'||game.status==='finished') && <WordGame game={game} busy={!!busy} play={(action,value)=>playWord(game,action,value)}/>}
              {game.game_type === 'ttt' && (game.status === 'active' || game.status === 'finished') && <div style={{marginTop:12}}>
                <div style={{textAlign:'center',padding:8,borderRadius:9,background:'#282033',color:'#e2c8ff',fontWeight:800,fontSize:12,marginBottom:10}}>{game.status==='finished'?resultText(game):game.your_turn?'Your turn':`Waiting for ${game.opponent_username}`} · You are {game.role==='challenger'?'X':'O'}</div>
                <div style={{width:300,maxWidth:'100%',margin:'0 auto',display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:7}}>
                  {(game.board || Array(9).fill('')).map((cell,i)=>{
                    const won=winningCells(game.board || []).includes(i)
                    return <button key={i} aria-label={`Cell ${i+1}: ${cell || 'empty'}`} onClick={()=>playCell(game,i)} disabled={game.status!=='active'||!game.your_turn||!!cell||!!busy} style={{aspectRatio:'1',borderRadius:12,border:won?'2px solid #91e6ad':'1px solid #554565',background:won?'#244a36':'#20192b',cursor:game.status==='active'&&game.your_turn&&!cell?'pointer':'default',padding:8}}>
                      {cell && <svg key={cell} viewBox="0 0 64 64" width="100%" height="100%" aria-hidden="true"><path className="aura-mark" d={cell==='X'?'M15 15L49 49M49 15L15 49':'M32 11a21 21 0 1 1 0 42a21 21 0 1 1 0-42'} fill="none" stroke={cell==='X'?'#91c4ff':'#e4a3ff'} strokeWidth="7" strokeLinecap="round" pathLength="100"/></svg>}
                    </button>
                  })}
                </div>
              </div>}
              {game.game_type === 'rps' && game.status === 'finished' && <div style={{marginTop:12,padding:12,borderRadius:12,background:'#241c30'}}>
                <div style={{display:'grid',gridTemplateColumns:'1fr auto 1fr',alignItems:'center',textAlign:'center',gap:8}}>
                  <div className="aura-reveal"><MoveArt move={game.your_move || ''}/><div style={{fontSize:12,fontWeight:800}}>You</div><div style={{textTransform:'capitalize',fontSize:11}}>{game.your_move || 'Unknown'}</div></div>
                  <div style={{fontWeight:900,color:'#c1a0e6'}}>VS</div>
                  <div className="aura-reveal"><MoveArt move={game.opponent_move || ''}/><div style={{fontSize:12,fontWeight:800,overflowWrap:'anywhere'}}>{game.opponent_username}</div><div style={{textTransform:'capitalize',fontSize:11}}>{game.opponent_move || 'Unknown'}</div></div>
                </div>
                <div className="aura-win" style={{marginTop:12,textAlign:'center',padding:9,borderRadius:9,background:game.winner_id===profile.id?'#244a36':'#352a43',color:game.winner_id===profile.id?'#a8f0bd':'#e2c8ff',fontWeight:900}}>{resultText(game)}</div>
              </div>}
            </div>
          ))}
        </>
      )}
    </>
  )
}
