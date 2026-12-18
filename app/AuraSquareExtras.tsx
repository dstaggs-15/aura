import {useRef, useState} from 'react'
import {supabase} from '@/lib/supabase'
export const PETS={dog:'🐕',cat:'🐈',fox:'🦊',rabbit:'🐇',frog:'🐸',duck:'🦆'} as const
export type Pet = {
  id: string; user_id: string; pet_type: keyof typeof PETS; name: string
  is_visible: boolean; updated_at: string; created_at: string
  score: number; upvotes: number; downvotes: number; my_vote: number
}
const PET_FEE = 25
const MAX_PETS = 5
export type Hunt={week:string;word_ties?:number;mine:number[];total:number;goal:number;members:{name:string;tokens:number}[]}
const btn={background:'#263d2b',color:'#e3f9e2',border:'1px solid #668465',borderRadius:10,padding:'10px 13px',fontWeight:800,cursor:'pointer'}
export function SquarePanel({title,onClose,children}:{title:string;onClose:()=>void;children:React.ReactNode}){
 return <div role="dialog" aria-label={title} onClick={onClose} style={{position:'fixed',inset:0,zIndex:545,background:'#000d',padding:12,display:'grid',placeItems:'center'}}><div onClick={e=>e.stopPropagation()} style={{width:'100%',maxWidth:470,maxHeight:'90dvh',overflowY:'auto',padding:16,boxSizing:'border-box',borderRadius:17,border:'1px solid #476349',color:'#eef4e7',background:'#182219'}}><div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:10,marginBottom:14}}><strong style={{fontSize:19}}>{title}</strong><button type="button" onClick={onClose} aria-label="Close" style={btn}>×</button></div>{children}</div></div>
}
const field = { width: '100%', border: '1px solid #526a51', background: '#101710', color: '#eee', borderRadius: 9, padding: 10, fontSize: 16, boxSizing: 'border-box' as const }

function PetScore({pet}: {pet: Pet}) {
  return <div style={{fontSize: 12, color: '#b5c9b2'}}>Score <b style={{color: pet.score < 0 ? '#f5aaaa' : '#d3edc6'}}>{pet.score > 0 ? '+' : ''}{pet.score}</b> · {pet.upvotes} ↑ · {pet.downvotes} ↓</div>
}

function OwnPetCard({pet, busy, onUpdate}: {
  pet: Pet; busy: boolean; onUpdate: (id: string, name: string, visible: boolean) => Promise<boolean>
}) {
  const [name,setName] = useState(pet.name)
  return <div style={{border: '1px solid #36543b', borderRadius: 12, padding: 12, background: '#202e21'}}>
    <div style={{display: 'flex', alignItems: 'center', gap: 12, marginBottom: 9}}>
      <span style={{fontSize: 36}}>{PETS[pet.pet_type]}</span>
      <div style={{flex: 1, minWidth: 0}}><b style={{overflowWrap:'anywhere'}}>{pet.name}</b><PetScore pet={pet}/></div>
      <span style={{fontSize: 11, color: '#a7bca3'}}>{pet.is_visible ? 'In Square' : 'At home'}</span>
    </div>
    <input style={field} aria-label={'Rename '+pet.name} value={name} maxLength={24} onChange={e=>setName(e.target.value)} disabled={busy}/>
    <div style={{display:'flex', flexWrap:'wrap', gap:8, marginTop:8}}>
      <button type="button" style={{...btn, flex:1, opacity:busy||!name.trim()||name.trim()===pet.name.trim()?0.5:1}} disabled={busy||!name.trim()||name.trim()===pet.name.trim()} onClick={()=>void onUpdate(pet.id,name.trim(),pet.is_visible)}>Save name</button>
      <button type="button" style={{...btn,flex:1,background:'transparent'}} disabled={busy} onClick={()=>void onUpdate(pet.id,pet.name,!pet.is_visible)}>{pet.is_visible?'Hide pet':'Show pet'}</button>
    </div>
  </div>
}

export function PetPanel({pets,hasCitizen,balance,onClose,onRefresh,notify}: {
  pets: Pet[]; hasCitizen: boolean; balance: number; onClose: ()=>void
  onRefresh: ()=>Promise<boolean>; notify:(message:string,type?:string)=>void
}) {
  const [type,setType] = useState<keyof typeof PETS>('dog')
  const [name,setName] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const pendingId = useRef<string|null>(null)
  const price = pets.length ? PET_FEE : 0
  const adopt = async () => {
    if (!hasCitizen || !name.trim() || busy || pets.length >= MAX_PETS) return
    setBusy(true); setError('')
    pendingId.current ??= crypto.randomUUID()
    const {data,error} = await supabase.rpc('adopt_square_pet',{p_pet_id:pendingId.current,p_pet_type:type,p_name:name.trim(),p_expected_price:price})
    if(error){setError(error.message);await onRefresh();setBusy(false);return}
    pendingId.current=null
    setName('')
    if(!await onRefresh()) setError('Pet adopted! Reopen Pets to refresh your collection.')
    notify(data?.price > 0 ? 'Pet adopted! '+data.price+' Aura added to the prize pool.' : 'Pet adopted!', 'pos')
    setBusy(false)
  }
  const update = async (id:string, nextName:string, visible:boolean) => {
    if (busy) return false
    setBusy(true);setError('')
    const {error} = await supabase.rpc('update_square_pet',{p_pet_id:id,p_name:nextName,p_visible:visible})
    if(error){setError(error.message);setBusy(false);return false}
    if(!await onRefresh()) setError('Saved. Reopen Pets to refresh your collection.')
    setBusy(false)
    return true
  }
  return <SquarePanel title="🐾 My pets" onClose={()=>{if(!busy)onClose()}}>
    <div style={{display:'flex',justifyContent:'space-between',gap:10,marginBottom:12,fontSize:13,color:'#b5c9b2'}}><span>{pets.length}/{MAX_PETS} companions</span><span>{balance.toLocaleString(undefined,{maximumFractionDigits:1})} Aura</span></div>
    {pets.length>0 && <div style={{display:'grid',gap:9,marginBottom:18}}>{pets.map(p=><OwnPetCard key={p.id} pet={p} busy={busy} onUpdate={update}/>)}</div>}
    {!hasCitizen ? <div>Customize a stickman to adopt a pet.</div> : pets.length<MAX_PETS ? <>
      <div style={{fontWeight:900,fontSize:16,marginBottom:4}}>Adopt a companion</div>
      <p style={{fontSize:13,color:'#b5c9b2',margin:'0 0 12px'}}>Your first pet is free. Each additional pet costs {PET_FEE} Aura once, which goes to the weekly prize pool.</p>
      <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:8}}>
        {Object.entries(PETS).map(([k,v])=><button key={k} type="button" disabled={busy} aria-pressed={type===k} onClick={()=>setType(k as keyof typeof PETS)} style={{...btn,background:type===k?'#3d603a':'#252d25',border:type===k?'2px solid #9cd38a':'1px solid #50644f'}}><div style={{fontSize:35}}>{v}</div><div style={{fontSize:12,textTransform:'capitalize'}}>{k}</div></button>)}
      </div>
      <input aria-label="New pet name" value={name} maxLength={24} disabled={busy} onChange={e=>setName(e.target.value)} placeholder="Name your pet" style={{...field,marginTop:13}}/>
      <button disabled={busy||!name.trim()} onClick={()=>void adopt()} style={{...btn,width:'100%',marginTop:10,opacity:busy||!name.trim()?0.55:1}}>{busy?'Saving…':price?'Adopt · '+price+' Aura':'Adopt free pet'}</button>
    </> : <p style={{fontSize:13,color:'#b5c9b2'}}>Your collection is full. Hide or show any pet without losing it or its votes.</p>}
    {error && <div role="alert" style={{marginTop:10,color:'#f5aaaa',fontSize:13}}>{error}</div>}
  </SquarePanel>
}

export function PetVisitPanel({username,pets,onClose,onRefresh}: {
  username:string; pets:Pet[]; onClose:()=>void; onRefresh:()=>Promise<boolean>
}) {
  const [busy,setBusy] = useState<string|null>(null)
  const [error,setError] = useState('')
  const vote = async (pet: Pet, value: number) => {
    if(busy)return
    setBusy(pet.id);setError('')
    const {error} = await supabase.rpc('vote_square_pet',{p_pet_id:pet.id,p_value:pet.my_vote===value?0:value})
    if(error)setError(error.message)
    else if(!await onRefresh())setError('Vote saved. Reopen this collection to refresh.')
    setBusy(null)
  }
  return <SquarePanel title={username+"’s pets"} onClose={()=>{if(!busy)onClose()}}>
    <p style={{fontSize:13,color:'#b5c9b2',marginBottom:12}}>Vote on each pet once. Tap your vote again to remove it. Pet scores are separate from personal Aura.</p>
    {pets.length===0 && <p>No pets are currently out in the Square.</p>}
    <div style={{display:'grid',gap:10}}>{pets.map(pet=><div key={pet.id} style={{border:'1px solid #36543b',borderRadius:12,padding:12,background:'#202e21'}}>
      <div style={{display:'flex',alignItems:'center',gap:12}}><span style={{fontSize:40}}>{PETS[pet.pet_type]}</span><div style={{flex:1,minWidth:0}}><b style={{overflowWrap:'anywhere'}}>{pet.name}</b><PetScore pet={pet}/></div></div>
      <div style={{display:'flex',gap:8,marginTop:10}}>
        <button type="button" aria-pressed={pet.my_vote===1} aria-label={'Upvote '+pet.name} disabled={busy!==null} onClick={()=>void vote(pet,1)} style={{...btn,flex:1,background:pet.my_vote===1?'#426a35':'#263d2b',borderColor:pet.my_vote===1?'#a1d087':'#668465'}}>{pet.my_vote===1?'✓ ':''}↑ Upvote</button>
        <button type="button" aria-pressed={pet.my_vote===-1} aria-label={'Downvote '+pet.name} disabled={busy!==null} onClick={()=>void vote(pet,-1)} style={{...btn,flex:1,background:pet.my_vote===-1?'#643832':'#302421',borderColor:pet.my_vote===-1?'#f09c91':'#79554c',color:'#f5c1b9'}}>{pet.my_vote===-1?'✓ ':''}↓ Downvote</button>
      </div>
    </div>)}</div>
    {error && <div role="alert" style={{marginTop:10,color:'#f5aaaa',fontSize:13}}>{error}</div>}
  </SquarePanel>
}
export function HuntProgress({hunt,onRefresh}:{hunt:Hunt|null;onRefresh:()=>void}){
 const percent=hunt?Math.min(100,100*hunt.total/Math.max(1,hunt.goal)):0
 return <section style={{background:'#182219',border:'1px solid #476349',borderRadius:12,padding:12,marginBottom:16}}><div style={{fontWeight:900,fontSize:15,marginBottom:8}}>✨ Community Events</div><div style={{color:'#b8cbb5',fontSize:12,marginBottom:10}}>A new Square scavenger hunt begins every Monday. Find the three glowing stars in Aura Square and help the whole town complete its collection!</div>{hunt?<><div style={{padding:12,background:'#253625',borderRadius:12}}><div style={{fontSize:15,fontWeight:900}}>Weekly Star Hunt</div><div style={{fontSize:13,marginTop:6}}>Your collection: {hunt.mine.length}/3 {'⭐'.repeat(hunt.mine.length)}{hunt.mine.length===3?' · completed!':''}</div><div style={{fontSize:12,marginTop:10}}>Community: {hunt.total}/{hunt.goal} stars</div><div style={{height:9,marginTop:5,borderRadius:99,background:'#152015',overflow:'hidden'}}><div style={{width:percent+'%',height:'100%',background:'#e4bd55'}}/></div>{percent===100&&<div style={{marginTop:6,color:'#f7d778',fontWeight:800}}>Community goal reached!</div>}</div><div style={{marginTop:14,fontWeight:800}}>Participants</div>{hunt.members.length===0&&<p style={{fontSize:12,color:'#adbfaa'}}>Be the first to find a star.</p>}{hunt.members.map(x=><div key={x.name} style={{display:'flex',justifyContent:'space-between',gap:8,borderBottom:'1px solid #3a4e37',padding:'9px 0',fontSize:13}}><span>{x.name}</span><b>{x.tokens}/3</b></div>)}</>:<div>Loading event…</div>}<button onClick={onRefresh} style={{...btn,marginTop:12}}>Refresh progress</button></section>
}
