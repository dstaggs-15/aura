import { createClient } from 'npm:@supabase/supabase-js@2.106.0'
import { Input, BlobSource, MP4, QTFF, WEBM } from 'npm:mediabunny@1.66.8'

const MAX_BYTES = 1572864
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: cors })
const isUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

async function inspectVideo(file: File) {
  if (file.size < 1 || file.size > MAX_BYTES) throw new Error('Wisps must be smaller than 1.5 MB.')
  // Parse the actual container, timeline and video track. Never trust the
  // duration, filename or MIME supplied by the browser.
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM] })
  try {
    const [format, videoTrack, duration] = await Promise.all([
      input.getFormat(), input.getPrimaryVideoTrack(), input.computeDuration(),
    ])
    if (!videoTrack || !Number.isFinite(duration) || duration <= 0) throw new Error('Could not read a video track.')
    // Round up only at millisecond granularity to enforce the six-second limit.
    const durationMs = Math.ceil(duration * 1000 - 0.000001)
    if (durationMs > 6000) throw new Error('Wisps can be no longer than six seconds. Trim your clip and try again.')
    const contentType = format === MP4 ? 'video/mp4' : format === QTFF ? 'video/quicktime' : format === WEBM ? 'video/webm' : null
    if (!contentType) throw new Error('Use an MP4, MOV or WebM video.')
    return { durationMs, contentType }
  } finally { input.dispose() }
}

async function removeMedia(rows: { id: string | null; storage_path: string }[]) {
  if (!rows.length) return 0
  const { error } = await admin.storage.from('wisps').remove(rows.map(row => row.storage_path))
  if (error) throw error
  const ids = rows.map(row => row.id).filter((id): id is string => !!id)
  if (ids.length) {
    const { error: deleteError } = await admin.from('wisps').delete().eq('state', 'deleting').in('id', ids)
    if (deleteError) throw deleteError
  }
  return rows.length
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  try {
    const jobToken = req.headers.get('x-wisps-job-token')
    if (jobToken) {
      const { data: valid } = await admin.rpc('wisp_verify_job', { p_token: jobToken, p_purpose: 'cleanup' })
      if (!valid) return json({ error: 'Unauthorized' }, 401)
      const body = await req.json()
      if (body.action !== 'cleanup') return json({ error: 'Invalid job' }, 400)
      const { data, error } = await admin.rpc('wisp_cleanup_batch')
      if (error) throw error
      const removed = await removeMedia(data || [])
      return json({ ok: true, removed })
    }

    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
    if (!token) return json({ error: 'Sign in first.' }, 401)
    const { data: { user }, error: authError } = await admin.auth.getUser(token)
    if (authError || !user) return json({ error: 'Sign in first.' }, 401)
    const { data: member } = await admin.from('profiles').select('id').eq('id', user.id).eq('is_member', true).maybeSingle()
    if (!member) return json({ error: 'Aura membership required.' }, 403)

    if (req.headers.get('content-type')?.includes('multipart/form-data')) {
      if (Number(req.headers.get('content-length') || 0) > MAX_BYTES + 65536) return json({ error: 'Video is too large.' }, 413)
      const form = await req.formData()
      const file = form.get('file')
      const id = form.get('id')
      if (!(file instanceof File) || !isUuid(id)) return json({ error: 'Choose a video.' }, 400)
      let media: Awaited<ReturnType<typeof inspectVideo>>
      try { media = await inspectVideo(file) } catch (err) {
        const message = err instanceof Error && /six seconds|1.5 MB|Use an MP4/.test(err.message) ? err.message : 'Could not read this video. Try a short MP4, MOV or WebM.'
        return json({ error: message }, 400)
      }
      const { data: reserved, error: reserveError } = await admin.rpc('wisp_reserve', {
        p_user: user.id, p_id: id, p_duration: media.durationMs, p_bytes: file.size, p_type: media.contentType,
      })
      if (reserveError || !reserved) return json({ error: reserveError?.message || 'Could not reserve Wisp.' }, 409)
      if (reserved.state === 'ready') return json({ ok: true, wisp: reserved })
      const { error: uploadError } = await admin.storage.from('wisps').upload(reserved.storage_path,
        new Blob([file], { type: media.contentType }), { contentType: media.contentType, upsert: false, cacheControl: '60' })
      if (uploadError) {
        // Hide the failed reservation immediately; scheduled cleanup retries
        // removal if Storage could not confirm it.
        const { data: deleting } = await admin.rpc('wisp_change', { p_user: user.id, p_id: id, p_action: 'delete' })
        if (deleting) await removeMedia([deleting]).catch(() => {})
        console.warn('Wisp storage upload failed', uploadError.message)
        return json({ error: 'Could not upload your Wisp. Check your connection or try a smaller video.' }, 503)
      }
      const { data: wisp, error: publishError } = await admin.rpc('wisp_finalize', { p_user: user.id, p_id: id })
      if (publishError || !wisp) {
        // Leave media on a pending reservation. Cleanup handles it if publishing
        // never committed; never erase a video after an ambiguous DB response.
        return json({ error: 'Could not confirm publication. Refresh Wisps before trying again.' }, 503)
      }
      return json({ ok: true, wisp })
    }

    const body = await req.json()
    if (!isUuid(body.id) || !['star','unstar','delete'].includes(body.action)) return json({ error: 'Invalid Wisp action.' }, 400)
    const { data: wisp, error } = await admin.rpc('wisp_change', { p_user: user.id, p_id: body.id, p_action: body.action })
    if (error || !wisp) return json({ error: error?.message || 'Could not update Wisp.' }, 409)
    if (wisp.state === 'deleting') {
      await removeMedia([wisp]).catch(err => console.warn('Wisp cleanup deferred:', err?.message))
    }
    return json({ ok: true, wisp })
  } catch (err) {
    console.error('Wisps request failed:', err instanceof Error ? err.message : String(err))
    return json({ error: 'Wisps are temporarily unavailable. Please try again.' }, 500)
  }
})
