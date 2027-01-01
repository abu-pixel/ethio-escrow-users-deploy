import fs from 'fs';
import path from 'path';

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let j = 0; j < 8; j += 1) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Buffer;
}

/**
 * Pure Node.js standard ZIP archive builder (STORE method, CRC-32).
 * Zero external dependencies — extracts natively in Windows, macOS, Linux, and Chrome/Edge.
 */
function buildZipBuffer(entries: ZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
    const data = entry.data;
    const crc = crc32(data);

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header signature
    localHeader.writeUInt16LE(20, 4); // version needed to extract
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(0, 8); // compression method: STORE
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(data.length, 18); // compressed size
    localHeader.writeUInt32LE(data.length, 22); // uncompressed size
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length
    nameBuf.copy(localHeader, 30);

    localParts.push(localHeader, data);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0); // central dir signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    centralHeader.writeUInt16LE(0, 10); // compression method: STORE
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0, 14); // mod date
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(data.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // file comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header
    nameBuf.copy(centralHeader, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0); // end of central dir signature
  endRecord.writeUInt16LE(0, 4); // disk number
  endRecord.writeUInt16LE(0, 6); // disk with central dir
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDir.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDir, endRecord]);
}

function collectExtensionFiles(baseDir: string, currentDir: string, entries: ZipEntry[]): void {
  for (const dirent of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const full = path.join(currentDir, dirent.name);
    if (dirent.isDirectory()) {
      collectExtensionFiles(baseDir, full, entries);
    } else if (dirent.isFile()) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      if (rel === 'config.json') continue; // generated dynamically below
      entries.push({
        name: `ethio-escrow-extension/${rel}`,
        data: fs.readFileSync(full),
      });
    }
  }
}

export function buildPcExtensionZip(appOrigin: string): Buffer {
  const rootDir = process.cwd();
  const extDir = path.join(rootDir, 'extension');
  if (!fs.existsSync(extDir)) {
    throw new Error('EXTENSION_DIR_MISSING');
  }

  const safeOrigin = /^https?:\/\/[^/\s?#]+$/i.test(appOrigin.trim())
    ? appOrigin.trim().replace(/\/+$/, '')
    : '';

  const entries: ZipEntry[] = [];
  collectExtensionFiles(extDir, extDir, entries);

  entries.push({
    name: 'ethio-escrow-extension/config.json',
    data: Buffer.from(JSON.stringify({ appUrl: safeOrigin }, null, 2) + '\n', 'utf8'),
  });

  // Fallback icons from public/ if extension/icons wasn't copied yet
  const hasIcon192 = entries.some((e) => e.name.endsWith('/icons/icon-192.png'));
  if (!hasIcon192) {
    const p = path.join(rootDir, 'public', 'users-pwa-192x192.png');
    if (fs.existsSync(p)) {
      entries.push({ name: 'ethio-escrow-extension/icons/icon-192.png', data: fs.readFileSync(p) });
    }
  }
  const hasIcon512 = entries.some((e) => e.name.endsWith('/icons/icon-512.png'));
  if (!hasIcon512) {
    const p = path.join(rootDir, 'public', 'users-pwa-512x512.png');
    if (fs.existsSync(p)) {
      entries.push({ name: 'ethio-escrow-extension/icons/icon-512.png', data: fs.readFileSync(p) });
    }
  }

  return buildZipBuffer(entries);
}
