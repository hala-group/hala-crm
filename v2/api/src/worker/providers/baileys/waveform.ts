/** The bars that WhatsApp draws for a voice note, estimated from the sizes of the Opus packets in an Ogg file. */
export function waveformOf(ogg: Buffer, bars = 64): Uint8Array {
  const packets: number[] = [];
  for (let page = ogg.indexOf('OggS'); page >= 0 && page + 27 <= ogg.length;) {
    const segments = ogg.subarray(page + 27, page + 27 + ogg[page + 26]);
    let size = 0;
    for (const length of segments) {
      size += length;
      if (length === 255) continue;
      if (size) packets.push(size);
      size = 0;
    }
    page = ogg.indexOf('OggS', page + 27 + segments.length);
  }
  const loudest = Math.max(...packets.slice(0, 100_000), 1);
  return Uint8Array.from({ length: bars }, (_, bar) =>
    Math.round(((packets[Math.floor((bar * packets.length) / bars)] ?? 0) / loudest) * 95) + 5);
}
