import { supabase } from './supabase'
import { withAbortDeadline, withDeadline } from './postPhotoUpload'

export const WISP_MAX_BYTES = 1572864
export const WISP_MAX_SECONDS = 6

export type Wisp = {
  id: string; user_id: string; storage_path: string; duration_ms: number; file_bytes: number; aura: number
  content_type: string; created_at: string; expires_at: string; starred_at: string | null
}
export const isActiveWisp = (w: Wisp, now = Date.now()) => new Date(w.expires_at).getTime() > now

export async function wispRequest(body: FormData | { id: string; action: 'star' | 'unstar' | 'delete' }) {
  const { data: { session } } = await withDeadline(supabase.auth.getSession(), 10000, 'Could not connect. Try again.')
  if (!session) throw new Error('Sign in again to use Wisps.')
  const headers: Record<string,string> = {
    Authorization: `Bearer ${session.access_token}`,
    apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  }
  if (!(body instanceof FormData)) headers['Content-Type'] = 'application/json'
  try {
    return await withAbortDeadline(async signal => {
      const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/wisps`, {
        method: 'POST', headers, body: body instanceof FormData ? body : JSON.stringify(body), signal,
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not connect to Wisps. Try again.')
      return data as { ok: boolean; wisp: Wisp }
    }, 40000)
  } catch (err) {
    if (err instanceof Error && (err.name === 'AbortError' || err instanceof TypeError)) {
      throw new Error('Your connection was interrupted. Refresh Wisps before trying again.')
    }
    throw err
  }
}

// Native playback first, with a lightweight mobile-friendly transcode when the
// camera original is large, longer than six seconds or a less portable MOV.
export async function prepareWispVideo(file: File, duration: number): Promise<File> {
  if (duration > 0 && duration <= 5.95 && file.size <= WISP_MAX_BYTES &&
      ['video/mp4','video/webm'].includes(file.type)) return file
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
    if (duration <= WISP_MAX_SECONDS && file.size <= WISP_MAX_BYTES) return file
    throw new Error('Your browser cannot compress this video. Choose a clip under 6 seconds and 1.5 MB.')
  }
  const mime = ['video/mp4','video/webm;codecs=vp8,opus','video/webm'].find(type => MediaRecorder.isTypeSupported(type))
  if (!mime) throw new Error('Your browser cannot prepare this video. Try a smaller MP4.')
  const video = document.createElement('video')
  const canvas = document.createElement('canvas')
  const url = URL.createObjectURL(file)
  video.playsInline = true
  video.preload = 'auto'
  video.src = url
  // Keep the decoding element attached for mobile Safari's inline decoder.
  video.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0;pointer-events:none;'
  document.body.appendChild(video)
  // Capture the original audio without playing it through the phone speaker.
  const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  let audio: AudioContext | undefined
  let stream: MediaStream | undefined
  let recorder: MediaRecorder | undefined
  let frame = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    let audioDestination: MediaStreamAudioDestinationNode | undefined
    if (AudioCtor) {
      audio = new AudioCtor()
      const source = audio.createMediaElementSource(video)
      audioDestination = audio.createMediaStreamDestination()
      source.connect(audioDestination)
      // Resume within the user's Post gesture, before waiting for decoding.
      void audio.resume().catch(() => {})
    } else video.muted = true

    await withDeadline(video.play(), 12000, 'Could not open the video for compression.')
    video.pause()
    if (!video.videoWidth || !video.videoHeight) throw new Error('This video could not be decoded.')
    if (video.currentTime > 0.01) {
      await withDeadline(new Promise<void>(resolve => {
        video.addEventListener('seeked', () => resolve(), { once: true })
        video.currentTime = 0
      }), 5000, 'Could not rewind the video.')
    }
    const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight))
    canvas.width = Math.max(2, Math.floor(video.videoWidth * scale / 2) * 2)
    canvas.height = Math.max(2, Math.floor(video.videoHeight * scale / 2) * 2)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Could not prepare video.')
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    stream = canvas.captureStream(24)
    if (audioDestination) for (const track of audioDestination.stream.getAudioTracks()) stream.addTrack(track)
    const chunks: Blob[] = []
    recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 850000, audioBitsPerSecond: 64000 })
    const rec = recorder
    const stopped = new Promise<Blob>((resolve, reject) => {
      rec.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
      rec.onerror = () => reject(new Error('Video compression failed.'))
      rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType.split(';')[0] }))
    })
    void stopped.catch(() => {})
    const stop = () => {
      if (rec.state !== 'inactive') rec.stop()
      video.pause()
    }
    const draw = () => {
      if (rec.state === 'inactive') return
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      if (video.currentTime >= 5.75 || video.ended) { stop(); return }
      frame = requestAnimationFrame(draw)
    }
    video.onended = stop
    rec.start(250)
    timer = setTimeout(stop, 5750)
    await withDeadline(video.play(), 5000, 'Could not replay the video.')
    draw()
    const blob = await withDeadline(stopped, 10000, 'Video compression timed out.')
    if (!blob.size || blob.size > WISP_MAX_BYTES) throw new Error('Video is still too large. Try a shorter clip.')
    return new File([blob], blob.type === 'video/mp4' ? 'wisp.mp4' : 'wisp.webm', { type: blob.type })
  } catch (error) {
    // A small valid original remains usable if a particular browser encoder fails.
    if (duration <= WISP_MAX_SECONDS && file.size <= WISP_MAX_BYTES &&
        ['video/mp4','video/webm','video/quicktime'].includes(file.type)) return file
    throw error instanceof Error ? error : new Error('Could not compress this video.')
  } finally {
    if (timer) clearTimeout(timer)
    cancelAnimationFrame(frame)
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    stream?.getTracks().forEach(track => track.stop())
    video.pause()
    video.removeAttribute('src')
    video.load()
    video.remove()
    URL.revokeObjectURL(url)
    canvas.width = 0
    canvas.height = 0
    if (audio) void audio.close().catch(() => {})
  }
}
