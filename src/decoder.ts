import { type Bytes, toUint8Array } from "./bytes";
import { cobsDecode, maxEncodedLength } from "./cobs";
import { crc16Modbus } from "./crc16";
import {
  ChecksumMismatchError,
  CobsDecodeError,
  FrameTooLargeError,
  type WireDecodeError,
} from "./errors";
import {
  DEFAULT_MAX_FRAME_SIZE,
  END_FRAME_MARKER,
  MIN_FRAME_SIZE,
} from "./frame";

/** A successful or failed frame produced by the streaming decoder. */
export type DecodeEvent =
  | { readonly ok: true; readonly frame: Uint8Array }
  | { readonly ok: false; readonly error: WireDecodeError };

export interface DecoderOptions {
  /**
   * Maximum accepted size of one decoded frame in bytes, including its two
   * checksum bytes. Defaults to 512.
   */
  readonly maxFrameSize?: number;
  /**
   * Whether decoded frames must have a valid CRC-16/MODBUS. Defaults to true.
   * Disabling this is rarely useful; it exists for compatibility with builds
   * of the Rust crate made without its `validate_crc` feature.
   */
  readonly validateCrc?: boolean;
}

/**
 * Streaming decoder for SFP frames.
 *
 * Feed raw bytes from serial reads with `push`. Chunks may split commands,
 * payloads, checksums or delimiters at any position; every complete frame is
 * returned by the `push` call that consumed its final `0x00` delimiter.
 * Malformed frames are reported as events and do not throw.
 *
 * The decoder accepts decoded frame size up to `maxFrameSize` (default 512),
 * matching `Decoder::<512>` from `sfp-rs`. A frame that grows too large is
 * discarded until the next zero delimiter, after which decoding continues.
 */
export class Decoder {
  readonly maxFrameSize: number;
  readonly validateCrc: boolean;

  private readonly maxEncodedFrameSize: number;
  private readonly buffer: number[] = [];
  private discardingFrame = false;

  constructor(options: DecoderOptions = {}) {
    const maxFrameSize = options.maxFrameSize ?? DEFAULT_MAX_FRAME_SIZE;

    if (!Number.isInteger(maxFrameSize) || maxFrameSize < MIN_FRAME_SIZE) {
      throw new RangeError(
        `maxFrameSize must be an integer greater than or equal to ${MIN_FRAME_SIZE}`,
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
  get pendingBytes(): number {
    return this.buffer.length;
  }

  /** True after an oversized frame was rejected and before its delimiter. */
  get isDiscardingFrame(): boolean {
    return this.discardingFrame;
  }

  /**
   * Adds a chunk of bytes and returns all frames and errors completed by it.
   *
   * Frames shorter than three decoded bytes are ignored without an event.
   */
  feed(chunk: Bytes): DecodeEvent[] {
    const bytes = toUint8Array(chunk, "chunk");
    const events: DecodeEvent[] = [];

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
          error: new FrameTooLargeError(this.maxFrameSize),
        });
      }
    }

    return events;
  }

  /** Discards all buffered bytes and partial-frame state. */
  reset(): void {
    this.buffer.length = 0;
    this.discardingFrame = false;
  }

  private decodeSegment(segment: Uint8Array): DecodeEvent | null {
    let frame: Uint8Array;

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
        error: new FrameTooLargeError(this.maxFrameSize, frame.length),
      };
    }

    if (this.validateCrc) {
      const checksumOffset = frame.length - 2;
      const expected = crc16Modbus(frame.subarray(0, checksumOffset));
      const actual = (frame[checksumOffset] << 8) | frame[checksumOffset + 1];

      if (expected !== actual) {
        return { ok: false, error: new ChecksumMismatchError(expected, actual) };
      }
    }

    return { ok: true, frame };
  }
}

/**
 * Decodes a complete byte buffer with a fresh streaming decoder.
 *
 * Useful for tests and already-buffered data. A partial frame at the end of
 * the buffer is not returned; use `Decoder` when data arrives in chunks.
 */
export function decode(data: Bytes, options?: DecoderOptions): DecodeEvent[] {
  return new Decoder(options).feed(data);
}
