import { type Bytes, toUint8Array } from "./bytes";
import { UnpackError } from "./errors";

function assertIntegerInRange(name: string, value: number, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer from ${min} to ${max}`);
  }
}

function floatToInt32(value: number): number {
  // Rust's float-to-int casts truncate toward zero, saturate on overflow and
  // turn NaN into zero. Reproduce those semantics for protocol parity.
  if (Number.isNaN(value)) {
    return 0;
  }
  if (value >= 0x80000000) {
    return 0x7fffffff;
  }
  if (value <= -0x80000000) {
    return -0x80000000;
  }
  return Math.trunc(value);
}

/**
 * A growable big-endian binary writer.
 *
 * Methods append values and return the same instance, so calls can be chained.
 * Call `finish()` to obtain the encoded body. Primitive integer values must be
 * in their TypeScript/JavaScript type range; otherwise a `RangeError` is
 * thrown.
 *
 * @example
 * const body = new Packer()
 *   .packU8(0x10)
 *   .packU16(1234)
 *   .packF32(1.5, 100)
 *   .finish();
 */
export class Packer {
  private buffer = new Uint8Array(16);
  private writePosition = 0;

  /** Number of bytes written so far. */
  get length(): number {
    return this.writePosition;
  }

  /** Appends an unsigned 8-bit integer. */
  packU8(value: number): this {
    assertIntegerInRange("value", value, 0, 0xff);
    this.ensureCapacity(1);
    this.buffer[this.writePosition] = value;
    this.writePosition += 1;
    return this;
  }

  /** Appends an unsigned 16-bit integer in big-endian order. */
  packU16(value: number): this {
    assertIntegerInRange("value", value, 0, 0xffff);
    this.ensureCapacity(2);
    this.dataViewAtWritePosition(2).setUint16(0, value, false);
    this.writePosition += 2;
    return this;
  }

  /** Appends a signed 16-bit integer in big-endian order. */
  packI16(value: number): this {
    assertIntegerInRange("value", value, -0x8000, 0x7fff);
    this.ensureCapacity(2);
    this.dataViewAtWritePosition(2).setInt16(0, value, false);
    this.writePosition += 2;
    return this;
  }

  /** Appends an unsigned 32-bit integer in big-endian order. */
  packU32(value: number): this {
    assertIntegerInRange("value", value, 0, 0xffffffff);
    this.ensureCapacity(4);
    this.dataViewAtWritePosition(4).setUint32(0, value, false);
    this.writePosition += 4;
    return this;
  }

  /** Appends a signed 32-bit integer in big-endian order. */
  packI32(value: number): this {
    assertIntegerInRange("value", value, -0x80000000, 0x7fffffff);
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
  packF32(value: number, scale: number): this {
    if (typeof value !== "number" || typeof scale !== "number") {
      throw new TypeError("value and scale must be numbers");
    }
    const scaled = Math.fround(Math.fround(value) * Math.fround(scale));
    return this.packI32(floatToInt32(scaled));
  }

  /** Appends arbitrary bytes without transformation. */
  packBytes(data: Bytes): this {
    const bytes = toUint8Array(data, "data");
    this.ensureCapacity(bytes.length);
    this.buffer.set(bytes, this.writePosition);
    this.writePosition += bytes.length;
    return this;
  }

  /** Returns a copy of all bytes written so far. */
  finish(): Uint8Array {
    return this.buffer.slice(0, this.writePosition);
  }

  private ensureCapacity(extraBytes: number): void {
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

  private dataViewAtWritePosition(length: number): DataView {
    return new DataView(
      this.buffer.buffer,
      this.buffer.byteOffset + this.writePosition,
      length,
    );
  }
}

/**
 * A big-endian binary reader over a byte sequence.
 *
 * Reads advance `pos`. If there is not enough input, an `UnpackError` with
 * code `INCOMPLETE_DATA` is thrown and the position is left at the failed
 * read. `unpackCString` additionally uses `INVALID_FRAME` when no NUL byte is
 * found within the requested width.
 */
export class Unpacker {
  private readonly data: Uint8Array;
  private readonly view: DataView;

  /** Current read offset in bytes. */
  pos = 0;

  constructor(data: Bytes) {
    this.data = toUint8Array(data);
    this.view = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength);
  }

  /** Number of unread bytes. */
  get remaining(): number {
    return Math.max(0, this.data.length - this.pos);
  }

  /** Reads an unsigned 8-bit integer. */
  unpackU8(): number {
    this.ensureAvailable(1);
    const value = this.data[this.pos];
    this.pos += 1;
    return value;
  }

  /** Reads an unsigned 16-bit big-endian integer. */
  unpackU16(): number {
    this.ensureAvailable(2);
    const value = this.view.getUint16(this.pos, false);
    this.pos += 2;
    return value;
  }

  /** Reads a signed 16-bit big-endian integer. */
  unpackI16(): number {
    this.ensureAvailable(2);
    const value = this.view.getInt16(this.pos, false);
    this.pos += 2;
    return value;
  }

  /** Reads an unsigned 32-bit big-endian integer. */
  unpackU32(): number {
    this.ensureAvailable(4);
    const value = this.view.getUint32(this.pos, false);
    this.pos += 4;
    return value;
  }

  /** Reads a signed 32-bit big-endian integer. */
  unpackI32(): number {
    this.ensureAvailable(4);
    const value = this.view.getInt32(this.pos, false);
    this.pos += 4;
    return value;
  }

  /**
   * Reads a scaled signed 32-bit value as an IEEE-754 single-precision number,
   * mirroring `Unpacker::unpack_f32`.
   */
  unpackF32(scale: number): number {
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
  unpackF16(scale: number): number {
    if (typeof scale !== "number") {
      throw new TypeError("scale must be a number");
    }
    const integer = this.unpackI16();
    return Math.fround(Math.fround(integer) / Math.fround(scale));
  }

  /** Reads four bytes as an unscaled IEEE-754 single-precision float. */
  unpackF32Auto(): number {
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
  unpackCString(maxLength: number): Uint8Array {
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
      `NUL terminator not found within ${maxLength} bytes`,
    );
  }

  /** Reads a 12-byte UUID value. */
  unpackUuid(): Uint8Array {
    return this.unpackBytes(12);
  }

  /** Reads exactly `length` bytes and returns them as a copy. */
  unpackBytes(length: number): Uint8Array {
    assertIntegerInRange("length", length, 0, Number.MAX_SAFE_INTEGER);
    this.ensureAvailable(length);
    const value = this.data.slice(this.pos, this.pos + length);
    this.pos += length;
    return value;
  }

  private ensureAvailable(amount: number): void {
    if (this.pos + amount > this.data.length) {
      throw new UnpackError(
        "INCOMPLETE_DATA",
        `Not enough data at offset ${this.pos}: need ${amount} byte(s), ` +
          `${Math.max(0, this.data.length - this.pos)} remain`,
      );
    }
  }
}
