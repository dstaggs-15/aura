import { cache } from 'react'

export const AURA_ORIGIN = 'https://aura-one-pink.vercel.app'
export const SHARE_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type SharedPost = {
  post_id: number
  username: string
  text: string
  created_at: string
  images: string[]
}

// Server-side anonymous RPC. It accepts a random share token, not a post ID.
// Never use a service role key or query the private feed on this route.
export const readSharedPost = cache(async (token: string): Promise<SharedPost | null> => {
  if (!SHARE_TOKEN.test(token)) return null
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!base || !key) return null
  const response = await fetch(new URL('/rest/v1/rpc/read_public_post_share', base), {
    method: 'POST',
    headers: { apikey: key, Authorization: 'Bearer '+key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: token }),
    cache: 'no-store',
  })
  if (!response.ok) throw new Error('Could not load shared post')
  const post = await response.json() as SharedPost | null
  if (!post || !Number.isSafeInteger(post.post_id) || typeof post.username !== 'string') return null
  const storageOrigin = new URL(base).origin
  // Only actual Aura post-media URLs may become an image/link-preview source.
  const images = (Array.isArray(post.images) ? post.images : []).filter((value): value is string => {
    if (typeof value !== 'string') return false
    try {
      const url = new URL(value)
      return url.protocol === 'https:' && url.origin === storageOrigin
        && url.pathname.startsWith('/storage/v1/object/public/posts/')
    } catch { return false }
  }).slice(0,3)
  return { ...post, text: typeof post.text === 'string' ? post.text : '', images }
})

export function shareExcerpt(text: string, max: number) {
  const value = text.replace(/\s+/g, ' ').trim()
  const chars = Array.from(value)
  return chars.length <= max ? value : chars.slice(0,max-1).join('')+'…'
}
