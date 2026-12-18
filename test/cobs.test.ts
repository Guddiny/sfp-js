import { describe, expect, it } from "vitest";
import {
  CobsDecodeError,
  cobsDecode,
  cobsEncode,
  maxEncodedLength,
} from "../src/index";
import { fromHex, toHex } from "./helpers";

const GOLDEN_VECTORS: ReadonlyArray<readonly [string, string]> = [
  ["", "01"],
  ["31", "0231"],
  ["3132333435", "063132333435"],
  ["31323334350036373839", "0631323334350536373839"],
  ["0031323334350036373839", "010631323334350536373839"],
  ["3132333435003637383900", "063132333435053637383901"],
  ["00", "0101"],
  ["0000", "010101"],
  ["000000", "01010101"],
  ["01", "0201"],
  ["ff", "02ff"],
  ["feff", "03feff"],
  ["feff00", "03feff01"],
];

describe("COBS", () => {
  it.each(GOLDEN_VECTORS)("encodes and decodes the Rust codec vector %#", (inputHex, encodedHex) => {
    const input = fromHex(inputHex);
    const encoded = fromHex(encodedHex);

    expect(toHex(cobsEncode(input))).toBe(encodedHex);
    expect(toHex(cobsDecode(encoded))).toBe(inputHex);
  });

  it("handles the 254-byte block boundary without a spurious block", () => {
    const input = new Uint8Array(254).fill(0xab);
    const encoded = cobsEncode(input);

    expect(encoded).toHaveLength(255);
    expect(encoded[0]).toBe(0xff);
    expect(encoded.includes(0)).toBe(false);
    expect(cobsDecode(encoded)).toEqual(input);
  });

  it("starts a new block after 254 non-zero bytes when more data follows", () => {
    const input = new Uint8Array(255).fill(0xab);
    const encoded = cobsEncode(input);

    expect(encoded).toHaveLength(257);
    expect(Array.from(encoded.slice(0, 2))).toEqual([0xff, 0xab]);
    expect(Array.from(encoded.slice(254, 257))).toEqual([0xab, 0x02, 0xab]);
    expect(cobsDecode(encoded)).toEqual(input);
  });

  it("encodes empty input as one byte and decodes it back", () => {
    expect(Array.from(cobsEncode([]))).toEqual([0x01]);
    expect(Array.from(cobsDecode([0x01]))).toEqual([]);
    expect(Array.from(cobsDecode([]))).toEqual([]);
  });

  it("round-trips all-zero inputs of every length up to 520 bytes", () => {
    for (let length = 0; length <= 520; length += 1) {
      const input = new Uint8Array(length);
      const encoded = cobsEncode(input);
      expect(encoded).toEqual(new Uint8Array(length + 1).fill(0x01));
      expect(cobsDecode(encoded)).toEqual(input);
    }
  });

  it("round-trips non-zero runs around COBS block boundaries", () => {
    for (const length of [1, 2, 253, 254, 255, 256, 507, 508, 509, 510, 511, 512]) {
      const input = Uint8Array.from({ length }, (_, index) => (index % 255) + 1);
      const encoded = cobsEncode(input);
      expect(encoded.includes(0)).toBe(false);
      expect(encoded.length).toBeLessThanOrEqual(maxEncodedLength(length));
      expect(cobsDecode(encoded)).toEqual(input);
    }
  });

  it("round-trips deterministic pseudo-random data", () => {
    let state = 0x12345678;
    const nextByte = (): number => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return state & 0xff;
    };

    for (let length = 0; length < 800; length += 1) {
      const input = Uint8Array.from({ length }, nextByte);
      const encoded = cobsEncode(input);
      expect(encoded.includes(0)).toBe(false);
      expect(encoded.length).toBeLessThanOrEqual(maxEncodedLength(length));
      expect(cobsDecode(encoded)).toEqual(input);
    }
  });

  it("reports a zero byte inside a COBS segment", () => {
    let caught: unknown;
    try {
      cobsDecode([0x00]);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(CobsDecodeError);
    expect((caught as CobsDecodeError).code).toBe("COBS_ZERO_BYTE");
    expect((caught as CobsDecodeError).offset).toBe(0);

    expect(() => cobsDecode([0x05, 0x31, 0x32, 0x00, 0x34])).toThrowError(CobsDecodeError);
  });

  it("reports a truncated COBS block at its code-byte offset", () => {
    let caught: unknown;
    try {
      cobsDecode([0x05, 0x31, 0x32, 0x33]);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(CobsDecodeError);
    expect((caught as CobsDecodeError).code).toBe("COBS_TRUNCATED");
    expect((caught as CobsDecodeError).offset).toBe(0);
  });

  it("reports invalid byte-array values", () => {
    expect(() => cobsEncode([256])).toThrowError(RangeError);
    expect(() => cobsEncode([-1])).toThrowError(RangeError);
    expect(() => cobsEncode([1.5])).toThrowError(RangeError);
  });

  it("computes the maximum encoded length", () => {
    expect(maxEncodedLength(0)).toBe(1);
    expect(maxEncodedLength(1)).toBe(2);
    expect(maxEncodedLength(253)).toBe(254);
    expect(maxEncodedLength(254)).toBe(255);
    expect(maxEncodedLength(255)).toBe(257);
    expect(maxEncodedLength(512)).toBe(515);
  });
});
