import {useState} from 'react'
export const ARCADE_NAMES={rps:'Rock Paper Scissors',ttt:'Tic Tac Toe',hangman:'Hangman',twenty:'20 Questions',four:'Four in a Row',checkers:'Checkers',fleet:'Fleet Hunt'} as const
export type GameType=keyof typeof ARCADE_NAMES
export type ArcadeState={board?:number[];moves?:number[];forced?:number|null;own?:number[];incoming?:number[];shots?:number[];manualPlacement?:boolean;yourReady?:boolean;opponentReady?:boolean}
const button={border:'1px solid #5b5070',background:'#2b243b',color:'#f1e9ff',borderRadius:8,padding:8,fontWeight:800,cursor:'pointer'}
const pieceColor=(v:number)=>v===1||v===3?'#f86f70':v===2||v===4?'#f5cd63':'#20202a'

type ShipPlacement={start:number;vertical:boolean}
const FLEET_LENGTHS=[3,2,2] as const
const FLEET_COLORS=['#7095ae','#5da594','#a597c4']
const fleetCells=(start:number,vertical:boolean,length:number):number[]=>{
 if(!Number.isInteger(start)||start<0||start>=36||(vertical?Math.floor(start/6)+length>6:start%6+length>6))return []
 return Array.from({length},(_,i)=>start+i*(vertical?6:1))
}
function FleetPlacement({busy,yourTurn,play}:{busy:boolean;yourTurn:boolean;play:(move:number)=>Promise<void>}){
 const [ships,setShips]=useState<(ShipPlacement|null)[]>([null,null,null])
 const [selected,setSelected]=useState(0)
 const [vertical,setVertical]=useState(false)
 const board=Array<number>(36).fill(0)
 ships.forEach((ship,i)=>{if(ship)fleetCells(ship.start,ship.vertical,FLEET_LENGTHS[i]).forEach(cell=>board[cell]=i+1)})
 const validStart=(cell:number,direction=vertical)=>{
   const cells=fleetCells(cell,direction,FLEET_LENGTHS[selected])
   return cells.length===FLEET_LENGTHS[selected]&&cells.every(i=>board[i]===0||board[i]===selected+1)
 }
 const chooseShip=(i:number)=>{setSelected(i);setVertical(ships[i]?.vertical??false)}
 const place=(cell:number)=>{
   if(!validStart(cell)||busy||!yourTurn)return
   const next=ships.map((ship,i)=>i===selected?{start:cell,vertical}:ship)
   setShips(next)
   const unplaced=next.findIndex(ship=>!ship)
   if(unplaced!==-1){setSelected(unplaced);setVertical(false)}
 }
 const changeDirection=(direction:boolean)=>{
   setVertical(direction)
   const ship=ships[selected]
   if(ship&&validStart(ship.start,direction))setShips(old=>old.map((p,i)=>i===selected?{start:ship.start,vertical:direction}:p))
 }
 const ready=ships.every(ship=>ship!==null)
 const deploy=()=>{
   if(!ready||busy||!yourTurn)return
   // Three base-72 placement codes: start cell * 2 + orientation bit.
   const encoded=ships.reduce((sum,ship,i)=>sum+(ship!.start*2+(ship!.vertical?1:0))*72**i,1_000_000)
   void play(encoded)
 }
 return <>
  <div style={{color:'#b2c5da',fontSize:12,lineHeight:1.45,marginBottom:10}}>Place a 3-cell ship and two 2-cell ships. Select a ship, choose its direction, then tap its starting square. Your opponent cannot see your placements.</div>
  <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:5,marginBottom:8}}>{FLEET_LENGTHS.map((length,i)=><button key={i} type="button" disabled={busy||!yourTurn} onClick={()=>chooseShip(i)} style={{...button,background:selected===i?'#3f627c':'#253a4b',borderColor:selected===i?'#9ddcff':'#45637b',fontSize:11,padding:'8px 4px'}} aria-pressed={selected===i}><span style={{color:FLEET_COLORS[i],fontSize:15}}>{'▰'.repeat(length)}</span><br/>Ship {i+1} {ships[i]?'✓':'· '+length}</button>)}</div>
  <div style={{display:'flex',gap:6,marginBottom:8}}>
   <button type="button" disabled={busy||!yourTurn} aria-pressed={!vertical} onClick={()=>changeDirection(false)} style={{...button,flex:1,background:!vertical?'#3e6684':'#233647',fontSize:12}}>↔ Horizontal</button>
   <button type="button" disabled={busy||!yourTurn} aria-pressed={vertical} onClick={()=>changeDirection(true)} style={{...button,flex:1,background:vertical?'#3e6684':'#233647',fontSize:12}}>↕ Vertical</button>
  </div>
  <div style={{display:'grid',gridTemplateColumns:'repeat(6,minmax(0,1fr))',gap:3,background:'#122838',padding:6,borderRadius:9}}>
   {board.map((ship,i)=>{
     const canPlace=validStart(i)&&!busy&&yourTurn
     return <button key={i} type="button" aria-label={'Row '+(Math.floor(i/6)+1)+', column '+(i%6+1)+(ship?', ship '+ship:'')+(canPlace?', valid start':'')} disabled={!canPlace} onClick={()=>place(i)} style={{aspectRatio:1,padding:0,borderRadius:6,border:'1px solid '+(ship===selected+1?'#eef7ff':canPlace?'#5c8bac':'#31536b'),background:ship?FLEET_COLORS[ship-1]:canPlace?'#285775':'#19384a',color:'#fff',fontSize:15,cursor:canPlace?'pointer':'default',opacity:ship||canPlace?1:.75}}>{ship?'▰':''}</button>
   })}
  </div>
  <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginTop:9,gap:8}}><span style={{fontSize:11,color:'#b2c5da'}}>{ships.filter(Boolean).length}/3 ships placed · {board.filter(Boolean).length}/7 cells</span><button type="button" disabled={busy||!yourTurn} onClick={()=>{setShips([null,null,null]);setSelected(0);setVertical(false)}} style={{...button,fontSize:11,padding:'6px 9px'}}>Reset</button></div>
  <button type="button" disabled={!ready||busy||!yourTurn} onClick={deploy} style={{...button,width:'100%',marginTop:10,padding:12,background:ready?'#376b67':'#293d4f',opacity:ready?1:.55}}>{busy?'Deploying…':'Lock in fleet'}</button>
  <div style={{textAlign:'center',fontSize:10,color:'#91a7b8',marginTop:6}}>Firing begins when both fleets are locked.</div>
 </>
}

export default function AuraArcadeGame({type,state,side,active,yourTurn,busy,play}:{type:GameType;state:ArcadeState;side:1|2;active:boolean;yourTurn:boolean;busy:boolean;play:(move:number)=>Promise<void>}){
 const [selected,setSelected]=useState<number|null>(null)
 const placing=type==='fleet'&&state.manualPlacement===true&&!(state.yourReady&&state.opponentReady)
 const canPlay=active&&yourTurn&&!busy&&!placing
 const board=state.board||[]
 const legal=state.moves||[]
 const source=state.forced?state.forced-1:selected!==null&&legal.some(m=>Math.floor(m/64)===selected)?selected:null
 const destinations=legal.filter(m=>Math.floor(m/64)===source).map(m=>m%64)
 return <div style={{marginTop:12,padding:12,borderRadius:13,background:'#201a2a',color:'#eee'}}>
 <div style={{textAlign:'center',fontWeight:800,fontSize:13,color:'#d7baf4',marginBottom:10}}>{active?(placing?(state.yourReady?'Fleet locked — waiting for opponent':'Place your fleet'):(yourTurn?'Your turn':'Waiting for your opponent')):'Game complete'}</div>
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
 {type==='fleet'&&<>
  {placing&&!state.yourReady&&active ? <FleetPlacement busy={busy} yourTurn={yourTurn} play={play}/> : <>
  <div style={{fontSize:12,color:'#b2c5da',marginBottom:8}}>{placing?'Your ships are locked. Your opponent is still placing their fleet.':state.manualPlacement?'Both fleets are deployed. Find all seven occupied squares in your opponent’s waters before they find yours.':'This match uses its original deployed fleets. Find all seven occupied squares in your opponent’s waters.'}</div>
  {!placing && <><div style={{fontSize:13,fontWeight:800,marginBottom:5}}>Opponent waters · {(state.shots||[]).filter(x=>x===2).length}/7 hits</div>
  <div style={{display:'grid',gridTemplateColumns:'repeat(6,minmax(0,1fr))',gap:3,marginBottom:12}}>{(state.shots||[]).map((x,i)=><button key={i} type="button" disabled={!canPlay||x!==0} aria-label={'Target '+(i+1)+(x===2?' hit':x===1?' miss':'')} onClick={()=>void play(i)} style={{aspectRatio:1,borderRadius:7,border:'1px solid #547a9b',background:x===2?'#a33c3b':x===1?'#28394d':'#254e6b',color:'#fff',fontSize:18,cursor:canPlay&&!x?'pointer':'default'}}>{x===2?'✹':x===1?'·':''}</button>)}</div>
  </>}
  <div style={{fontSize:13,fontWeight:800,marginBottom:5}}>Your fleet</div>
  <div style={{display:'grid',gridTemplateColumns:'repeat(6,minmax(0,1fr))',gap:3}}>{(state.own||[]).map((x,i)=>{const hit=state.incoming?.[i];return <div key={i} aria-label={'Your cell '+(i+1)} style={{aspectRatio:1,borderRadius:6,border:'1px solid #365d7c',background:hit===2?'#a33c3b':x?'#8396a1':hit===1?'#263b50':'#19364c',display:'grid',placeItems:'center',fontSize:16}}>{hit===2?'✹':hit===1?'·':x?'▰':''}</div>})}</div>
  </>}
 </>}
 </div>
}
