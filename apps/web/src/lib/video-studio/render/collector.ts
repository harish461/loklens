import type { StreamTargetChunk } from 'mediabunny'

/**
 * Collects an encoded file from Mediabunny's StreamTarget into a Blob. Fragmented MP4 and WebM are written
 * front to back, so data is moved into Blob parts every few MB: the browser can keep large files out of the
 * page's memory. A write into the part not yet moved is patched in place; anything else is a bug and throws.
 */
export class BlobCollector {
  private parts: Blob[] = []
  private pending: Uint8Array[] = []
  private pendingBytes = 0
  private flushed = 0
  readonly writable: WritableStream<StreamTargetChunk>

  constructor(private readonly flushAt = 8 * 1024 * 1024) {
    this.writable = new WritableStream<StreamTargetChunk>({
      write: (chunk) => this.write(chunk.data, chunk.position),
    })
  }

  get size(): number {
    return this.flushed + this.pendingBytes
  }

  private append(data: Uint8Array) {
    if (!data.length) return
    this.pending.push(data)
    this.pendingBytes += data.length
    if (this.pendingBytes >= this.flushAt) this.flush()
  }

  private flush() {
    if (!this.pending.length) return
    this.parts.push(new Blob(this.pending as BlobPart[]))
    this.flushed += this.pendingBytes
    this.pending = []
    this.pendingBytes = 0
  }

  private write(data: Uint8Array, position: number) {
    if (position < this.flushed) throw new Error(`The video file was written out of order (at ${position}).`)
    if (position > this.size) this.append(new Uint8Array(position - this.size))
    // Overwrite what is already pending, then append the rest.
    let offset = position - this.flushed
    let from = 0
    let start = 0
    for (const part of this.pending) {
      if (from >= data.length) break
      const end = start + part.length
      if (offset < end) {
        const n = Math.min(end - offset, data.length - from)
        part.set(data.subarray(from, from + n), offset - start)
        from += n
        offset += n
      }
      start = end
    }
    if (from < data.length) this.append(data.slice(from))
  }

  toBlob(type: string): Blob {
    this.flush()
    return new Blob(this.parts, { type })
  }
}
