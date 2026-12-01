/* 从项目内复制的中文品牌图片生成 256×256 PNG 与多尺寸 ICO，无外部依赖 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
}

function readPngChunks(buf) {
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('icon-source.png 不是有效 PNG');
  const chunks = [];
  let offset = 8;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > buf.length) throw new Error('icon-source.png 数据块不完整');
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    chunks.push({ type, data });
    offset = end;
    if (type === 'IEND') break;
  }
  return chunks;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function decodePng(buf) {
  const chunks = readPngChunks(buf);
  const ihdr = chunks.find((c) => c.type === 'IHDR');
  if (!ihdr || ihdr.data.length !== 13) throw new Error('icon-source.png 缺少 IHDR');
  const width = ihdr.data.readUInt32BE(0);
  const height = ihdr.data.readUInt32BE(4);
  const bitDepth = ihdr.data[8];
  const colorType = ihdr.data[9];
  const interlace = ihdr.data[12];
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
    throw new Error('icon-source.png 需要为非交错的 8 位 RGB / RGBA PNG');
  }
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = zlib.inflateSync(Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)));
  if (raw.length !== (stride + 1) * height) throw new Error('icon-source.png 像素数据长度不符');
  const rgba = Buffer.alloc(width * height * 4);
  let previous = Buffer.alloc(stride);
  let current = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowOffset = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? current[x - channels] : 0;
      const up = y > 0 ? previous[x] : 0;
      const upLeft = y > 0 && x >= channels ? previous[x - channels] : 0;
      let value = raw[rowOffset + x];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += Math.floor((left + up) / 2);
      else if (filter === 4) value += paeth(left, up, upLeft);
      else if (filter !== 0) throw new Error('icon-source.png 使用了未知 PNG 滤波器');
      current[x] = value & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const src = x * channels;
      const dst = (y * width + x) * 4;
      rgba[dst] = current[src];
      rgba[dst + 1] = current[src + 1];
      rgba[dst + 2] = current[src + 2];
      rgba[dst + 3] = channels === 4 ? current[src + 3] : 255;
    }
    const swap = previous;
    previous = current;
    current = swap;
  }
  return { width, height, rgba };
}

function resizeArea(source, size) {
  const { width, height, rgba } = source;
  const output = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    const y0 = Math.floor(y * height / size);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * height / size));
    for (let x = 0; x < size; x++) {
      const x0 = Math.floor(x * width / size);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * width / size));
      let r = 0, g = 0, b = 0, a = 0, count = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const src = (sy * width + sx) * 4;
          r += rgba[src];
          g += rgba[src + 1];
          b += rgba[src + 2];
          a += rgba[src + 3];
          count++;
        }
      }
      const dst = (y * size + x) * 4;
      output[dst] = Math.round(r / count);
      output[dst + 1] = Math.round(g / count);
      output[dst + 2] = Math.round(b / count);
      output[dst + 3] = Math.round(a / count);
    }
  }
  return output;
}

function roundCorners(size, rgba, radius) {
  const out = Buffer.from(rgba);
  const r = Math.max(0, Math.min(size / 2, radius));
  if (!r) return out;
  const samples = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let inside = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const px = x + (sx + 0.5) / samples;
          const py = y + (sy + 0.5) / samples;
          const cx = Math.min(Math.max(px, r), size - r);
          const cy = Math.min(Math.max(py, r), size - r);
          const dx = px - cx;
          const dy = py - cy;
          if (dx * dx + dy * dy <= r * r) inside++;
        }
      }
      const dst = (y * size + x) * 4;
      out[dst + 3] = Math.round(out[dst + 3] * inside / (samples * samples));
    }
  }
  return out;
}

function encodePng(size, rgba) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function encodeIco(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((image, index) => {
    const entry = 6 + index * 16;
    header[entry] = image.size >= 256 ? 0 : image.size;
    header[entry + 1] = image.size >= 256 ? 0 : image.size;
    header[entry + 4] = 1;
    header[entry + 6] = 32;
    header.writeUInt32LE(image.data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += image.data.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.data)]);
}

function main() {
  const outDir = __dirname;
  const sourcePath = path.join(outDir, 'icon-source.png');
  const source = decodePng(fs.readFileSync(sourcePath));
  const images = ICO_SIZES.map((size) => {
    const rgba = roundCorners(size, resizeArea(source, size), Math.round(size * 0.22));
    return { size, data: encodePng(size, rgba) };
  });
  const png = images[images.length - 1].data;
  const ico = encodeIco(images);
  fs.writeFileSync(path.join(outDir, 'icon.png'), png);
  fs.writeFileSync(path.join(outDir, 'icon.ico'), ico);
  console.log('源图 ' + source.width + '×' + source.height + '（原文件未修改）');
  console.log('icon.png', png.length, 'bytes');
  console.log('icon.ico', ico.length, 'bytes', ICO_SIZES.join('/') + ' px');
}

module.exports = { decodePng, resizeArea, roundCorners, encodePng, encodeIco, ICO_SIZES };

if (require.main === module) main();
