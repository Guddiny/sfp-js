import { describe, expect, it } from "vitest";
import {
  ChecksumMismatchError,
  CobsDecodeError,
  Decoder,
  FrameTooLargeError,
  cobsEncode,
  decode,
  encodeCommand,
  type DecodeEvent,
} from "../src/index";
import { concatBytes, fromHex, toHex } from "./helpers";

function eventSummary(events: readonly DecodeEvent[]): string[] {
  return events.map((event) => {
    if (event.ok) {
      return `ok:${toHex(event.frame)}`;
    }
    return `error:${event.error.code}`;
  });
}

describe("Decoder streaming", () => {
  it("reassembles frames split at every possible byte boundary", () => {
    const stream = concatBytes(
      Uint8Array.of(0, 0),
      encodeCommand(0x01, [0x02, 0x00, 0xe1, 0x81]),
      Uint8Array.of(0, 0),
      encodeCommand(0x42, [0xaa, 0xbb, 0xcc, 0x00, 0xdd]),
      Uint8Array.of(0),
      encodeCommand(0x7f),
    );
    const expected = eventSummary(decode(stream));
    expect(expected).toHaveLength(3);

    for (let split = 0; split <= stream.length; split += 1) {
      const decoder = new Decoder();
      const events = [
        ...decoder.push(stream.slice(0, split)),
        ...decoder.push(stream.slice(split)),
      ];

      expect(eventSummary(events)).toEqual(expected);
      expect(decoder.pendingBytes).toBe(0);
    }
  });

  it("reassembles a frame fed one byte at a time", () => {
    const wire = encodeCommand(0x10, fromHex("001122003344"));
    const decoder = new Decoder();
    const events: DecodeEvent[] = [];

    for (const byte of wire) {
      events.push(...decoder.push(Uint8Array.of(byte)));
    }

    expect(events).toHaveLength(1);
    expect(events[0].ok).toBe(true);
    expect(events[0]).toEqual(decode(wire)[0]);
    expect(decoder.pendingBytes).toBe(0);
  });

  it("returns multiple frames from a single chunk", () => {
    const first = encodeCommand(1, [2]);
    const second = encodeCommand(3, [4, 5]);
    const events = decode(concatBytes(first, second));

    expect(eventSummary(events)).toEqual([
      ...eventSummary(decode(first)),
      ...eventSummary(decode(second)),
    ]);
  });

  it("does not return an unfinished frame", () => {
    const wire = encodeCommand(0x22, [1, 2, 3]);
    const decoder = new Decoder();

    expect(decoder.push(wire.slice(0, -1))).toEqual([]);
    expect(decoder.pendingBytes).toBe(wire.length - 1);

    const events = decoder.push(wire.slice(-1));
    expect(events).toHaveLength(1);
    expect(events[0].ok).toBe(true);
    expect(decoder.pendingBytes).toBe(0);
  });

  it("reset clears a partial frame", () => {
    const wire = encodeCommand(0x22, [1, 2, 3]);
    const decoder = new Decoder();

    decoder.push(wire.slice(0, 3));
    expect(decoder.pendingBytes).toBe(3);
    decoder.reset();
    expect(decoder.pendingBytes).toBe(0);
    expect(decoder.push(wire)).toHaveLength(1);
  });

  it("reports malformed COBS and then decodes the following frame", () => {
    const malformed = fromHex("05010200");
    const good = encodeCommand(1, [2, 3]);
    const events = decode(concatBytes(malformed, good));

    expect(events).toHaveLength(2);
    expect(events[0].ok).toBe(false);
    if (!events[0].ok) {
      expect(events[0].error).toBeInstanceOf(CobsDecodeError);
      expect(events[0].error.code).toBe("COBS_TRUNCATED");
    }
    expect(events[1].ok).toBe(true);
  });

  it("reports a checksum mismatch without throwing or losing sync", () => {
    const invalid = fromHex("051122ddff00");
    const good = encodeCommand(0x33, [0x44]);
    const events = decode(concatBytes(invalid, good));

    expect(events).toHaveLength(2);
    expect(events[0].ok).toBe(false);
    if (!events[0].ok) {
      expect(events[0].error).toBeInstanceOf(ChecksumMismatchError);
    }
    expect(events[1].ok).toBe(true);
  });

  it("accepts a frame exactly at maxFrameSize and rejects the next size", () => {
    const atLimit = encodeCommand(0x10, [1, 2, 3, 4, 5]);
    const overLimit = encodeCommand(0x10, [1, 2, 3, 4, 5, 6]);
    const options = { maxFrameSize: 8 };

    const accepted = decode(atLimit, options);
    expect(accepted).toHaveLength(1);
    expect(accepted[0].ok).toBe(true);
    expect(accepted[0].ok && accepted[0].frame).toHaveLength(8);

    const rejected = decode(overLimit, options);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].ok).toBe(false);
    if (!rejected[0].ok) {
      expect(rejected[0].error).toBeInstanceOf(FrameTooLargeError);
      expect((rejected[0].error as FrameTooLargeError).limit).toBe(8);
    }
  });

  it("discards an oversized frame once and resumes at its delimiter", () => {
    const decoder = new Decoder({ maxFrameSize: 8 });
    const huge = new Uint8Array(100).fill(0x55);
    const good = encodeCommand(1, [2]);

    const first = decoder.push(huge);
    expect(first).toHaveLength(1);
    expect(first[0].ok).toBe(false);
    expect(first[0].ok === false && first[0].error).toBeInstanceOf(FrameTooLargeError);
    expect(decoder.pendingBytes).toBe(0);
    expect(decoder.isDiscardingFrame).toBe(true);

    // Extra non-zero bytes before the delimiter must not generate more errors.
    expect(decoder.push(new Uint8Array(20).fill(0x66))).toEqual([]);
    const second = decoder.push(concatBytes(Uint8Array.of(0), good));
    expect(second).toEqual(decode(good));
    expect(decoder.isDiscardingFrame).toBe(false);
  });

  it("checks decoded size when COBS overhead keeps the wire segment under the limit", () => {
    const encodedOversized = cobsEncode(new Uint8Array(513));
    const wire = concatBytes(encodedOversized, Uint8Array.of(0));
    const events = decode(wire);

    expect(events).toHaveLength(1);
    expect(events[0].ok).toBe(false);
    if (!events[0].ok) {
      expect(events[0].error).toBeInstanceOf(FrameTooLargeError);
      expect((events[0].error as FrameTooLargeError).limit).toBe(512);
      expect((events[0].error as FrameTooLargeError).length).toBe(513);
    }
  });

  it("accepts the default 512-byte limit and rejects 513 bytes", () => {
    const atLimit = encodeCommand(0x10, new Uint8Array(509));
    const first = decode(atLimit);
    expect(first).toHaveLength(1);
    expect(first[0].ok).toBe(true);
    expect(first[0].ok && first[0].frame).toHaveLength(512);

    const overLimit = encodeCommand(0x10, new Uint8Array(510));
    const second = decode(overLimit);
    expect(second).toHaveLength(1);
    expect(second[0].ok).toBe(false);
    expect(second[0].ok === false && second[0].error.code).toBe("FRAME_TOO_LARGE");
  });

  it("reset also cancels discarding an oversized frame", () => {
    const decoder = new Decoder({ maxFrameSize: 8 });
    decoder.push(new Uint8Array(100).fill(0x55));
    expect(decoder.isDiscardingFrame).toBe(true);
    decoder.reset();
    expect(decoder.isDiscardingFrame).toBe(false);

    const events = decoder.push(encodeCommand(1));
    expect(events).toEqual(decode(encodeCommand(1)));
  });

  it("validates options", () => {
    expect(() => new Decoder({ maxFrameSize: 2 })).toThrowError(RangeError);
    expect(() => new Decoder({ maxFrameSize: 3.5 })).toThrowError(RangeError);
  });

  it("decodes frames with CRC validation disabled", () => {
    const invalid = fromHex("051122ddff00");
    const decoder = new Decoder({ validateCrc: false });
    const events = decoder.push(invalid);

    expect(events).toHaveLength(1);
    expect(events[0].ok).toBe(true);
    expect(events[0].ok && toHex(events[0].frame)).toBe("1122ddff");
  });
});
