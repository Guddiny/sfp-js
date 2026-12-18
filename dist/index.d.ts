/** Bytes accepted by the public API: a `Uint8Array` (including Node's `Buffer`) or a byte array. */
type Bytes = Uint8Array | readonly number[];

/**
 * Returns the largest COBS representation of a `sourceLength`-byte sequence,
 * excluding the trailing `0x00` frame delimiter.
 */
declare function maxEncodedLength(sourceLength: number): number;
/**
 * Encodes bytes with standard COBS (Consistent Overhead Byte Stuffing).
 *
 * The result never contains a zero byte. An empty input encodes to
 * `Uint8Array([0x01])`. The frame delimiter is not added by this function.
 */
declare function cobsEncode(data: Bytes): Uint8Array;
/**
 * Decodes one standard COBS segment (without surrounding zero delimiters).
 *
 * An empty segment decodes to an empty array. Invalid input throws
 * `CobsDecodeError` with either `COBS_ZERO_BYTE` or `COBS_TRUNCATED`.
 */
declare function cobsDecode(encodedData: Bytes): Uint8Array;

/**
 * Calculates CRC-16/MODBUS over `data`.
 *
 * This is the checksum used by SFP frames. The returned 16-bit value is
 * written to the wire most-significant byte first.
 */
declare function crc16Modbus(data: Bytes): number;

/** A decoded SFP frame must contain at least a command and two CRC bytes. */
declare const MIN_FRAME_SIZE = 3;
/** Default limit for one decoded frame, including its two checksum bytes. */
declare const DEFAULT_MAX_FRAME_SIZE = 512;
/** The byte that terminates every encoded frame on the wire. */
declare const END_FRAME_MARKER = 0;
/**
 * Encodes a frame body as a complete SFP wire frame.
 *
 * `body` must begin with the command byte and may be followed by any payload.
 * A big-endian CRC-16/MODBUS is appended, the result is COBS-encoded and a
 * trailing zero byte is added. The returned bytes are ready to write to a USB
 * CDC or serial port.
 *
 * @example
 * encode([0x01, 0x02, 0x03]) // Uint8Array [0x06, 0x01, 0x02, 0x03, 0x61, 0x61, 0x00]
 */
declare function encode(body: Bytes): Uint8Array;
/**
 * Encodes one command and its optional payload as a complete SFP wire frame.
 *
 * @param command Command byte (0..255).
 * @param payload Payload bytes; may be empty.
 */
declare function encodeCommand(command: number, payload?: Bytes): Uint8Array;
/** A command and payload extracted from a validated decoded frame. */
interface FrameParts {
    /** First byte of the decoded frame. */
    readonly command: number;
    /** Payload bytes between the command and the checksum. */
    readonly payload: Uint8Array;
}
/**
 * Splits a decoded frame into its command and payload.
 *
 * Pass the `frame` from a successful `Decoder` event (or from `decode`). That
 * frame is the CRC-checked, COBS-decoded body and still includes its two
 * trailing checksum bytes; this function excludes them from `payload`.
 */
declare function parseFrame(frame: Bytes): FrameParts;

/** Stable error codes exposed by the library. */
type SfpErrorCode = "COBS_ZERO_BYTE" | "COBS_TRUNCATED" | "CHECKSUM_MISMATCH" | "FRAME_TOO_LARGE" | "INCOMPLETE_DATA" | "INVALID_FRAME";
/** Base class for errors caused by malformed or incomplete protocol data. */
declare class SfpError<Code extends SfpErrorCode = SfpErrorCode> extends Error {
    readonly code: Code;
    constructor(code: Code, message: string);
}
type CobsDecodeErrorCode = "COBS_ZERO_BYTE" | "COBS_TRUNCATED";
/** Raised when a COBS segment is not a valid encoding of a byte sequence. */
declare class CobsDecodeError extends SfpError<CobsDecodeErrorCode> {
    /** Byte offset in the encoded COBS segment where decoding failed. */
    readonly offset: number;
    constructor(code: CobsDecodeErrorCode, offset: number);
}
/**
 * Raised when a decoded frame's checksum does not match its contents.
 *
 * `expected` is the checksum calculated from the frame; `actual` is the value
 * read from the two trailing bytes of the frame.
 */
declare class ChecksumMismatchError extends SfpError<"CHECKSUM_MISMATCH"> {
    readonly expected: number;
    readonly actual: number;
    constructor(expected: number, actual: number);
}
/**
 * Raised when a frame exceeds the decoder's configured `maxFrameSize`.
 *
 * For a frame that reaches the wire-size limit, only the decoded-size limit
 * is known, so `length` is omitted. If the frame was decoded first, `length`
 * is its decoded size.
 */
declare class FrameTooLargeError extends SfpError<"FRAME_TOO_LARGE"> {
    readonly limit: number;
    readonly length: number | undefined;
    constructor(limit: number, length?: number);
}
type UnpackErrorCode = "INCOMPLETE_DATA" | "INVALID_FRAME";
/** Raised by `Unpacker` when its input is too short or malformed. */
declare class UnpackError extends SfpError<UnpackErrorCode> {
    constructor(code: UnpackErrorCode, message: string);
}
/** Errors that the streaming `Decoder` reports without throwing. */
type WireDecodeError = CobsDecodeError | ChecksumMismatchError | FrameTooLargeError;

/** A successful or failed frame produced by the streaming decoder. */
type DecodeEvent = {
    readonly ok: true;
    readonly frame: Uint8Array;
} | {
    readonly ok: false;
    readonly error: WireDecodeError;
};
interface DecoderOptions {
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
declare class Decoder {
    readonly maxFrameSize: number;
    readonly validateCrc: boolean;
    private readonly maxEncodedFrameSize;
    private readonly buffer;
    private discardingFrame;
    constructor(options?: DecoderOptions);
    /**
     * Number of bytes currently buffered for an unfinished frame. Zero while
     * discarding an oversized frame or when no partial frame is pending.
     */
    get pendingBytes(): number;
    /** True after an oversized frame was rejected and before its delimiter. */
    get isDiscardingFrame(): boolean;
    /**
     * Adds a chunk of bytes and returns all frames and errors completed by it.
     *
     * Frames shorter than three decoded bytes are ignored without an event.
     */
    push(chunk: Bytes): DecodeEvent[];
    /** Discards all buffered bytes and partial-frame state. */
    reset(): void;
    private decodeSegment;
}
/**
 * Decodes a complete byte buffer with a fresh streaming decoder.
 *
 * Useful for tests and already-buffered data. A partial frame at the end of
 * the buffer is not returned; use `Decoder` when data arrives in chunks.
 */
declare function decode(data: Bytes, options?: DecoderOptions): DecodeEvent[];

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
declare class Packer {
    private buffer;
    private writePosition;
    /** Number of bytes written so far. */
    get length(): number;
    /** Appends an unsigned 8-bit integer. */
    packU8(value: number): this;
    /** Appends an unsigned 16-bit integer in big-endian order. */
    packU16(value: number): this;
    /** Appends a signed 16-bit integer in big-endian order. */
    packI16(value: number): this;
    /** Appends an unsigned 32-bit integer in big-endian order. */
    packU32(value: number): this;
    /** Appends a signed 32-bit integer in big-endian order. */
    packI32(value: number): this;
    /**
     * Scales `value` by `scale` and appends the result as a signed 32-bit
     * big-endian integer.
     *
     * Both operands and their product use IEEE-754 single precision, matching
     * `Packer::pack_f32` in the Rust crate. Fractional parts are truncated
     * toward zero; out-of-range results saturate and NaN becomes zero.
     */
    packF32(value: number, scale: number): this;
    /** Appends arbitrary bytes without transformation. */
    packBytes(data: Bytes): this;
    /** Returns a copy of all bytes written so far. */
    finish(): Uint8Array;
    private ensureCapacity;
    private dataViewAtWritePosition;
}
/**
 * A big-endian binary reader over a byte sequence.
 *
 * Reads advance `pos`. If there is not enough input, an `UnpackError` with
 * code `INCOMPLETE_DATA` is thrown and the position is left at the failed
 * read. `unpackCString` additionally uses `INVALID_FRAME` when no NUL byte is
 * found within the requested width.
 */
declare class Unpacker {
    private readonly data;
    private readonly view;
    /** Current read offset in bytes. */
    pos: number;
    constructor(data: Bytes);
    /** Number of unread bytes. */
    get remaining(): number;
    /** Reads an unsigned 8-bit integer. */
    unpackU8(): number;
    /** Reads an unsigned 16-bit big-endian integer. */
    unpackU16(): number;
    /** Reads a signed 16-bit big-endian integer. */
    unpackI16(): number;
    /** Reads an unsigned 32-bit big-endian integer. */
    unpackU32(): number;
    /** Reads a signed 32-bit big-endian integer. */
    unpackI32(): number;
    /**
     * Reads a scaled signed 32-bit value as an IEEE-754 single-precision number,
     * mirroring `Unpacker::unpack_f32`.
     */
    unpackF32(scale: number): number;
    /**
     * Reads a scaled signed 16-bit value as an IEEE-754 single-precision number,
     * mirroring `Unpacker::unpack_f16`.
     */
    unpackF16(scale: number): number;
    /** Reads four bytes as an unscaled IEEE-754 single-precision float. */
    unpackF32Auto(): number;
    /**
     * Reads a NUL-terminated byte string into a zero-padded array of exactly
     * `maxLength` bytes.
     *
     * The cursor advances only through the terminator. If no terminator appears
     * within `maxLength` bytes, `INVALID_FRAME` is thrown after those bytes were
     * consumed, matching the Rust `Unpacker::unpack_c_string`.
     */
    unpackCString(maxLength: number): Uint8Array;
    /** Reads a 12-byte UUID value. */
    unpackUuid(): Uint8Array;
    /** Reads exactly `length` bytes and returns them as a copy. */
    unpackBytes(length: number): Uint8Array;
    private ensureAvailable;
}

export { type Bytes, ChecksumMismatchError, CobsDecodeError, type CobsDecodeErrorCode, DEFAULT_MAX_FRAME_SIZE, type DecodeEvent, Decoder, type DecoderOptions, END_FRAME_MARKER, type FrameParts, FrameTooLargeError, MIN_FRAME_SIZE, Packer, SfpError, type SfpErrorCode, UnpackError, type UnpackErrorCode, Unpacker, type WireDecodeError, cobsDecode, cobsEncode, crc16Modbus, decode, encode, encodeCommand, maxEncodedLength, parseFrame };
