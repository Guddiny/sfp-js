import { describe, expect, it } from "vitest";
import { Packer, UnpackError, Unpacker } from "../src/index";
import { fromHex, toHex } from "./helpers";

describe("Packer", () => {
  it("writes big-endian integers in chainable calls", () => {
    const bytes = new Packer()
      .packU8(0xab)
      .packU16(0x1234)
      .packI16(-2)
      .packU32(0xdeadbeef)
      .packI32(-123456789)
      .finish();

    expect(toHex(bytes)).toBe("ab1234fffedeadbeeff8a432eb");
  });

  it("supports boundary integer values", () => {
    expect(toHex(new Packer().packU8(0).packU8(255).finish())).toBe("00ff");
    expect(toHex(new Packer().packU16(0).packU16(0xffff).finish())).toBe("0000ffff");
    expect(toHex(new Packer().packI16(-0x8000).packI16(0x7fff).finish())).toBe("80007fff");
    expect(toHex(new Packer().packU32(0xffffffff).finish())).toBe("ffffffff");
    expect(toHex(new Packer().packI32(0x7fffffff).packI32(-0x80000000).finish())).toBe(
      "7fffffff80000000",
    );
  });

  it("rejects values outside the integer ranges", () => {
    expect(() => new Packer().packU8(-1)).toThrowError(RangeError);
    expect(() => new Packer().packU8(256)).toThrowError(RangeError);
    expect(() => new Packer().packU16(0x10000)).toThrowError(RangeError);
    expect(() => new Packer().packI16(0x8000)).toThrowError(RangeError);
    expect(() => new Packer().packU32(0x1_0000_0000)).toThrowError(RangeError);
    expect(() => new Packer().packI32(-0x80000001)).toThrowError(RangeError);
    expect(() => new Packer().packU8(1.5)).toThrowError(RangeError);
  });

  it("scales single-precision floats and truncates toward zero", () => {
    expect(toHex(new Packer().packF32(1.5, 100).finish())).toBe("00000096");
    expect(toHex(new Packer().packF32(-1.5, 100).finish())).toBe("ffffff6a");
    expect(toHex(new Packer().packF32(0, 100).finish())).toBe("00000000");
    expect(toHex(new Packer().packF32(1.239, 100).finish())).toBe("0000007b");
  });

  it("uses Rust-style saturating and NaN float-to-int conversion", () => {
    expect(toHex(new Packer().packF32(Number.NaN, 1).finish())).toBe("00000000");
    expect(toHex(new Packer().packF32(Number.POSITIVE_INFINITY, 1).finish())).toBe("7fffffff");
    expect(toHex(new Packer().packF32(Number.NEGATIVE_INFINITY, 1).finish())).toBe("80000000");
    expect(toHex(new Packer().packF32(1e30, 1).finish())).toBe("7fffffff");
    expect(toHex(new Packer().packF32(-1e30, 1).finish())).toBe("80000000");
  });

  it("appends raw bytes and grows beyond its initial capacity", () => {
    const payload = Uint8Array.from({ length: 100 }, (_, index) => index);
    const packer = new Packer().packBytes(payload);

    expect(packer.length).toBe(100);
    expect(packer.finish()).toEqual(payload);
    expect(packer.finish()).toHaveLength(100);
    expect(() => packer.packBytes([1, 2, 256])).toThrowError(RangeError);
  });

  it("returns snapshots from finish", () => {
    const packer = new Packer().packU8(1);
    const first = packer.finish();
    packer.packU8(2);

    expect(Array.from(first)).toEqual([1]);
    expect(Array.from(packer.finish())).toEqual([1, 2]);
  });
});

describe("Unpacker", () => {
  it("reads the big-endian integers written by Packer", () => {
    const unpacker = new Unpacker(
      fromHex("ab1234fffedeadbeeff8a432eb00000096"),
    );

    expect(unpacker.unpackU8()).toBe(0xab);
    expect(unpacker.unpackU16()).toBe(0x1234);
    expect(unpacker.unpackI16()).toBe(-2);
    expect(unpacker.unpackU32()).toBe(0xdeadbeef);
    expect(unpacker.unpackI32()).toBe(-123456789);
    expect(unpacker.unpackF32(100)).toBe(1.5);
    expect(unpacker.pos).toBe(17);
    expect(unpacker.remaining).toBe(0);
  });

  it("returns unsigned 32-bit values without a sign flip", () => {
    expect(new Unpacker([0xff, 0xff, 0xff, 0xff]).unpackU32()).toBe(0xffffffff);
    expect(new Unpacker([0x80, 0x00, 0x00, 0x00]).unpackU32()).toBe(0x80000000);
    expect(new Unpacker([0x80, 0x00, 0x00, 0x00]).unpackI32()).toBe(-0x80000000);
  });

  it("reads scaled f32/f16 values with single-precision rounding", () => {
    expect(new Unpacker(fromHex("0000007b")).unpackF32(100)).toBe(Math.fround(1.23));
    expect(new Unpacker(fromHex("ff9c")).unpackF16(100)).toBe(-1);
    expect(new Unpacker(fromHex("3fc00000")).unpackF32Auto()).toBe(1.5);
    expect(new Unpacker(fromHex("c0200000")).unpackF32Auto()).toBe(-2.5);
  });

  it("reads a NUL-terminated fixed-width C string and stops at the terminator", () => {
    const unpacker = new Unpacker([0x41, 0x42, 0x00, 0x43, 0x44]);

    expect(toHex(unpacker.unpackCString(5))).toBe("4142000000");
    expect(unpacker.pos).toBe(3);
    expect(unpacker.unpackU8()).toBe(0x43);
  });

  it("throws INVALID_FRAME when a C string has no terminator in its width", () => {
    const unpacker = new Unpacker([0x41, 0x42]);
    let caught: unknown;

    try {
      unpacker.unpackCString(2);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(UnpackError);
    expect((caught as UnpackError).code).toBe("INVALID_FRAME");
    expect(unpacker.pos).toBe(2);
  });

  it("throws INCOMPLETE_DATA without consuming a partial value", () => {
    const unpacker = new Unpacker([0x01]);

    expect(() => unpacker.unpackU16()).toThrowError(UnpackError);
    expect(unpacker.pos).toBe(0);
    expect(unpacker.remaining).toBe(1);

    try {
      unpacker.unpackU16();
    } catch (error) {
      expect(error).toBeInstanceOf(UnpackError);
      expect((error as UnpackError).code).toBe("INCOMPLETE_DATA");
    }
  });

  it("reads 12-byte UUIDs and arbitrary byte slices", () => {
    const uuid = fromHex("00112233445566778899aabb");
    const unpacker = new Unpacker([0xff, ...uuid, 0x11, 0x22]);

    expect(unpacker.unpackU8()).toBe(0xff);
    expect(unpacker.unpackUuid()).toEqual(uuid);
    expect(unpacker.unpackBytes(2)).toEqual(Uint8Array.of(0x11, 0x22));
    expect(unpacker.remaining).toBe(0);
    expect(() => unpacker.unpackBytes(1)).toThrowError(UnpackError);
  });

  it("supports reading an empty byte slice without moving", () => {
    const unpacker = new Unpacker([1, 2]);
    expect(unpacker.unpackBytes(0)).toHaveLength(0);
    expect(unpacker.pos).toBe(0);
    expect(unpacker.remaining).toBe(2);
  });
});
