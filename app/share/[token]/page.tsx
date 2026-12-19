import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AURA_ORIGIN, readSharedPost, shareExcerpt } from '@/lib/publicPostShare'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type Props = { params: Promise<{ token: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params
  const post = await readSharedPost(token)
  const privacy = { robots: { index: false, follow: false, nocache: true }, referrer: 'no-referrer' as const }
  if (!post) return {
    ...privacy,
    title: 'Post unavailable · Aura',
    description: 'This shared post is unavailable.',
    openGraph: { title: 'Post unavailable · Aura', description: 'This shared post is unavailable.' }
  }
  const url = AURA_ORIGIN + '/share/' + token + '?v=2'
  const title = post.text.trim() ? '@'+post.username+': '+shareExcerpt(post.text,105) : '@'+post.username+' shared a photo on Aura'
  const description = post.text.trim() || 'View this shared Aura post.'
  const preview = AURA_ORIGIN + '/share/' + token + '/preview?v=2'
  const previewImage = post.images.length
    ? {url:preview,width:1000,height:1000,type:'image/jpeg',alt:'Photo shared by @'+post.username}
    : {url:preview,width:1200,height:630,type:'image/png',alt:'Aura post'}
  return {
    ...privacy, title, description,
    openGraph: {
      title, description, url, siteName:'Aura', type:'website',
      images: [previewImage]
    },
    twitter: { card:'summary_large_image',title,description,images:[preview] }
  }
}

export default async function SharedPostPage({ params }: Props) {
  const { token } = await params
  const post = await readSharedPost(token)
  if (!post) notFound()
  const timestamp = new Date(post.created_at.endsWith('Z') ? post.created_at : post.created_at+'Z')
  const date = Number.isNaN(timestamp.getTime()) ? '' : new Intl.DateTimeFormat('en-US',{ dateStyle:'medium', timeStyle:'short', timeZone:'America/Chicago' }).format(timestamp)
  return <main style={{minHeight:'100dvh',background:'#0d0d0d',color:'#ededed',padding:'30px 16px',fontFamily:'Arial,Helvetica,sans-serif'}}>
    <div style={{maxWidth:600,margin:'0 auto'}}>
      <header style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,margin:'0 0 24px'}}>
        <Link href="/" style={{fontWeight:900,fontSize:25,color:'#f59e0b',textDecoration:'none'}}>🔥 Aura</Link>
        <Link href={'/?post='+post.post_id} style={{border:'1px solid #464646',borderRadius:10,padding:'10px 14px',color:'#eee',textDecoration:'none',fontSize:13,fontWeight:700}}>Open in Aura ↗</Link>
      </header>
      <article style={{background:'#171717',border:'1px solid #333',borderRadius:18,overflow:'hidden'}}>
        <div style={{padding:20}}>
          <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:16}}>
            <div aria-hidden="true" style={{width:45,height:45,borderRadius:14,display:'grid',placeItems:'center',background:'#332215',color:'#fbbf24',fontWeight:900,fontSize:22}}>{post.username.charAt(0).toUpperCase()}</div>
            <div style={{minWidth:0}}><div style={{fontSize:17,fontWeight:800,overflowWrap:'anywhere'}}>@{post.username}</div><div style={{fontSize:12,color:'#999',marginTop:3}}>{date}</div></div>
          </div>
          {post.text && <div style={{fontSize:17,lineHeight:1.6,whiteSpace:'pre-wrap',overflowWrap:'anywhere',unicodeBidi:'plaintext'}}>{post.text}</div>}
        </div>
        {post.images.map((url,i)=><img key={i} src={url} loading={i?'lazy':'eager'} referrerPolicy="no-referrer" alt={'Shared photo '+(i+1)} style={{width:'100%',maxHeight:720,objectFit:'contain',background:'#101010',display:'block',borderTop:'1px solid #333'}}/>)}
      </article>
      <p style={{color:'#999',fontSize:13,lineHeight:1.5,textAlign:'center',marginTop:20}}>You’re viewing a shared post. Join or sign in to Aura to vote, comment, and see the rest of the community.</p>
    </div>
  </main>
}
