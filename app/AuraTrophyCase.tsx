import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'

const GAMES = [
  { type: 'rps', name: 'Rock Paper Scissors', icon: '✊' },
  { type: 'ttt', name: 'Tic Tac Toe', icon: '❎' },
  { type: 'hangman', name: 'Hangman', icon: '🔤' },
  { type: 'twenty', name: '20 Questions', icon: '💭' },
  {type:'four',name:'Four in a Row',icon:'🔴'},
  {type:'checkers',name:'Checkers',icon:'♛'},
  {type:'trivia',name:'Trivia Duel',icon:'🧠'},
  {type:'fleet',name:'Fleet Hunt',icon:'⚓'},
] as const
type GameType = typeof GAMES[number]['type']
type RecordCounts = { wins: number; losses: number; draws: number }
type OpponentRecord = RecordCounts & { opponent_id: string; username: string }
type GameRecord = RecordCounts & { game_type: GameType; opponents: OpponentRecord[] }

const EMPTY_RECORD: RecordCounts = { wins: 0, losses: 0, draws: 0 }
const totalPlayed = (r: RecordCounts) => r.wins + r.losses + r.draws
const winPercentage = (r: RecordCounts) => totalPlayed(r) ? (100 * r.wins / totalPlayed(r)).toLocaleString(undefined, { maximumFractionDigits: 1 }) + '%' : '—'
const count = (n: number) => n.toLocaleString()
const PAGE_SIZE = 48
const btn: CSSProperties = { border: '1px solid #625033', background: '#29231a', color: '#f7d88c', borderRadius: 9, fontWeight: 800, padding: '9px 12px', cursor: 'pointer' }
const smallLabel: CSSProperties = { fontSize: 11, color: '#b6afa2' }

function RecordSummary({ record, overall = false }: { record: RecordCounts; overall?: boolean }) {
  return (
    <div style={{ background: 'linear-gradient(145deg,#33291b,#201c16)', border: '1px solid #665137', borderRadius: 15, padding: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <div>
          <div style={smallLabel}>{overall ? 'Overall record' : 'Game record'} · W–L</div>
          <div style={{ fontSize: 30, fontWeight: 900, lineHeight: 1.15, fontVariantNumeric: 'tabular-nums' }}>
            <span style={{ color: '#a9dfaf' }}>{count(record.wins)}</span>
            <span style={{ color: '#9c9384' }}> – </span>
            <span style={{ color: '#f2a9a0' }}>{count(record.losses)}</span>
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={smallLabel}>Win percentage</div>
          <div style={{ fontSize: 26, fontWeight: 900, color: '#f8d477' }}>{winPercentage(record)}</div>
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginTop: 11, fontSize: 12, color: '#c7bcaa' }}>
        <span>{count(record.draws)} {record.draws === 1 ? 'draw' : 'draws'} · {count(totalPlayed(record))} played</span>
        <span style={{ color: '#f8d477', fontWeight: 800 }}>🏆 {count(record.wins)} {record.wins === 1 ? 'trophy' : 'trophies'}</span>
      </div>
    </div>
  )
}

function TrophyShelf({ wins }: { wins: number }) {
  const [page, setPage] = useState(0)
  const pageCount = Math.ceil(wins / PAGE_SIZE)
  const currentPage = Math.min(page, Math.max(0, pageCount - 1))
  const first = currentPage * PAGE_SIZE
  const visible = Math.min(PAGE_SIZE, wins - first)
  return (
    <section style={{ marginTop: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
        <strong style={{ fontSize: 14 }}>Trophy shelf</strong>
        <span style={{ color: '#f8d477', fontSize: 12, fontWeight: 800 }}>{count(wins)} wins</span>
      </div>
      {wins === 0 ? (
        <div style={{ background: '#1d1b18', border: '1px dashed #65563d', borderRadius: 11, padding: 20, textAlign: 'center', color: '#ada496', fontSize: 13 }}>No trophies yet.</div>
      ) : (
        <div style={{ background: '#1d1812', border: '1px solid #665137', borderRadius: 11, padding: 10 }}>
          <div role="img" aria-label={`${count(wins)} trophies, showing ${count(first + 1)} through ${count(first + visible)}`} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(39px,1fr))', gap: 5 }}>
            {Array.from({ length: visible }, (_, i) => <span key={first + i} aria-hidden="true" style={{ display: 'grid', placeItems: 'center', fontSize: 25, height: 42, borderBottom: '2px solid #7b5b2e', background: 'linear-gradient(180deg,#302316,#49351c)', borderRadius: '6px 6px 2px 2px' }}>🏆</span>)}
          </div>
          {pageCount > 1 && <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 10 }}>
            <button type="button" style={{ ...btn, opacity: currentPage === 0 ? .45 : 1 }} disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} aria-label="Previous trophies">‹</button>
            <span style={smallLabel}>{count(first + 1)}–{count(first + visible)} of {count(wins)}</span>
            <button type="button" style={{ ...btn, opacity: currentPage + 1 === pageCount ? .45 : 1 }} disabled={currentPage + 1 === pageCount} onClick={() => setPage(currentPage + 1)} aria-label="Next trophies">›</button>
          </div>}
        </div>
      )}
    </section>
  )
}

export default function AuraTrophyCase({ playerId, username, onClose, initialRivalId, initialRivalName }: { playerId: string; username: string; onClose: () => void; initialRivalId?:string;initialRivalName?:string }) {
  const [records, setRecords] = useState<GameRecord[] | null>(null)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [selectedGame, setSelectedGame] = useState<GameType | 'word' | 'rivalries' | null>(initialRivalId?'rivalries':null)
  const [rivalId,setRivalId]=useState<string|null>(initialRivalId||null)
  const [wordRecord,setWordRecord]=useState<{wins:number;solved:number;played:number;history:{day:string;answer:string;prize:number}[]}|null>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    dialog.showModal()
    return () => { if (dialog.open) dialog.close() }
  }, [])

  useEffect(() => {
    let active = true
    let fetching = false
    const load = async () => {
      if (!active || fetching || document.visibilityState === 'hidden') return
      fetching = true
      try {
        const [{ data, error: rpcError }, word] = await Promise.all([supabase.rpc('get_square_trophy_case', { p_player_id: playerId }),supabase.rpc('aura_word_trophy',{p_player_id:playerId})])
        if(active&&word.data)setWordRecord(word.data)
        if (!active) return
        if (rpcError || !Array.isArray(data)) {
          setError(true)
          return
        }
        setRecords(data as GameRecord[])
        setError(false)
      } catch {
        if (active) setError(true)
      } finally {
        fetching = false
      }
    }
    void load()
    // The database records results immediately. Refresh only while this case is
    // open and the page visible; don't add background traffic to Aura Square.
    const timer = window.setInterval(load, 15000)
    document.addEventListener('visibilitychange', load)
    window.addEventListener('focus', load)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
      window.removeEventListener('focus', load)
    }
  }, [playerId, retry])

  const overall = (records || []).reduce((sum, record) => ({
    wins: sum.wins + record.wins, losses: sum.losses + record.losses, draws: sum.draws + record.draws,
  }), EMPTY_RECORD)
  const rivals=new Map<string,OpponentRecord>()
  for(const record of records||[]) for(const opponent of record.opponents){
    const old=rivals.get(opponent.opponent_id)
    rivals.set(opponent.opponent_id,{...opponent,wins:opponent.wins+(old?.wins||0),losses:opponent.losses+(old?.losses||0),draws:opponent.draws+(old?.draws||0)})
  }
  const rival=rivalId?rivals.get(rivalId):null
  const game = GAMES.find(g => g.type === selectedGame)
  const gameRecord = records?.find(r => r.game_type === selectedGame)
  const scrollTop = () => { if (dialogRef.current) dialogRef.current.scrollTop = 0 }

  return (
    <>
      <style>{'.aura-trophy-case::backdrop{background:rgba(0,0,0,.83)} .aura-trophy-case button:focus-visible{outline:2px solid #f8d477;outline-offset:2px}'}</style>
      <dialog ref={dialogRef} className="aura-trophy-case" aria-labelledby="aura-trophy-title"
        onCancel={e => { e.preventDefault(); onClose() }}
        onClick={e => { if (e.target === e.currentTarget) onClose() }}
        style={{ margin: 'auto', borderRadius: 18, border: '1px solid #6d5938', padding: 0, background: '#141310', color: '#f5f0e6', width: 'min(500px,calc(100% - 24px))', maxWidth: 'none', maxHeight: '88dvh', overflowY: 'auto', overscrollBehavior: 'contain', boxShadow: '0 24px 70px rgba(0,0,0,.6)' }}>
        <div style={{ padding: 16, boxSizing: 'border-box' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <div aria-hidden="true" style={{ display: 'grid', placeItems: 'center', width: 47, height: 47, flexShrink: 0, borderRadius: 12, fontSize: 27, background: '#382b19', border: '1px solid #775a30' }}>🏆</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div id="aura-trophy-title" style={{ fontSize: 20, fontWeight: 900 }}>Trophy Case</div>
              <div style={{ color: '#d5b777', fontSize: 13, overflowWrap: 'anywhere' }}>{username}</div>
            </div>
            <button type="button" autoFocus aria-label="Close trophy case" onClick={onClose} style={{ width: 38, height: 38, fontSize: 24, border: 0, background: 'transparent', color: '#c4bbab', cursor: 'pointer' }}>×</button>
          </div>

          {error && <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, background: '#30221b', border: '1px solid #79523d', borderRadius: 10, padding: 10, fontSize: 12, color: '#f0c7ab' }}>
            <span style={{ flex: 1 }}>{records ? 'Could not refresh. Showing the last loaded record.' : 'Could not load this trophy case.'}</span>
            <button type="button" style={btn} onClick={() => setRetry(n => n + 1)}>Retry</button>
          </div>}
          {!records && !error && <div role="status" style={{ padding: 32, textAlign: 'center', color: '#b6afa2' }}>Loading trophies…</div>}

          {records && (selectedGame==='rivalries'?<>
            <button style={{...btn,marginBottom:12}} onClick={()=>{setSelectedGame(null);setRivalId(null);scrollTop()}}>‹ All games</button>
            <div style={{fontWeight:900,fontSize:17,marginBottom:10}}>⚔️ Rivalries</div>
            {rivalId?<><button style={{...btn,marginBottom:8}} onClick={()=>setRivalId(null)}>All opponents</button><div style={{fontWeight:800,marginBottom:8}}>{username} vs {rival?.username||initialRivalName||'opponent'}</div><RecordSummary record={rival||EMPTY_RECORD} overall/>
              <div style={{marginTop:12,fontWeight:800}}>Head-to-head by game</div>{GAMES.map(g=>{const r=records.find(x=>x.game_type===g.type)?.opponents.find(x=>x.opponent_id===rivalId)||EMPTY_RECORD;return <div key={g.type} style={{display:'flex',justifyContent:'space-between',gap:8,padding:'10px 0',borderBottom:'1px solid #3e3528',fontSize:13}}><span>{g.icon} {g.name}</span><b>{r.wins}W · {r.losses}L · {r.draws}D</b></div>})}
            </>:<>{rivals.size===0&&<div style={smallLabel}>Play a match to start a rivalry.</div>}{[...rivals.values()].sort((a,b)=>totalPlayed(b)-totalPlayed(a)).map(r=><button key={r.opponent_id} style={{...btn,width:'100%',textAlign:'left',marginBottom:7,display:'flex',justifyContent:'space-between',gap:10}} onClick={()=>{setRivalId(r.opponent_id);scrollTop()}}><span>{r.username}</span><span>{r.wins}W · {r.losses}L · {r.draws}D ›</span></button>)}</>}
          </>:selectedGame==='word'?<>
            <button style={{...btn,marginBottom:12}} onClick={()=>{setSelectedGame(null);scrollTop()}}>‹ All games</button>
            <div style={{fontWeight:900,fontSize:17,marginBottom:10}}>🔤 Aura Word Quest</div>
            {wordRecord?<><div style={{background:'#29251a',borderRadius:10,padding:12,fontSize:13}}><b>🏆 {wordRecord.wins} daily championships</b><div style={{marginTop:5}}>{wordRecord.solved} puzzles solved · {wordRecord.played} played</div></div><TrophyShelf wins={wordRecord.wins}/><div style={{marginTop:15,fontWeight:800}}>Recent championships</div>{wordRecord.history.map(r=><div key={r.day} style={{display:'flex',justifyContent:'space-between',gap:8,padding:'9px 0',borderBottom:'1px solid #3e3528',fontSize:12}}><span>{r.day} · {r.answer.toUpperCase()}</span><b>🏆{r.prize?(' '+r.prize+' Aura'):''}</b></div>)}</>:<div style={smallLabel}>Loading word trophies…</div>}
          </>:game ? <>
            <button type="button" style={{ ...btn, marginBottom: 12 }} onClick={() => { setSelectedGame(null); scrollTop() }}>‹ All games</button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 17, fontWeight: 900 }}><span aria-hidden="true">{game.icon}</span>{game.name}</div>
            <RecordSummary record={gameRecord || EMPTY_RECORD} />
            <TrophyShelf key={game.type} wins={gameRecord?.wins || 0} />
            <div style={{ marginTop: 16, fontSize: 14, fontWeight: 900, marginBottom: 8 }}>Opponent records</div>
            {!gameRecord?.opponents.length && <div style={{ ...smallLabel, padding: 12, background: '#1d1b18', borderRadius: 9 }}>No completed matches against current members.</div>}
            {gameRecord?.opponents.map(opponent => (
              <div key={opponent.opponent_id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 9px', borderBottom: '1px solid #3e3528' }}>
                <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', fontSize: 13, fontWeight: 800 }}>{opponent.username}</div>
                <div style={{ textAlign: 'right', flexShrink: 0, fontSize: 12, color: '#e1d7c6' }}><span style={{ color: '#f8d477', fontWeight: 800 }}>🏆 {count(opponent.wins)}W</span> · {count(opponent.losses)}L{opponent.draws ? ` · ${count(opponent.draws)}D` : ''}</div>
              </div>
            ))}
          </> : <>
            <RecordSummary record={overall} overall />
            <button type="button" style={{...btn,width:'100%',marginTop:10,textAlign:'left'}} onClick={()=>{setSelectedGame('rivalries');setRivalId(null);scrollTop()}}>⚔️ Rivalries · head-to-head across all games ›</button>
            <button type="button" style={{...btn,width:'100%',marginTop:7,textAlign:'left'}} onClick={()=>{setSelectedGame('word');scrollTop()}}>🔤 Word Quest {wordRecord?('· 🏆 '+wordRecord.wins):''} ›</button>

            <div style={{ margin: '16px 0 8px', fontSize: 14, fontWeight: 900 }}>Games</div>
            {GAMES.map(g => {
              const record = records.find(r => r.game_type === g.type) || EMPTY_RECORD
              return <button key={g.type} type="button" onClick={() => { setSelectedGame(g.type); scrollTop() }} style={{ display: 'flex', alignItems: 'center', textAlign: 'left', gap: 10, width: '100%', background: '#1d1b18', color: '#f5f0e6', border: '1px solid #453c2f', borderRadius: 11, padding: 10, marginBottom: 7, cursor: 'pointer' }}>
                <span aria-hidden="true" style={{ fontSize: 22, width: 31, textAlign: 'center', flexShrink: 0 }}>{g.icon}</span>
                <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: 'block', fontWeight: 800, fontSize: 13 }}>{g.name}</span><span style={{ display: 'block', ...smallLabel, marginTop: 3 }}>{count(record.wins)}W · {count(record.losses)}L · {count(record.draws)}D · {winPercentage(record)}{totalPlayed(record) ? ' wins' : ''}</span></span>
                <span style={{ color: '#f8d477', fontWeight: 800, fontSize: 12, whiteSpace: 'nowrap' }}>🏆 {count(record.wins)} <span aria-hidden="true" style={{ color: '#a49881', marginLeft: 3 }}>›</span></span>
              </button>
            })}
            {totalPlayed(overall) === 0 && <div style={{ textAlign: 'center', ...smallLabel, marginTop: 12 }}>No completed games yet.</div>}
          </>)}
          {records && <div style={{ ...smallLabel, marginTop: 13, lineHeight: 1.5 }}>Multiplayer win percentage = wins ÷ completed games. Draws are not wins or losses. Daily word championships are counted separately.</div>}
        </div>
      </dialog>
    </>
  )
}
