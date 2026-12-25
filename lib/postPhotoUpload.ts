// Browser-only post media preparation. Never silently send a full camera original.
export const POST_PHOTO_MAX_BYTES = 500 * 1024
const GIF_MAX_BYTES = 2 * 1024 * 1024

export async function withDeadline<T>(promise: PromiseLike<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms) }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export async function withAbortDeadline<T>(request: (signal: AbortSignal) => PromiseLike<T>, ms: number): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    return await request(controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

export function isOptimizedPostImage(url: string): boolean {
  // Keep existing WebP images visible and also display the new JPEG/GIF uploads.
  return /\.webp(?:[?#]|$)|-optimized\.(?:jpg|gif)(?:[?#]|$)/i.test(url)
}

export async function preparePostPhoto(file: File): Promise<File> {
  if (file.type === 'image/gif') {
    if (file.size > GIF_MAX_BYTES) throw new Error('This GIF is too large (2 MB maximum). Choose a smaller GIF.')
    return file
  }
  const url = URL.createObjectURL(file)
  const image = new Image()
  const canvas = document.createElement('canvas')
  try {
    await withDeadline(new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('This photo could not be opened. Try a JPEG or PNG photo.'))
      image.src = url
    }), 12000, 'Preparing this photo took too long. Please try again.')
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('This photo could not be opened.')
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Could not prepare photo. Please try again.')
    let maxSide = 1440
    let quality = 0.82
    let mime = 'image/webp'
    for (let attempt = 0; attempt < 5; attempt++) {
      const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight))
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      // White backing for transparency if Safari needs JPEG.
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      if (mime === 'image/jpeg') {
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
      }
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      const blob = await withDeadline(new Promise<Blob | null>(resolve => canvas.toBlob(resolve, mime, quality)), 5000, 'Photo compression timed out. Please try again.')
      // Safari can return PNG when asked for an unsupported WebP encoder.
      // Never label that PNG as WebP or upload it at its original size.
      if (mime === 'image/webp' && blob?.type !== mime) {
        mime = 'image/jpeg'
        attempt--
        continue
      }
      if (blob && blob.type === mime && blob.size > 0 && blob.size <= POST_PHOTO_MAX_BYTES) {
        const ext = mime === 'image/webp' ? 'webp' : 'jpg'
        return new File([blob], `photo.${ext}`, { type: mime })
      }
      maxSide = Math.round(maxSide * 0.82)
      quality = Math.max(0.58, quality - 0.07)
    }
    throw new Error('Could not compress this photo. Choose a smaller photo and try again.')
  } finally {
    image.onload = null
    image.onerror = null
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
    canvas.width = 0
    canvas.height = 0
  }
}

type UploadOptions = {
  baseUrl: string
  apiKey: string
  accessToken: string
  path: string
  file: File
  onRetry?: () => void
}

class StorageResponseError extends Error {
  readonly retryable: boolean
  constructor(message: string, retryable: boolean) { super(message); this.retryable = retryable }
}

export async function uploadPostPhoto({ baseUrl, apiKey, accessToken, path, file, onRetry }: UploadOptions): Promise<void> {
  const url = `${baseUrl.replace(/\/$/, '')}/storage/v1/object/posts/${encodeURIComponent(path)}`
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await withAbortDeadline(async signal => {
        const body = new FormData()
        // Same multipart shape as Supabase's standard Storage SDK upload.
        body.append('cacheControl', '31536000')
        body.append('', file)
        const response = await fetch(url, {
          method: 'POST',
          headers: { apikey: apiKey, Authorization: `Bearer ${accessToken}`, 'x-upsert': 'true' },
          body, signal,
        })
        if (!response.ok) {
          const payload = await response.json().catch(() => null)
          const retryable = response.status === 408 || response.status === 429 || response.status >= 500
          throw new StorageResponseError(payload?.message || `Storage returned HTTP ${response.status}`, retryable)
        }
      }, 18000)
      return
    } catch (error) {
      if (error instanceof StorageResponseError && !error.retryable) throw error
      if (attempt === 1) throw new Error('The photo upload was interrupted. Check your connection and tap Post again.')
      onRetry?.()
      await new Promise(resolve => setTimeout(resolve, 600))
    }
  }
}
