export type { Bytes } from "./bytes";

export { cobsDecode, cobsEncode, maxEncodedLength } from "./cobs";
export { crc16Modbus } from "./crc16";

export {
  DEFAULT_MAX_FRAME_SIZE,
  END_FRAME_MARKER,
  MIN_FRAME_SIZE,
  encode,
  encodeCommand,
  parseFrame,
} from "./frame";
export type { FrameParts } from "./frame";

export { Decoder, decode } from "./decoder";
export type { DecodeEvent, DecoderOptions } from "./decoder";

export { Packer, Unpacker } from "./packer";

export {
  ChecksumMismatchError,
  CobsDecodeError,
  FrameTooLargeError,
  SfpError,
  UnpackError,
} from "./errors";
export type {
  CobsDecodeErrorCode,
  SfpErrorCode,
  UnpackErrorCode,
  WireDecodeError,
} from "./errors";
