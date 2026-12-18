'use strict';

// src/bytes.ts
function toUint8Array(bytes, name = "bytes") {
  if (bytes instanceof Uint8Array) {
    return bytes;
  }
  if (!Array.isArray(bytes)) {
    throw new TypeError(`${name} must be a Uint8Array or an array of bytes`);
  }
  const result = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    const value = bytes[i];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 255) {
      throw new RangeError(`${name}[${i}] must be an integer from 0 to 255`);
    }
    result[i] = value;
  }
  return result;
}

// src/errors.ts
var SfpError = class extends Error {
  constructor(code, message) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
};
var CobsDecodeError = class extends SfpError {
  constructor(code, offset) {
    super(
      code,
      code === "COBS_ZERO_BYTE" ? `Unexpected zero byte in COBS segment at offset ${offset}` : `Truncated COBS block starting at offset ${offset}`
    );
    this.offset = offset;
  }
};
var ChecksumMismatchError = class extends SfpError {
  constructor(expected, actual) {
    super(
      "CHECKSUM_MISMATCH",
      `Checksum mismatch: expected 0x${hex16(expected)}, got 0x${hex16(actual)}`
    );
    this.expected = expected;
    this.actual = actual;
  }
};
var FrameTooLargeError = class extends SfpError {
  constructor(limit, length) {
    super(
      "FRAME_TOO_LARGE",
      length === void 0 ? `Frame exceeds the maximum decoded size of ${limit} bytes` : `Frame of ${length} bytes exceeds the maximum decoded size of ${limit} bytes`
    );
    this.limit = limit;
    this.length = length;
  }
};
var UnpackError = class extends SfpError {
  constructor(code, message) {
    super(code, message);
  }
};
function hex16(value) {
  return value.toString(16).toUpperCase().padStart(4, "0");
}

// src/cobs.ts
function maxEncodedLength(sourceLength) {
  if (!Number.isInteger(sourceLength) || sourceLength < 0) {
    throw new RangeError("sourceLength must be a non-negative integer");
  }
  return sourceLength === 0 ? 1 : sourceLength + Math.ceil(sourceLength / 254);
}
function cobsEncode(data) {
  const bytes = toUint8Array(data);
  const length = bytes.length;
  const encoded = new Uint8Array(maxEncodedLength(length));
  if (length === 0) {
    encoded[0] = 1;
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
    if (code === 255 && readIndex + 1 < length) {
      encoded[codeIndex] = code;
      codeIndex = writeIndex;
      writeIndex += 1;
      code = 1;
    }
  }
  encoded[codeIndex] = code;
  return encoded.slice(0, writeIndex);
}
function cobsDecode(encodedData) {
  const encoded = toUint8Array(encodedData);
  const length = encoded.length;
  if (length === 0) {
    return new Uint8Array(0);
  }
  const decoded = new Uint8Array(length);
  let writeIndex = 0;
  let index = 0;
  for (; ; ) {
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
    if (code < 255) {
      decoded[writeIndex] = 0;
      writeIndex += 1;
    }
  }
  return decoded.slice(0, writeIndex);
}

// src/crc16.ts
var CRC16_TABLE = (() => {
  const table = new Uint16Array(256);
  for (let byte = 0; byte < 256; byte += 1) {
    let value = byte;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? value >>> 1 ^ 40961 : value >>> 1;
    }
    table[byte] = value;
  }
  return table;
})();
function crc16Modbus(data) {
  const bytes = toUint8Array(data);
  let crc = 65535;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = crc >>> 8 ^ CRC16_TABLE[(crc ^ bytes[i]) & 255];
  }
  return crc & 65535;
}

// src/frame.ts
var MIN_FRAME_SIZE = 3;
var DEFAULT_MAX_FRAME_SIZE = 512;
var END_FRAME_MARKER = 0;
function encode(body) {
  const commandAndPayload = toUint8Array(body, "body");
  if (commandAndPayload.length < 1) {
    throw new RangeError("body must contain at least a command byte");
  }
  return encodeWithChecksum(commandAndPayload);
}
function encodeCommand(command, payload = []) {
  if (!Number.isInteger(command) || command < 0 || command > 255) {
    throw new RangeError("command must be an integer from 0 to 255");
  }
  const payloadBytes = toUint8Array(payload, "payload");
  const body = new Uint8Array(payloadBytes.length + 1);
  body[0] = command;
  body.set(payloadBytes, 1);
  return encodeWithChecksum(body);
}
function parseFrame(frame) {
  const bytes = toUint8Array(frame, "frame");
  if (bytes.length < MIN_FRAME_SIZE) {
    throw new RangeError(`decoded frame must be at least ${MIN_FRAME_SIZE} bytes long`);
  }
  return {
    command: bytes[0],
    payload: bytes.slice(1, -2)
  };
}
function encodeWithChecksum(body) {
  const checksum = crc16Modbus(body);
  const withChecksum = new Uint8Array(body.length + 2);
  withChecksum.set(body);
  withChecksum[body.length] = checksum >>> 8;
  withChecksum[body.length + 1] = checksum & 255;
  const encoded = cobsEncode(withChecksum);
  const wireFrame = new Uint8Array(encoded.length + 1);
  wireFrame.set(encoded);
  return wireFrame;
}

// src/decoder.ts
var Decoder = class {
  constructor(options = {}) {
    this.buffer = [];
    this.discardingFrame = false;
    const maxFrameSize = options.maxFrameSize ?? DEFAULT_MAX_FRAME_SIZE;
    if (!Number.isInteger(maxFrameSize) || maxFrameSize < MIN_FRAME_SIZE) {
      throw new RangeError(
        `maxFrameSize must be an integer greater than or equal to ${MIN_FRAME_SIZE}`
      );
    }
    this.maxFrameSize = maxFrameSize;
    this.validateCrc = options.validateCrc ?? true;
    this.maxEncodedFrameSize = maxEncodedLength(maxFrameSize);
  }
  /**
   * Number of bytes currently buffered for an unfinished frame. Zero while
   * discarding an oversized frame or when no partial frame is pending.
   */
  get pendingBytes() {
    return this.buffer.length;
  }
  /** True after an oversized frame was rejected and before its delimiter. */
  get isDiscardingFrame() {
    return this.discardingFrame;
  }
  /**
   * Adds a chunk of bytes and returns all frames and errors completed by it.
   *
   * Frames shorter than three decoded bytes are ignored without an event.
   */
  push(chunk) {
    const bytes = toUint8Array(chunk, "chunk");
    const events = [];
    for (let i = 0; i < bytes.length; i += 1) {
      const byte = bytes[i];
      if (byte === END_FRAME_MARKER) {
        if (this.discardingFrame) {
          this.discardingFrame = false;
          continue;
        }
        if (this.buffer.length === 0) {
          continue;
        }
        const segment = Uint8Array.from(this.buffer);
        this.buffer.length = 0;
        const event = this.decodeSegment(segment);
        if (event !== null) {
          events.push(event);
        }
        continue;
      }
      if (this.discardingFrame) {
        continue;
      }
      this.buffer.push(byte);
      if (this.buffer.length > this.maxEncodedFrameSize) {
        this.buffer.length = 0;
        this.discardingFrame = true;
        events.push({
          ok: false,
          error: new FrameTooLargeError(this.maxFrameSize)
        });
      }
    }
    return events;
  }
  /** Discards all buffered bytes and partial-frame state. */
  reset() {
    this.buffer.length = 0;
    this.discardingFrame = false;
  }
  decodeSegment(segment) {
    let frame;
    try {
      frame = cobsDecode(segment);
    } catch (error) {
      if (error instanceof CobsDecodeError) {
        return { ok: false, error };
      }
      throw error;
    }
    if (frame.length < MIN_FRAME_SIZE) {
      return null;
    }
    if (frame.length > this.maxFrameSize) {
      return {
        ok: false,
        error: new FrameTooLargeError(this.maxFrameSize, frame.length)
      };
    }
    if (this.validateCrc) {
      const checksumOffset = frame.length - 2;
      const expected = crc16Modbus(frame.subarray(0, checksumOffset));
      const actual = frame[checksumOffset] << 8 | frame[checksumOffset + 1];
      if (expected !== actual) {
        return { ok: false, error: new ChecksumMismatchError(expected, actual) };
      }
    }
    return { ok: true, frame };
  }
};
function decode(data, options) {
  return new Decoder(options).push(data);
}

// src/packer.ts
function assertIntegerInRange(name, value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer from ${min} to ${max}`);
  }
}
function floatToInt32(value) {
  if (Number.isNaN(value)) {
    return 0;
  }
  if (value >= 2147483648) {
    return 2147483647;
  }
  if (value <= -2147483648) {
    return -2147483648;
  }
  return Math.trunc(value);
}
var Packer = class {
  constructor() {
    this.buffer = new Uint8Array(16);
    this.writePosition = 0;
  }
  /** Number of bytes written so far. */
  get length() {
    return this.writePosition;
  }
  /** Appends an unsigned 8-bit integer. */
  packU8(value) {
    assertIntegerInRange("value", value, 0, 255);
    this.ensureCapacity(1);
    this.buffer[this.writePosition] = value;
    this.writePosition += 1;
    return this;
  }
  /** Appends an unsigned 16-bit integer in big-endian order. */
  packU16(value) {
    assertIntegerInRange("value", value, 0, 65535);
    this.ensureCapacity(2);
    this.dataViewAtWritePosition(2).setUint16(0, value, false);
    this.writePosition += 2;
    return this;
  }
  /** Appends a signed 16-bit integer in big-endian order. */
  packI16(value) {
    assertIntegerInRange("value", value, -32768, 32767);
    this.ensureCapacity(2);
    this.dataViewAtWritePosition(2).setInt16(0, value, false);
    this.writePosition += 2;
    return this;
  }
  /** Appends an unsigned 32-bit integer in big-endian order. */
  packU32(value) {
    assertIntegerInRange("value", value, 0, 4294967295);
    this.ensureCapacity(4);
    this.dataViewAtWritePosition(4).setUint32(0, value, false);
    this.writePosition += 4;
    return this;
  }
  /** Appends a signed 32-bit integer in big-endian order. */
  packI32(value) {
    assertIntegerInRange("value", value, -2147483648, 2147483647);
    this.ensureCapacity(4);
    this.dataViewAtWritePosition(4).setInt32(0, value, false);
    this.writePosition += 4;
    return this;
  }
  /**
   * Scales `value` by `scale` and appends the result as a signed 32-bit
   * big-endian integer.
   *
   * Both operands and their product use IEEE-754 single precision, matching
   * `Packer::pack_f32` in the Rust crate. Fractional parts are truncated
   * toward zero; out-of-range results saturate and NaN becomes zero.
   */
  packF32(value, scale) {
    if (typeof value !== "number" || typeof scale !== "number") {
      throw new TypeError("value and scale must be numbers");
    }
    const scaled = Math.fround(Math.fround(value) * Math.fround(scale));
    return this.packI32(floatToInt32(scaled));
  }
  /** Appends arbitrary bytes without transformation. */
  packBytes(data) {
    const bytes = toUint8Array(data, "data");
    this.ensureCapacity(bytes.length);
    this.buffer.set(bytes, this.writePosition);
    this.writePosition += bytes.length;
    return this;
  }
  /** Returns a copy of all bytes written so far. */
  finish() {
    return this.buffer.slice(0, this.writePosition);
  }
  ensureCapacity(extraBytes) {
    const required = this.writePosition + extraBytes;
    if (required <= this.buffer.length) {
      return;
    }
    let capacity = this.buffer.length;
    while (capacity < required) {
      capacity *= 2;
    }
    const next = new Uint8Array(capacity);
    next.set(this.buffer.subarray(0, this.writePosition));
    this.buffer = next;
  }
  dataViewAtWritePosition(length) {
    return new DataView(
      this.buffer.buffer,
      this.buffer.byteOffset + this.writePosition,
      length
    );
  }
};
var Unpacker = class {
  constructor(data) {
    /** Current read offset in bytes. */
    this.pos = 0;
    this.data = toUint8Array(data);
    this.view = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength);
  }
  /** Number of unread bytes. */
  get remaining() {
    return Math.max(0, this.data.length - this.pos);
  }
  /** Reads an unsigned 8-bit integer. */
  unpackU8() {
    this.ensureAvailable(1);
    const value = this.data[this.pos];
    this.pos += 1;
    return value;
  }
  /** Reads an unsigned 16-bit big-endian integer. */
  unpackU16() {
    this.ensureAvailable(2);
    const value = this.view.getUint16(this.pos, false);
    this.pos += 2;
    return value;
  }
  /** Reads a signed 16-bit big-endian integer. */
  unpackI16() {
    this.ensureAvailable(2);
    const value = this.view.getInt16(this.pos, false);
    this.pos += 2;
    return value;
  }
  /** Reads an unsigned 32-bit big-endian integer. */
  unpackU32() {
    this.ensureAvailable(4);
    const value = this.view.getUint32(this.pos, false);
    this.pos += 4;
    return value;
  }
  /** Reads a signed 32-bit big-endian integer. */
  unpackI32() {
    this.ensureAvailable(4);
    const value = this.view.getInt32(this.pos, false);
    this.pos += 4;
    return value;
  }
  /**
   * Reads a scaled signed 32-bit value as an IEEE-754 single-precision number,
   * mirroring `Unpacker::unpack_f32`.
   */
  unpackF32(scale) {
    if (typeof scale !== "number") {
      throw new TypeError("scale must be a number");
    }
    const integer = this.unpackI32();
    return Math.fround(Math.fround(integer) / Math.fround(scale));
  }
  /**
   * Reads a scaled signed 16-bit value as an IEEE-754 single-precision number,
   * mirroring `Unpacker::unpack_f16`.
   */
  unpackF16(scale) {
    if (typeof scale !== "number") {
      throw new TypeError("scale must be a number");
    }
    const integer = this.unpackI16();
    return Math.fround(Math.fround(integer) / Math.fround(scale));
  }
  /** Reads four bytes as an unscaled IEEE-754 single-precision float. */
  unpackF32Auto() {
    this.ensureAvailable(4);
    const value = this.view.getFloat32(this.pos, false);
    this.pos += 4;
    return value;
  }
  /**
   * Reads a NUL-terminated byte string into a zero-padded array of exactly
   * `maxLength` bytes.
   *
   * The cursor advances only through the terminator. If no terminator appears
   * within `maxLength` bytes, `INVALID_FRAME` is thrown after those bytes were
   * consumed, matching the Rust `Unpacker::unpack_c_string`.
   */
  unpackCString(maxLength) {
    assertIntegerInRange("maxLength", maxLength, 0, Number.MAX_SAFE_INTEGER);
    const result = new Uint8Array(maxLength);
    for (let i = 0; i < maxLength; i += 1) {
      const byte = this.unpackU8();
      result[i] = byte;
      if (byte === 0) {
        return result;
      }
    }
    throw new UnpackError(
      "INVALID_FRAME",
      `NUL terminator not found within ${maxLength} bytes`
    );
  }
  /** Reads a 12-byte UUID value. */
  unpackUuid() {
    return this.unpackBytes(12);
  }
  /** Reads exactly `length` bytes and returns them as a copy. */
  unpackBytes(length) {
    assertIntegerInRange("length", length, 0, Number.MAX_SAFE_INTEGER);
    this.ensureAvailable(length);
    const value = this.data.slice(this.pos, this.pos + length);
    this.pos += length;
    return value;
  }
  ensureAvailable(amount) {
    if (this.pos + amount > this.data.length) {
      throw new UnpackError(
        "INCOMPLETE_DATA",
        `Not enough data at offset ${this.pos}: need ${amount} byte(s), ${Math.max(0, this.data.length - this.pos)} remain`
      );
    }
  }
};

exports.ChecksumMismatchError = ChecksumMismatchError;
exports.CobsDecodeError = CobsDecodeError;
exports.DEFAULT_MAX_FRAME_SIZE = DEFAULT_MAX_FRAME_SIZE;
exports.Decoder = Decoder;
exports.END_FRAME_MARKER = END_FRAME_MARKER;
exports.FrameTooLargeError = FrameTooLargeError;
exports.MIN_FRAME_SIZE = MIN_FRAME_SIZE;
exports.Packer = Packer;
exports.SfpError = SfpError;
exports.UnpackError = UnpackError;
exports.Unpacker = Unpacker;
exports.cobsDecode = cobsDecode;
exports.cobsEncode = cobsEncode;
exports.crc16Modbus = crc16Modbus;
exports.decode = decode;
exports.encode = encode;
exports.encodeCommand = encodeCommand;
exports.maxEncodedLength = maxEncodedLength;
exports.parseFrame = parseFrame;
//# sourceMappingURL=index.cjs.map
//# sourceMappingURL=index.cjs.map