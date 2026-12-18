/** Stable error codes exposed by the library. */
export type SfpErrorCode =
  | "COBS_ZERO_BYTE"
  | "COBS_TRUNCATED"
  | "CHECKSUM_MISMATCH"
  | "FRAME_TOO_LARGE"
  | "INCOMPLETE_DATA"
  | "INVALID_FRAME";

/** Base class for errors caused by malformed or incomplete protocol data. */
export class SfpError<Code extends SfpErrorCode = SfpErrorCode> extends Error {
  readonly code: Code;

  constructor(code: Code, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export type CobsDecodeErrorCode = "COBS_ZERO_BYTE" | "COBS_TRUNCATED";

/** Raised when a COBS segment is not a valid encoding of a byte sequence. */
export class CobsDecodeError extends SfpError<CobsDecodeErrorCode> {
  /** Byte offset in the encoded COBS segment where decoding failed. */
  readonly offset: number;

  constructor(code: CobsDecodeErrorCode, offset: number) {
    super(
      code,
      code === "COBS_ZERO_BYTE"
        ? `Unexpected zero byte in COBS segment at offset ${offset}`
        : `Truncated COBS block starting at offset ${offset}`,
    );
    this.offset = offset;
  }
}

/**
 * Raised when a decoded frame's checksum does not match its contents.
 *
 * `expected` is the checksum calculated from the frame; `actual` is the value
 * read from the two trailing bytes of the frame.
 */
export class ChecksumMismatchError extends SfpError<"CHECKSUM_MISMATCH"> {
  readonly expected: number;
  readonly actual: number;

  constructor(expected: number, actual: number) {
    super(
      "CHECKSUM_MISMATCH",
      `Checksum mismatch: expected 0x${hex16(expected)}, got 0x${hex16(actual)}`,
    );
    this.expected = expected;
    this.actual = actual;
  }
}

/**
 * Raised when a frame exceeds the decoder's configured `maxFrameSize`.
 *
 * For a frame that reaches the wire-size limit, only the decoded-size limit
 * is known, so `length` is omitted. If the frame was decoded first, `length`
 * is its decoded size.
 */
export class FrameTooLargeError extends SfpError<"FRAME_TOO_LARGE"> {
  readonly limit: number;
  readonly length: number | undefined;

  constructor(limit: number, length?: number) {
    super(
      "FRAME_TOO_LARGE",
      length === undefined
        ? `Frame exceeds the maximum decoded size of ${limit} bytes`
        : `Frame of ${length} bytes exceeds the maximum decoded size of ${limit} bytes`,
    );
    this.limit = limit;
    this.length = length;
  }
}

export type UnpackErrorCode = "INCOMPLETE_DATA" | "INVALID_FRAME";

/** Raised by `Unpacker` when its input is too short or malformed. */
export class UnpackError extends SfpError<UnpackErrorCode> {
  constructor(code: UnpackErrorCode, message: string) {
    super(code, message);
  }
}

/** Errors that the streaming `Decoder` reports without throwing. */
export type WireDecodeError = CobsDecodeError | ChecksumMismatchError | FrameTooLargeError;

function hex16(value: number): string {
  return value.toString(16).toUpperCase().padStart(4, "0");
}
