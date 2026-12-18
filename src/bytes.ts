/** Bytes accepted by the public API: a `Uint8Array` (including Node's `Buffer`) or a byte array. */
export type Bytes = Uint8Array | readonly number[];

/**
 * Returns a `Uint8Array` view of the input.
 *
 * Plain arrays are validated and copied; `Uint8Array` inputs are returned as-is.
 */
export function toUint8Array(bytes: Bytes, name = "bytes"): Uint8Array {
  if (bytes instanceof Uint8Array) {
    return bytes;
  }

  if (!Array.isArray(bytes)) {
    throw new TypeError(`${name} must be a Uint8Array or an array of bytes`);
  }

  const result = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    const value: unknown = bytes[i];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 0xff) {
      throw new RangeError(`${name}[${i}] must be an integer from 0 to 255`);
    }
    result[i] = value;
  }
  return result;
}
