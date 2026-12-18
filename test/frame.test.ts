import { describe, expect, it } from "vitest";
import {
  ChecksumMismatchError,
  crc16Modbus,
  decode,
  encode,
  encodeCommand,
  parseFrame,
} from "../src/index";
import { concatBytes, fromHex, toHex } from "./helpers";

describe("SFP frame encoding", () => {
  it("matches the sfp-rs encode vector", () => {
    expect(toHex(encode([0x01, 0x02, 0x03]))).toBe("06010203616100");
  });

  it("encodes the command and payload as one body", () => {
    const payload = fromHex("00aaff");
    const wire = encodeCommand(0x10, payload);

    expect(wire).toEqual(encode(concatBytes(Uint8Array.of(0x10), payload)));
    expect(toHex(wire)).toBe("021005aaff043a00");
  });

  it("encodes a command without a payload", () => {
    const wire = encodeCommand(0x7f);
    const events = decode(wire);

    expect(wire).toHaveLength(5);
    expect(events).toHaveLength(1);
    expect(events[0].ok).toBe(true);
    if (events[0].ok) {
      expect(Array.from(events[0].frame)).toEqual([0x7f, 0xa0, 0xfe]);
    }
  });

  it("returns a frame with a trailing zero delimiter", () => {
    const wire = encodeCommand(0x42, [1, 2, 3]);
    expect(wire[wire.length - 1]).toBe(0);
    expect(wire.subarray(0, -1).includes(0)).toBe(false);
  });

  it("rejects an empty body and invalid commands", () => {
    expect(() => encode([])).toThrowError(RangeError);
    expect(() => encodeCommand(-1)).toThrowError(RangeError);
    expect(() => encodeCommand(256)).toThrowError(RangeError);
    expect(() => encodeCommand(1.5)).toThrowError(RangeError);
    expect(() => encodeCommand(1, [256])).toThrowError(RangeError);
  });
});

describe("parseFrame", () => {
  it("extracts command and payload and excludes the checksum", () => {
    const payload = fromHex("010a00ff");
    const events = decode(encodeCommand(0x2a, payload));
    const event = events[0];

    expect(event.ok).toBe(true);
    if (event.ok) {
      const parsed = parseFrame(event.frame);
      expect(parsed.command).toBe(0x2a);
      expect(parsed.payload).toEqual(payload);
    }
  });

  it("returns an empty payload for a command-only frame", () => {
    const event = decode(encodeCommand(0x01))[0];
    expect(event.ok).toBe(true);
    if (event.ok) {
      expect(parseFrame(event.frame).payload).toHaveLength(0);
    }
  });

  it("rejects a frame shorter than the minimum", () => {
    expect(() => parseFrame([0x01, 0x02])).toThrowError(RangeError);
  });
});

describe("decode", () => {
  it("decodes the reference frames, including ones with zero bytes in them", () => {
    const frames = decode(
      fromHex("050102e1810008b1b2b3b4b5323800"),
    );

    expect(frames.map((event) => event.ok)).toEqual([true, true]);
    expect(frames[0].ok && toHex(frames[0].frame)).toBe("0102e181");
    expect(frames[1].ok && toHex(frames[1].frame)).toBe("b1b2b3b4b53238");
  });

  it("ignores noise delimiters and too-short decoded frames", () => {
    const data = fromHex(
      "000000" +
        "050102e18100" +
        "0000000000000000" +
        "0100" +
        "08b1b2b3b4b5323800",
    );

    const frames = decode(data);
    expect(frames).toHaveLength(2);
    expect(frames[0].ok && toHex(frames[0].frame)).toBe("0102e181");
    expect(frames[1].ok && toHex(frames[1].frame)).toBe("b1b2b3b4b53238");
  });

  it("emits a ChecksumMismatchError and continues with the next frame", () => {
    const events = decode(fromHex("051122ddff00"));
    expect(events).toHaveLength(1);

    const event = events[0];
    expect(event.ok).toBe(false);
    if (!event.ok) {
      expect(event.error).toBeInstanceOf(ChecksumMismatchError);
      const error = event.error as ChecksumMismatchError;
      expect(error.code).toBe("CHECKSUM_MISMATCH");
      expect(error.expected).toBe(crc16Modbus([0x11, 0x22]));
      expect(error.actual).toBe(0xddff);
    }
  });

  it("continues after a bad-checksum frame", () => {
    const bad = fromHex("051122ddff00");
    const good = encodeCommand(0x42, [0x01, 0x02]);
    const events = decode(concatBytes(bad, good));

    expect(events).toHaveLength(2);
    expect(events[0].ok).toBe(false);
    expect(events[1].ok).toBe(true);
  });

  it("can return frames without CRC validation when explicitly requested", () => {
    const events = decode(fromHex("051122ddff00"), { validateCrc: false });

    expect(events).toHaveLength(1);
    expect(events[0].ok).toBe(true);
    expect(events[0].ok && toHex(events[0].frame)).toBe("1122ddff");
  });
});
