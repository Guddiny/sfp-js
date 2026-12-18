import { type Bytes, toUint8Array } from "./bytes";
import { CobsDecodeError } from "./errors";

/**
 * Returns the largest COBS representation of a `sourceLength`-byte sequence,
 * excluding the trailing `0x00` frame delimiter.
 */
export function maxEncodedLength(sourceLength: number): number {
  if (!Number.isInteger(sourceLength) || sourceLength < 0) {
    throw new RangeError("sourceLength must be a non-negative integer");
  }
  return sourceLength === 0 ? 1 : sourceLength + Math.ceil(sourceLength / 254);
}

/**
 * Encodes bytes with standard COBS (Consistent Overhead Byte Stuffing).
 *
 * The result never contains a zero byte. An empty input encodes to
 * `Uint8Array([0x01])`. The frame delimiter is not added by this function.
 */
export function cobsEncode(data: Bytes): Uint8Array {
  const bytes = toUint8Array(data);
  const length = bytes.length;
  const encoded = new Uint8Array(maxEncodedLength(length));

  if (length === 0) {
    encoded[0] = 0x01;
    return encoded;
  }

  let codeIndex = 0;
  let writeIndex = 1;
  let code = 1;

  for (let readIndex = 0; readIndex < length; readIndex += 1) {
    const byte = bytes[readIndex];

    if (byte === 0) {
      encoded[codeIndex] = code;
      codeIndex = writeIndex;
      writeIndex += 1;
      code = 1;
      continue;
    }

    encoded[writeIndex] = byte;
    writeIndex += 1;
    code += 1;

    // Do not emit a spurious trailing block after a run of exactly 254 bytes.
    if (code === 0xff && readIndex + 1 < length) {
      encoded[codeIndex] = code;
      codeIndex = writeIndex;
      writeIndex += 1;
      code = 1;
    }
  }

  encoded[codeIndex] = code;
  return encoded.slice(0, writeIndex);
}

/**
 * Decodes one standard COBS segment (without surrounding zero delimiters).
 *
 * An empty segment decodes to an empty array. Invalid input throws
 * `CobsDecodeError` with either `COBS_ZERO_BYTE` or `COBS_TRUNCATED`.
 */
export function cobsDecode(encodedData: Bytes): Uint8Array {
  const encoded = toUint8Array(encodedData);
  const length = encoded.length;

  if (length === 0) {
    return new Uint8Array(0);
  }

  const decoded = new Uint8Array(length);
  let writeIndex = 0;
  let index = 0;

  for (;;) {
    const codeIndex = index;
    const code = encoded[index];

    if (code === 0) {
      throw new CobsDecodeError("COBS_ZERO_BYTE", codeIndex);
    }

    index += 1;
    const blockEnd = index + code - 1;
    const copyEnd = Math.min(blockEnd, length);

    while (index < copyEnd) {
      const byte = encoded[index];
      if (byte === 0) {
        throw new CobsDecodeError("COBS_ZERO_BYTE", index);
      }
      decoded[writeIndex] = byte;
      writeIndex += 1;
      index += 1;
    }

    if (blockEnd > length) {
      throw new CobsDecodeError("COBS_TRUNCATED", codeIndex);
    }

    if (blockEnd === length) {
      break;
    }

    if (code < 0xff) {
      decoded[writeIndex] = 0;
      writeIndex += 1;
    }
  }

  return decoded.slice(0, writeIndex);
}
