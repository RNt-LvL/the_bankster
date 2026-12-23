export function utf8Encode(value) {
  const text = String(value);
  const bytes = [];
  for (let index = 0; index < text.length; index += 1) {
    let point = text.codePointAt(index);
    if (point > 0xffff) index += 1;
    if (point <= 0x7f) bytes.push(point);
    else if (point <= 0x7ff) {
      bytes.push(0xc0 | (point >> 6), 0x80 | (point & 0x3f));
    } else if (point <= 0xffff) {
      bytes.push(0xe0 | (point >> 12), 0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f));
    } else {
      bytes.push(0xf0 | (point >> 18), 0x80 | ((point >> 12) & 0x3f),
        0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f));
    }
  }
  return Uint8Array.from(bytes);
}

export function utf8Decode(input) {
  const bytes = input instanceof Uint8Array ? input : Uint8Array.from(input ?? []);
  let output = "";
  for (let index = 0; index < bytes.length;) {
    const first = bytes[index++];
    if (first <= 0x7f) { output += String.fromCharCode(first); continue; }
    let point = 0xfffd, needed = 0, minimum = 0;
    if (first >= 0xc2 && first <= 0xdf) { point = first & 0x1f; needed = 1; minimum = 0x80; }
    else if (first >= 0xe0 && first <= 0xef) { point = first & 0x0f; needed = 2; minimum = 0x800; }
    else if (first >= 0xf0 && first <= 0xf4) { point = first & 0x07; needed = 3; minimum = 0x10000; }
    else { output += "\uFFFD"; continue; }
    if (index + needed > bytes.length) { output += "\uFFFD"; break; }
    let valid = true;
    for (let part = 0; part < needed; part += 1) {
      const next = bytes[index + part];
      if ((next & 0xc0) !== 0x80) { valid = false; break; }
      point = (point << 6) | (next & 0x3f);
    }
    if (!valid) { output += "\uFFFD"; continue; }
    index += needed;
    if (point < minimum || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) {
      output += "\uFFFD";
    } else {
      output += String.fromCodePoint(point);
    }
  }
  return output;
}

export function base64UrlEncode(input) {
  const bytes = input instanceof Uint8Array ? input : Uint8Array.from(input ?? []);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let encoded = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index], second = bytes[index + 1], third = bytes[index + 2];
    encoded += alphabet[first >> 2];
    encoded += alphabet[((first & 3) << 4) | ((second ?? 0) >> 4)];
    if (second !== undefined) encoded += alphabet[((second & 15) << 2) | ((third ?? 0) >> 6)];
    if (third !== undefined) encoded += alphabet[third & 63];
  }
  return encoded;
}
