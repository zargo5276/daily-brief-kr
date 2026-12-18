// 패키지 없이 zip에서 필요한 파일만 꺼낸다. 압축을 푸는 일은 Node에 들어 있는 zlib이 한다.
import { inflateRawSync } from 'node:zlib';

const MAX_FILE = 50 * 1024 * 1024;

// names에 든 파일을 글자로 꺼내 {이름: 글}로 돌려준다. 없는 파일은 빠진다.
export function unzipText(bytes, names) {
  const buffer = Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength);
  // 파일 목록은 맨 뒤에 있고, 그 자리를 알려 주는 표시(PK 05 06)를 뒤에서부터 찾는다.
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('zip 파일이 아니거나 중간에 끊겼습니다.');
  const wanted = new Set(names);
  const found = {};
  let at = buffer.readUInt32LE(end + 16);
  for (let left = buffer.readUInt16LE(end + 10); left > 0; left -= 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('zip 파일의 목록이 깨졌습니다.');
    const method = buffer.readUInt16LE(at + 10);
    const size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    if (wanted.has(name)) {
      const local = buffer.readUInt32LE(at + 42);
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const packed = buffer.subarray(start, start + size);
      if (method !== 0 && method !== 8) throw new Error(`zip 안의 ${name}을 풀 수 없는 방식입니다.`);
      found[name] = (method === 8 ? inflateRawSync(packed, { maxOutputLength: MAX_FILE }) : packed).toString('utf8');
    }
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  return found;
}
