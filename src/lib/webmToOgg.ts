// Pure-TypeScript WebM (Opus) -> Ogg Opus remuxer for voice notes.
// Chrome/Brave MediaRecorder produces audio/webm;codecs=opus, whereas WhatsApp
// native voice notes (PTT) expect audio/ogg;codecs=opus. Because the encoded
// Opus frames are already identical, we extract raw Opus packets from EBML
// clusters and wrap them in spec-compliant Ogg pages (RFC 3533 + RFC 7845)
// without re-encoding or loading heavy WASM codecs.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let r = i << 24
    for (let j = 0; j < 8; j += 1) {
      r = (r & 0x80000000) !== 0 ? ((r << 1) ^ 0x04c11db7) >>> 0 : (r << 1) >>> 0
    }
    table[i] = r >>> 0
  }
  return table
})()

function oggCrc32(data: Uint8Array): number {
  let crc = 0
  for (let i = 0; i < data.length; i += 1) {
    crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ data[i]) & 0xff]) >>> 0
  }
  return crc >>> 0
}

function readVintId(buf: Uint8Array, offset: number): { id: number; length: number } | null {
  if (offset >= buf.length) return null
  const first = buf[offset]
  if (first === 0) return null
  let length = 1
  let mask = 0x80
  while (length <= 4 && (first & mask) === 0) {
    mask >>= 1
    length += 1
  }
  if (length > 4 || offset + length > buf.length) return null
  let id = 0
  for (let i = 0; i < length; i += 1) {
    id = id * 256 + buf[offset + i]
  }
  return { id, length }
}

function readVintValue(
  buf: Uint8Array,
  offset: number,
): { value: number; length: number; unknown: boolean } | null {
  if (offset >= buf.length) return null
  const first = buf[offset]
  if (first === 0) return null
  let length = 1
  let mask = 0x80
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1
    length += 1
  }
  if (length > 8 || offset + length > buf.length) return null
  const firstVal = first & (mask - 1)
  let value = firstVal
  let allOnes = firstVal === mask - 1
  for (let i = 1; i < length; i += 1) {
    const byte = buf[offset + i]
    if (byte !== 0xff) allOnes = false
    value = value * 256 + byte
  }
  return { value, length, unknown: allOnes }
}

function readUint(buf: Uint8Array, offset: number, length: number): number {
  let value = 0
  for (let i = 0; i < length; i += 1) value = value * 256 + buf[offset + i]
  return value
}

function readFloat(buf: Uint8Array, offset: number, length: number): number {
  const view = new DataView(buf.buffer, buf.byteOffset + offset, length)
  if (length === 4) return view.getFloat32(0, false)
  if (length === 8) return view.getFloat64(0, false)
  return 48000
}

function readAscii(buf: Uint8Array, offset: number, length: number): string {
  let out = ''
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(buf[offset + i])
  return out
}

// RFC 6716 Section 3.1: exact 48 kHz sample count per Opus packet.
function opusPacketSamples(packet: Uint8Array): number {
  if (packet.length === 0) return 960
  const toc = packet[0]
  const config = (toc >> 3) & 0x1f
  let frameSamples: number
  if (config < 12) {
    frameSamples = [480, 960, 1920, 2880][config & 3]
  } else if (config < 16) {
    frameSamples = [480, 960][config & 1]
  } else {
    frameSamples = [120, 240, 480, 960][config & 3]
  }
  const code = toc & 0x03
  let frames = 1
  if (code === 1 || code === 2) frames = 2
  else if (code === 3 && packet.length >= 2) frames = Math.max(1, packet[1] & 0x3f)
  return frameSamples * frames
}

// EBML Element IDs used by WebM / Matroska audio streams.
const ID_EBML = 0x1a45dfa3
const ID_SEGMENT = 0x18538067
const ID_TRACKS = 0x1654ae6b
const ID_TRACK_ENTRY = 0xae
const ID_TRACK_NUMBER = 0xd7
const ID_TRACK_TYPE = 0x83
const ID_CODEC_ID = 0x86
const ID_CODEC_PRIVATE = 0x63a2
const ID_CODEC_DELAY = 0x56aa
const ID_AUDIO = 0xe1
const ID_SAMPLING_FREQ = 0xb5
const ID_CHANNELS = 0x9f
const ID_CLUSTER = 0x1f43b675
const ID_SIMPLE_BLOCK = 0xa3
const ID_BLOCK_GROUP = 0xa0
const ID_BLOCK = 0xa1

const TOP_LEVEL_IDS = new Set([
  ID_EBML,
  ID_SEGMENT,
  0x114d9b74, // SeekHead
  0x1549a966, // Info
  ID_TRACKS,
  ID_CLUSTER,
  0x1c53bb6b, // Cues
  0x1941a469, // Attachments
  0x1043a770, // Chapters
  0x1254c367, // Tags
])

interface ParsedWebmOpus {
  channels: number
  sampleRate: number
  preSkip: number
  opusHead: Uint8Array | null
  packets: Uint8Array[]
}

function parseBlockPackets(
  buf: Uint8Array,
  start: number,
  end: number,
  targetTrack: number,
  out: Uint8Array[],
) {
  const trackVint = readVintValue(buf, start)
  if (!trackVint) return
  if (trackVint.value !== targetTrack) return
  const headerEnd = start + trackVint.length + 3 // +2 timecode +1 flags
  if (headerEnd >= end) return
  const flags = buf[start + trackVint.length + 2]
  const lacing = (flags >> 1) & 0x03

  if (lacing === 0) {
    out.push(buf.subarray(headerEnd, end))
    return
  }

  let pos = headerEnd
  if (pos >= end) return
  const frameCount = buf[pos] + 1
  pos += 1

  if (lacing === 2) {
    // Fixed-size lacing
    const remaining = end - pos
    const frameSize = Math.floor(remaining / frameCount)
    if (frameSize <= 0) return
    for (let i = 0; i < frameCount; i += 1) {
      const fStart = pos + i * frameSize
      const fEnd = i === frameCount - 1 ? end : fStart + frameSize
      if (fEnd > fStart) out.push(buf.subarray(fStart, fEnd))
    }
    return
  }

  const sizes: number[] = []
  if (lacing === 1) {
    // Xiph lacing
    for (let i = 0; i < frameCount - 1; i += 1) {
      let size = 0
      while (pos < end) {
        const byte = buf[pos++]
        size += byte
        if (byte !== 255) break
      }
      sizes.push(size)
    }
  } else if (lacing === 3) {
    // EBML lacing
    const first = readVintValue(buf, pos)
    if (!first) return
    pos += first.length
    let prev = first.value
    sizes.push(prev)
    for (let i = 1; i < frameCount - 1; i += 1) {
      const delta = readVintValue(buf, pos)
      if (!delta) return
      pos += delta.length
      // Signed VINT bias = 2^(7*len - 1) - 1
      const bias = Math.pow(2, 7 * delta.length - 1) - 1
      prev += delta.value - bias
      sizes.push(Math.max(0, prev))
    }
  }

  let consumed = 0
  for (const size of sizes) {
    if (pos + size > end) return
    if (size > 0) out.push(buf.subarray(pos, pos + size))
    pos += size
    consumed += size
  }
  void consumed
  if (pos < end) out.push(buf.subarray(pos, end))
}

function parseWebmOpus(buf: Uint8Array): ParsedWebmOpus | null {
  // Check EBML header magic 0x1A45DFA3
  if (buf.length < 4 || buf[0] !== 0x1a || buf[1] !== 0x45 || buf[2] !== 0xdf || buf[3] !== 0xa3) {
    return null
  }

  let opusTrack = -1
  let channels = 1
  let sampleRate = 48000
  let preSkip = 312
  let opusHead: Uint8Array | null = null
  const packets: Uint8Array[] = []

  function parseTrackEntry(start: number, end: number) {
    let trackNumber = -1
    let trackType = 0
    let codecId = ''
    let trackChannels = 1
    let trackSampleRate = 48000
    let trackCodecDelay = 0
    let trackCodecPrivate: Uint8Array | null = null

    let pos = start
    while (pos < end) {
      const elem = readVintId(buf, pos)
      if (!elem) break
      const size = readVintValue(buf, pos + elem.length)
      if (!size) break
      const dataStart = pos + elem.length + size.length
      const dataEnd = size.unknown ? end : Math.min(end, dataStart + size.value)

      if (elem.id === ID_TRACK_NUMBER) {
        trackNumber = readUint(buf, dataStart, dataEnd - dataStart)
      } else if (elem.id === ID_TRACK_TYPE) {
        trackType = readUint(buf, dataStart, dataEnd - dataStart)
      } else if (elem.id === ID_CODEC_ID) {
        codecId = readAscii(buf, dataStart, dataEnd - dataStart)
      } else if (elem.id === ID_CODEC_DELAY) {
        trackCodecDelay = readUint(buf, dataStart, dataEnd - dataStart)
      } else if (elem.id === ID_CODEC_PRIVATE) {
        trackCodecPrivate = buf.subarray(dataStart, dataEnd)
      } else if (elem.id === ID_AUDIO) {
        let aPos = dataStart
        while (aPos < dataEnd) {
          const aElem = readVintId(buf, aPos)
          if (!aElem) break
          const aSize = readVintValue(buf, aPos + aElem.length)
          if (!aSize) break
          const aStart = aPos + aElem.length + aSize.length
          const aEnd = aSize.unknown ? dataEnd : Math.min(dataEnd, aStart + aSize.value)
          if (aElem.id === ID_CHANNELS) {
            trackChannels = readUint(buf, aStart, aEnd - aStart) || 1
          } else if (aElem.id === ID_SAMPLING_FREQ) {
            trackSampleRate = Math.round(readFloat(buf, aStart, aEnd - aStart)) || 48000
          }
          if (aEnd <= aPos) break
          aPos = aEnd
        }
      }

      if (dataEnd <= pos) break
      pos = dataEnd
    }

    if (trackNumber > 0 && (codecId === 'A_OPUS' || trackType === 2)) {
      if (codecId === 'A_OPUS' || opusTrack === -1) {
        opusTrack = trackNumber
        channels = trackChannels
        sampleRate = trackSampleRate
        if (
          trackCodecPrivate &&
          trackCodecPrivate.length >= 19 &&
          readAscii(trackCodecPrivate, 0, 8) === 'OpusHead'
        ) {
          opusHead = new Uint8Array(trackCodecPrivate)
          const view = new DataView(opusHead.buffer, opusHead.byteOffset, opusHead.byteLength)
          preSkip = view.getUint16(10, true)
        } else if (trackCodecDelay > 0) {
          preSkip = Math.round((trackCodecDelay * 48) / 1_000_000)
        }
      }
    }
  }

  function walkCluster(start: number, end: number): number {
    let pos = start
    while (pos < end) {
      const elem = readVintId(buf, pos)
      if (!elem) break
      // Unknown-size Cluster ends as soon as the next top-level element begins.
      if (TOP_LEVEL_IDS.has(elem.id)) return pos
      const size = readVintValue(buf, pos + elem.length)
      if (!size) break
      const dataStart = pos + elem.length + size.length
      const dataEnd = size.unknown ? end : Math.min(end, dataStart + size.value)

      if (elem.id === ID_SIMPLE_BLOCK && opusTrack > 0) {
        parseBlockPackets(buf, dataStart, dataEnd, opusTrack, packets)
      } else if (elem.id === ID_BLOCK_GROUP && opusTrack > 0) {
        let gPos = dataStart
        while (gPos < dataEnd) {
          const gElem = readVintId(buf, gPos)
          if (!gElem) break
          const gSize = readVintValue(buf, gPos + gElem.length)
          if (!gSize) break
          const gStart = gPos + gElem.length + gSize.length
          const gEnd = gSize.unknown ? dataEnd : Math.min(dataEnd, gStart + gSize.value)
          if (gElem.id === ID_BLOCK) {
            parseBlockPackets(buf, gStart, gEnd, opusTrack, packets)
          }
          if (gEnd <= gPos) break
          gPos = gEnd
        }
      }

      if (dataEnd <= pos) break
      pos = dataEnd
    }
    return pos
  }

  let pos = 0
  while (pos < buf.length) {
    const elem = readVintId(buf, pos)
    if (!elem) break
    const size = readVintValue(buf, pos + elem.length)
    if (!size) break
    const dataStart = pos + elem.length + size.length

    if (elem.id === ID_SEGMENT) {
      // Descend directly into Segment children.
      pos = dataStart
      continue
    }

    const dataEnd = size.unknown ? buf.length : Math.min(buf.length, dataStart + size.value)

    if (elem.id === ID_TRACKS) {
      let tPos = dataStart
      while (tPos < dataEnd) {
        const tElem = readVintId(buf, tPos)
        if (!tElem) break
        if (TOP_LEVEL_IDS.has(tElem.id)) break
        const tSize = readVintValue(buf, tPos + tElem.length)
        if (!tSize) break
        const tStart = tPos + tElem.length + tSize.length
        const tEnd = tSize.unknown ? dataEnd : Math.min(dataEnd, tStart + tSize.value)
        if (tElem.id === ID_TRACK_ENTRY) parseTrackEntry(tStart, tEnd)
        if (tEnd <= tPos) break
        tPos = tEnd
      }
      pos = size.unknown ? tPos : dataEnd
      continue
    }

    if (elem.id === ID_CLUSTER) {
      const next = walkCluster(dataStart, dataEnd)
      pos = size.unknown ? next : dataEnd
      continue
    }

    if (dataEnd <= pos) break
    pos = dataEnd
  }

  if (opusTrack < 0 || packets.length === 0) return null
  return { channels, sampleRate, preSkip, opusHead, packets }
}

function buildOpusHead(channels: number, sampleRate: number, preSkip: number): Uint8Array {
  const head = new Uint8Array(19)
  const view = new DataView(head.buffer)
  const magic = 'OpusHead'
  for (let i = 0; i < magic.length; i += 1) head[i] = magic.charCodeAt(i)
  head[8] = 1 // version
  head[9] = Math.max(1, Math.min(255, channels))
  view.setUint16(10, Math.max(0, Math.min(65535, preSkip)), true)
  view.setUint32(12, sampleRate || 48000, true)
  view.setInt16(16, 0, true) // output gain
  head[18] = 0 // channel mapping family
  return head
}

function buildOpusTags(vendor = 'wpp-ui'): Uint8Array {
  const vendorBytes = new TextEncoder().encode(vendor)
  const tags = new Uint8Array(8 + 4 + vendorBytes.length + 4)
  const view = new DataView(tags.buffer)
  const magic = 'OpusTags'
  for (let i = 0; i < magic.length; i += 1) tags[i] = magic.charCodeAt(i)
  view.setUint32(8, vendorBytes.length, true)
  tags.set(vendorBytes, 12)
  view.setUint32(12 + vendorBytes.length, 0, true) // 0 comments
  return tags
}

function makeOggPage(
  headerType: number,
  granule: bigint,
  serial: number,
  sequence: number,
  segments: number[],
  payloadChunks: Uint8Array[],
): Uint8Array {
  let payloadLen = 0
  for (const chunk of payloadChunks) payloadLen += chunk.length
  const page = new Uint8Array(27 + segments.length + payloadLen)
  const view = new DataView(page.buffer)

  // Capture pattern "OggS"
  page[0] = 0x4f
  page[1] = 0x67
  page[2] = 0x67
  page[3] = 0x53
  page[4] = 0 // version
  page[5] = headerType
  view.setBigUint64(6, granule, true)
  view.setUint32(14, serial >>> 0, true)
  view.setUint32(18, sequence >>> 0, true)
  view.setUint32(22, 0, true) // CRC placeholder
  page[26] = segments.length
  for (let i = 0; i < segments.length; i += 1) page[27 + i] = segments[i]

  let offset = 27 + segments.length
  for (const chunk of payloadChunks) {
    page.set(chunk, offset)
    offset += chunk.length
  }

  view.setUint32(22, oggCrc32(page), true)
  return page
}

function packetLacing(length: number): number[] {
  const out: number[] = []
  let remaining = length
  while (remaining >= 255) {
    out.push(255)
    remaining -= 255
  }
  out.push(remaining)
  return out
}

function muxOggOpus(parsed: ParsedWebmOpus): Uint8Array[] {
  const pages: Uint8Array[] = []
  const serial = ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 0x57505031
  let sequence = 0

  const head = parsed.opusHead ?? buildOpusHead(parsed.channels, parsed.sampleRate, parsed.preSkip)
  pages.push(makeOggPage(0x02, 0n, serial, sequence++, packetLacing(head.length), [head]))

  const tags = buildOpusTags()
  pages.push(makeOggPage(0x00, 0n, serial, sequence++, packetLacing(tags.length), [tags]))

  let granule = BigInt(Math.max(0, parsed.preSkip))
  let pageSegments: number[] = []
  let pageChunks: Uint8Array[] = []
  let pagePackets = 0

  const flushPage = (eos: boolean) => {
    if (pageChunks.length === 0) return
    pages.push(makeOggPage(eos ? 0x04 : 0x00, granule, serial, sequence++, pageSegments, pageChunks))
    pageSegments = []
    pageChunks = []
    pagePackets = 0
  }

  for (let i = 0; i < parsed.packets.length; i += 1) {
    const packet = parsed.packets[i]
    const lacing = packetLacing(packet.length)
    const isLast = i === parsed.packets.length - 1

    // Flush before adding if this packet would overflow the 255-segment Ogg
    // page limit or after ~25 packets (~0.5s of 20ms Opus frames) so seeking
    // stays responsive.
    if (
      pageChunks.length > 0 &&
      (pageSegments.length + lacing.length > 255 || pagePackets >= 25)
    ) {
      flushPage(false)
    }

    if (lacing.length > 255) {
      // Edge case: single packet spans multiple Ogg pages (very large packet).
      flushPage(false)
      let sliceOffset = 0
      let firstSpan = true
      while (sliceOffset < packet.length) {
        const maxBytes = 255 * 255
        const isFinalSlice = sliceOffset + maxBytes >= packet.length
        const chunk = isFinalSlice
          ? packet.subarray(sliceOffset)
          : packet.subarray(sliceOffset, sliceOffset + maxBytes)
        const segs = isFinalSlice ? packetLacing(chunk.length) : new Array<number>(255).fill(255)
        const type = (firstSpan ? 0x00 : 0x01) | (isFinalSlice && isLast ? 0x04 : 0x00)
        if (isFinalSlice) granule += BigInt(opusPacketSamples(packet))
        const pageGranule = isFinalSlice ? granule : 0xffffffffffffffffn
        pages.push(makeOggPage(type, pageGranule, serial, sequence++, segs, [chunk]))
        sliceOffset += chunk.length
        firstSpan = false
      }
      continue
    }

    pageSegments.push(...lacing)
    pageChunks.push(packet)
    pagePackets += 1
    granule += BigInt(opusPacketSamples(packet))

    if (isLast) flushPage(true)
  }

  return pages
}

// Convert a recorded WebM Opus Blob into an Ogg Opus Blob for WhatsApp PTT.
// Returns the original blob untouched if it is already Ogg or not a WebM Opus stream.
export async function webmToOgg(blob: Blob): Promise<Blob> {
  if (!blob || blob.size < 4) return blob
  const type = (blob.type || '').toLowerCase()
  if (type.startsWith('audio/ogg')) return blob
  try {
    const buffer = await blob.arrayBuffer()
    const bytes = new Uint8Array(buffer)
    // Already Ogg ("OggS")
    if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
      return new Blob([bytes], { type: 'audio/ogg; codecs=opus' })
    }
    const parsed = parseWebmOpus(bytes)
    if (!parsed) return blob
    const oggPages = muxOggOpus(parsed)
    return new Blob(oggPages as BlobPart[], { type: 'audio/ogg; codecs=opus' })
  } catch (error) {
    console.warn('[wui] WebM -> OGG transcode failed, falling back to original blob', error)
    return blob
  }
}
