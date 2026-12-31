// One .zip file from a few files, stored as they are: pictures do not get smaller. files: [{name, bytes: Uint8Array}]
const TABLE = Array.from({length: 256}, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zip(files, when = new Date()) {
  const time = when.getHours() << 11 | when.getMinutes() << 5 | when.getSeconds() >> 1, date = when.getFullYear() - 1980 << 9 | when.getMonth() + 1 << 5 | when.getDate();
  const parts = [], list = [];
  let at = 0;
  for (const {name, bytes} of files) {
    const n = new TextEncoder().encode(name), sum = crc(bytes);
    // Both headers share these 26 bytes: version, UTF-8 names, stored, time, date, checksum, sizes, name length, no extra.
    const shared = new DataView(new ArrayBuffer(26));
    [[0, 20], [2, 0x800], [4, 0], [6, time], [8, date], [22, n.length], [24, 0]].forEach(([o, v]) => shared.setUint16(o, v, true));
    [[10, sum], [14, bytes.length], [18, bytes.length]].forEach(([o, v]) => shared.setUint32(o, v, true));
    const tail = new DataView(new ArrayBuffer(14));
    tail.setUint32(10, at, true);
    parts.push(new Uint8Array([80, 75, 3, 4]), shared, n, bytes);
    list.push(new Uint8Array([80, 75, 1, 2, 20, 0]), shared, tail, n);
    at += 30 + n.length + bytes.length;
  }
  const size = list.reduce((a, p) => a + p.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  return new Blob([...parts, ...list, end], {type: "application/zip"});
}
