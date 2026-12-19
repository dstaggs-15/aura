import Link from 'next/link'
export default function SharedPostNotFound() {
  return <main style={{minHeight:'100dvh',display:'grid',placeItems:'center',background:'#0d0d0d',color:'#eee',padding:24,textAlign:'center'}}>
    <div><h1 style={{fontSize:24,fontWeight:800}}>Post unavailable</h1><p style={{color:'#aaa',margin:'12px 0 24px'}}>This link is invalid, or the shared post is no longer available.</p><Link href="/" style={{color:'#f59e0b',fontWeight:700}}>Go to Aura</Link></div>
  </main>
}
