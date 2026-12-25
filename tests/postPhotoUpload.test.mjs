import test from 'node:test'
import assert from 'node:assert/strict'
import { preparePostPhoto, POST_PHOTO_MAX_BYTES, isOptimizedPostImage, uploadPostPhoto, withAbortDeadline } from '../lib/postPhotoUpload.ts'

const original = new File([new Uint8Array(5_000_000)], 'camera.jpg', { type: 'image/jpeg' })

test('Safari PNG encoder fallback becomes an accurately labelled small JPEG; large images are resized', async () => {
  const previousDocument = globalThis.document
  const previousImage = globalThis.Image
  let attempts = []
  const canvas = {
    width: 0, height: 0,
    getContext() { return { clearRect() {}, fillRect() {}, drawImage() {} } },
    toBlob(callback, mime, quality) {
      attempts.push({ mime, quality, width: this.width, height: this.height })
      if (mime === 'image/webp') callback(new Blob([new Uint8Array(3_000_000)], { type: 'image/png' }))
      else callback(new Blob([new Uint8Array(this.width > 1200 ? 700_000 : 350_000)], { type: mime }))
    }
  }
  globalThis.document = { createElement() { return canvas } }
  globalThis.Image = class {
    naturalWidth = 4032
    naturalHeight = 3024
    set src(_) { queueMicrotask(() => this.onload?.()) }
    removeAttribute() {}
  }
  try {
    const result = await preparePostPhoto(original)
    assert.equal(result.type, 'image/jpeg')
    assert.ok(result.size <= POST_PHOTO_MAX_BYTES)
    assert.ok(attempts.every(a => a.width <= 1440 && a.height <= 1440))
    assert.deepEqual(attempts.map(a => a.mime), ['image/webp', 'image/jpeg', 'image/jpeg'])
    assert.equal(canvas.width, 0)
    assert.equal(canvas.height, 0)
  } finally {
    globalThis.document = previousDocument
    globalThis.Image = previousImage
  }
})

test('optimized JPEGs display immediately and legacy pictures retain their behavior', () => {
  assert.equal(isOptimizedPostImage('https://example.com/1-optimized.jpg'), true)
  assert.equal(isOptimizedPostImage('https://example.com/1.webp'), true)
  assert.equal(isOptimizedPostImage('https://example.com/1-optimized.gif'), true)
  assert.equal(isOptimizedPostImage('https://example.com/old.jpg'), false)
})

const uploadArgs = {
  baseUrl: 'https://example.com', apiKey: 'test', accessToken: 'test',
  path: 'same-optimized.jpg', file: new File(['test'], 'photo.jpg', { type: 'image/jpeg' }),
}

test('a Safari Load failed error retries the same object, using an abortable authenticated upload', async () => {
  const originalFetch = globalThis.fetch
  const requests = []
  let retryCount = 0
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    if (requests.length === 1) throw new TypeError('Load failed')
    return new Response('{}', { status: 200 })
  }
  try {
    await uploadPostPhoto({ ...uploadArgs, onRetry: () => retryCount++ })
    assert.equal(retryCount, 1)
    assert.equal(requests.length, 2)
    assert.equal(requests[0].url, requests[1].url)
    assert.ok(requests[0].options.signal instanceof AbortSignal)
    assert.equal(requests[0].options.headers['x-upsert'], 'true')
    assert.equal(requests[0].options.headers.Authorization, 'Bearer test')
    assert.equal(requests[0].options.body.get('').size, uploadArgs.file.size)
  } finally { globalThis.fetch = originalFetch }
})

test('authorization failures stop without retrying', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return new Response(JSON.stringify({ message: 'Not authorized' }), { status: 403 })
  }
  try {
    await assert.rejects(uploadPostPhoto(uploadArgs), /Not authorized/)
    assert.equal(calls, 1)
  } finally { globalThis.fetch = originalFetch }
})

test('request deadlines abort stuck requests', async () => {
  await assert.rejects(withAbortDeadline(signal => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')))
  }), 10), /aborted/)
})
