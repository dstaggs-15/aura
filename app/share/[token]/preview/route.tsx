import { ImageResponse } from 'next/og'
import { readSharedPost, shareExcerpt } from '@/lib/publicPostShare'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const post = await readSharedPost(token)
  if (!post) return new Response('Post unavailable',{status:404,headers:{'Cache-Control':'no-store'}})
  const excerpt = shareExcerpt(post.text,240) || 'Shared a photo on Aura.'
  const fontSize = excerpt.length>160?40:excerpt.length>85?48:58
  return new ImageResponse(
    <div style={{width:'100%',height:'100%',display:'flex',flexDirection:'column',background:'#151515',color:'#f3f4f6',padding:'48px 55px',fontFamily:'sans-serif',border:'12px solid #29211a'}}>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',width:'100%',color:'#f59e0b',fontSize:34,fontWeight:700}}><span>AURA</span><span style={{color:'#aaa',fontSize:24}}>Shared post</span></div>
      <div style={{display:'flex',alignItems:'center',marginTop:36,fontSize:29,color:'#d4d4d4'}}>@{post.username}</div>
      <div style={{display:'flex',flex:1,alignItems:'center',fontSize,lineHeight:1.18,fontWeight:600,overflow:'hidden',wordBreak:'break-word'}}>{excerpt}</div>
      <div style={{display:'flex',fontSize:24,color:'#999'}}>Tap to view the full post</div>
    </div>,
    {width:1200,height:630,headers:{'Cache-Control':'private, no-store, max-age=0','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'}}
  )
}
