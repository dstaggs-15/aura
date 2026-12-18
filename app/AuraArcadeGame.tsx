import {useState} from 'react'
export const ARCADE_NAMES={rps:'Rock Paper Scissors',ttt:'Tic Tac Toe',hangman:'Hangman',twenty:'20 Questions',four:'Four in a Row',checkers:'Checkers',trivia:'Trivia Duel',fleet:'Fleet Hunt'} as const
export type GameType=keyof typeof ARCADE_NAMES
export type ArcadeState={board?:number[];moves?:number[];forced?:number|null;round?:number;score1?:number;score2?:number;question?:{question:string;options:string[]}|null;own?:number[];incoming?:number[];shots?:number[]}
const button={border:'1px solid #5b5070',background:'#2b243b',color:'#f1e9ff',borderRadius:8,padding:8,fontWeight:800,cursor:'pointer'}
const pieceColor=(v:number)=>v===1||v===3?'#f86f70':v===2||v===4?'#f5cd63':'#20202a'
export default function AuraArcadeGame({type,state,side,active,yourTurn,busy,play}:{type:GameType;state:ArcadeState;side:1|2;active:boolean;yourTurn:boolean;busy:boolean;play:(move:number)=>Promise<void>}){
 const [selected,setSelected]=useState<number|null>(null)
 const canPlay=active&&yourTurn&&!busy
 const board=state.board||[]
 const legal=state.moves||[]
 const source=state.forced?state.forced-1:selected!==null&&legal.some(m=>Math.floor(m/64)===selected)?selected:null
 const destinations=legal.filter(m=>Math.floor(m/64)===source).map(m=>m%64)
 return <div style={{marginTop:12,padding:12,borderRadius:13,background:'#201a2a',color:'#eee'}}>
 <div style={{textAlign:'center',fontWeight:800,fontSize:13,color:'#d7baf4',marginBottom:10}}>{active?(yourTurn?'Your turn':'Waiting for your opponent'):'Game complete'}</div>
 {type==='four'&&<>
  <div style={{fontSize:12,marginBottom:8,textAlign:'center'}}>Drop a piece in a column. Four connected pieces win. You are {side===1?'🔴 red':'🟡 gold'}.</div>
  <div style={{display:'grid',gridTemplateColumns:'repeat(7,minmax(0,1fr))',gap:4,marginBottom:5}}>{Array.from({length:7},(_,col)=><button key={col} type="button" style={{...button,padding:'9px 0',opacity:canPlay&&board[col]===0?1:.45}} disabled={!canPlay||board[col]!==0} onClick={()=>void play(col)} aria-label={'Drop in column '+(col+1)}>↓</button>)}</div>
  <div style={{display:'grid',gridTemplateColumns:'repeat(7,minmax(0,1fr))',gap:4,padding:7,background:'#493974',borderRadius:11}}>{board.map((p,i)=><div key={i} aria-label={p===1?'Red':p===2?'Gold':'Empty'} style={{aspectRatio:'1',borderRadius:'50%',background:pieceColor(p),boxShadow:p?'inset 0 0 0 2px #ffffff30':'inset 0 2px 5px #0006'}}/>)}</div>
 </>}
 {type==='checkers'&&<>
  <div style={{fontSize:12,marginBottom:8,textAlign:'center'}}>You are {side===1?'🔴 red':'🟡 gold'}. Captures are required. Jump again when possible.</div>
  <div style={{display:'grid',gridTemplateColumns:'repeat(8,minmax(0,1fr))',border:'3px solid #554436',borderRadius:9,overflow:'hidden'}}>{Array.from({length:64},(_,visual)=>{const i=side===1?visual:63-visual,p=board[i]||0,dark=(Math.floor(i/8)+i%8)%2===1,src=legal.some(m=>Math.floor(m/64)===i),dest=destinations.includes(i);return <button type="button" key={visual} aria-label={'Square '+(i+1)+(p?' piece '+p:'')+(dest?', legal destination':'')} disabled={!canPlay||(!src&&!dest)} onClick={()=>{if(dest&&source!==null){setSelected(null);void play(source*64+i)}else if(src)setSelected(i)}} style={{aspectRatio:1,padding:0,border:'none',background:source===i?'#b19a60':dest?'#6da96e':dark?'#765a43':'#d3b793',display:'grid',placeItems:'center',cursor:canPlay&&(src||dest)?'pointer':'default'}}>{p>0&&<span style={{width:'76%',aspectRatio:1,borderRadius:'50%',background:pieceColor(p),border:src?'2px solid #fff9':'2px solid #0003',boxShadow:'0 2px 3px #0005',display:'grid',placeItems:'center',fontSize:14,color:'#352211'}}>{p>2?'♛':''}</span>}{dest&&p===0&&<span style={{fontSize:18,color:'#173b1d'}}>●</span>}</button>})}</div>
  {state.forced!=null&&yourTurn&&<div style={{fontSize:12,marginTop:8,color:'#e7d3a4'}}>Continue the capture with the same piece.</div>}
 </>}
 {type==='trivia'&&<>
  <div style={{display:'flex',justifyContent:'space-between',padding:9,background:'#332740',borderRadius:10,marginBottom:10,fontSize:13}}><b>You: {side===1?state.score1:state.score2}</b><b>Opponent: {side===1?state.score2:state.score1}</b></div>
  {active&&state.question&&<><div style={{fontSize:11,color:'#c8b6dd'}}>Question {state.round} of 5</div><div style={{fontWeight:800,fontSize:15,margin:'7px 0 10px'}}>{state.question.question}</div><div style={{display:'grid',gap:6}}>{state.question.options.map((s,i)=><button type="button" key={i} disabled={!canPlay} style={{...button,opacity:canPlay?1:.65,textAlign:'left'}} onClick={()=>void play(i)}>{s}</button>)}</div></>}
 </>}
 {type==='fleet'&&<>
  <div style={{fontSize:12,color:'#b2c5da',marginBottom:8}}>Your three ships are deployed automatically. Find all seven occupied squares in your opponent’s waters before they find yours.</div>
  <div style={{fontSize:13,fontWeight:800,marginBottom:5}}>Opponent waters · {(state.shots||[]).filter(x=>x===2).length}/7 hits</div>
  <div style={{display:'grid',gridTemplateColumns:'repeat(6,minmax(0,1fr))',gap:3,marginBottom:12}}>{(state.shots||[]).map((x,i)=><button key={i} type="button" disabled={!canPlay||x!==0} aria-label={'Target '+(i+1)+(x===2?' hit':x===1?' miss':'')} onClick={()=>void play(i)} style={{aspectRatio:1,borderRadius:7,border:'1px solid #547a9b',background:x===2?'#a33c3b':x===1?'#28394d':'#254e6b',color:'#fff',fontSize:18,cursor:canPlay&&!x?'pointer':'default'}}>{x===2?'✹':x===1?'·':''}</button>)}</div>
  <div style={{fontSize:13,fontWeight:800,marginBottom:5}}>Your fleet</div>
  <div style={{display:'grid',gridTemplateColumns:'repeat(6,minmax(0,1fr))',gap:3}}>{(state.own||[]).map((x,i)=>{const hit=state.incoming?.[i];return <div key={i} aria-label={'Your cell '+(i+1)} style={{aspectRatio:1,borderRadius:6,border:'1px solid #365d7c',background:hit===2?'#a33c3b':x?'#8396a1':hit===1?'#263b50':'#19364c',display:'grid',placeItems:'center',fontSize:16}}>{hit===2?'✹':hit===1?'·':x?'▰':''}</div>})}</div>
 </>}
 </div>
}
