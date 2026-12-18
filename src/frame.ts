import { type Bytes, toUint8Array } from "./bytes";
import { cobsEncode } from "./cobs";
import { crc16Modbus } from "./crc16";

/** A decoded SFP frame must contain at least a command and two CRC bytes. */
export const MIN_FRAME_SIZE = 3;

/** Default limit for one decoded frame, including its two checksum bytes. */
export const DEFAULT_MAX_FRAME_SIZE = 512;

/** The byte that terminates every encoded frame on the wire. */
export const END_FRAME_MARKER = 0x00;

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
export function encode(body: Bytes): Uint8Array {
  const commandAndPayload = toUint8Array(body, "body");

  if (commandAndPayload.length < 1) {
    throw new RangeError("body must contain at least a command byte");
  }

  return encodeWithChecksum(commandAndPayload);
}

/**
 * Encodes one command and its optional payload as a complete SFP wire frame.
 *
 * @param command Command byte (0..255).
 * @param payload Payload bytes; may be empty.
 */
export function encodeCommand(command: number, payload: Bytes = []): Uint8Array {
  if (!Number.isInteger(command) || command < 0 || command > 0xff) {
    throw new RangeError("command must be an integer from 0 to 255");
  }

  const payloadBytes = toUint8Array(payload, "payload");
  const body = new Uint8Array(payloadBytes.length + 1);
  body[0] = command;
  body.set(payloadBytes, 1);
  return encodeWithChecksum(body);
}

/** A command and payload extracted from a validated decoded frame. */
export interface FrameParts {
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
export function parseFrame(frame: Bytes): FrameParts {
  const bytes = toUint8Array(frame, "frame");

  if (bytes.length < MIN_FRAME_SIZE) {
    throw new RangeError(`decoded frame must be at least ${MIN_FRAME_SIZE} bytes long`);
  }

  return {
    command: bytes[0],
    payload: bytes.slice(1, -2),
  };
}

function encodeWithChecksum(body: Uint8Array): Uint8Array {
  const checksum = crc16Modbus(body);
  const withChecksum = new Uint8Array(body.length + 2);
  withChecksum.set(body);
  withChecksum[body.length] = checksum >>> 8;
  withChecksum[body.length + 1] = checksum & 0xff;

  const encoded = cobsEncode(withChecksum);
  const wireFrame = new Uint8Array(encoded.length + 1);
  wireFrame.set(encoded);
  // The final byte stays zero (END_FRAME_MARKER).
  return wireFrame;
}
