# sfp-js

A TypeScript implementation of [Simple Frame Protocol](https://github.com/Guddiny/sfp-rs) for exchanging
binary data over USB CDC, UART, and any other byte stream.

The implementation is wire-compatible with `sfp-rs` 0.1.3: the same frames, COBS
encoding, CRC-16/MODBUS, and streaming decoder behavior.

- no runtime dependencies;
- ships as ESM and CommonJS with TypeScript declarations;
- accepts serial-port chunks of any size and with arbitrary boundaries;
- is independent of any specific USB/serial API;
- includes `Packer`/`Unpacker` for the protocol's big-endian fields.

## Frame format

```text
body = CMD | PAYLOAD
crc  = CRC-16/MODBUS(body)

wire = COBS(body | CRC_H | CRC_L) | 0x00
```

- `CMD` is one command byte;
- `PAYLOAD` is zero or more bytes;
- the CRC is calculated over `CMD | PAYLOAD` and written **most-significant byte first**;
- every frame ends with a zero byte, and the COBS-encoded part contains no zero bytes.

> Note: SFP writes the CRC as `CRC_H, CRC_L`. Modbus RTU normally sends the same CRC
> least-significant byte first; SFP uses the opposite byte order.

## Installing from Git

Replace `Guddiny/sfp-js` with the path to your repository:

```bash
npm install https://github.com/Guddiny/sfp-js
```

Or pin a version to a tag or commit:

```bash
npm install https://github.com/Guddiny/sfp-js#0.1.3
```

In `package.json`:

```json
{
  "dependencies": {
    "sfp-js": "github:Guddiny/sfp-js#0.1.3"
  }
}
```

The package already contains built ESM, CommonJS, and `.d.ts` files in `dist`, so
nothing needs to be built after installation. The `prepare` script remains for
development and for npm versions that allow lifecycle scripts of git dependencies;
if npm does not run it, the prebuilt `dist` is used.

The Node.js example requires a separate serial-port package:

```bash
npm install serialport
```

## Quick start: Node.js + serialport

```ts
import { SerialPort } from "serialport";
import { Decoder, encodeCommand, parseFrame } from "sfp-js";

const port = new SerialPort({
  path: "/dev/ttyACM0", // Windows: "COM3", macOS: "/dev/cu.usbmodem..."
  baudRate: 115200,
});

const decoder = new Decoder();

port.on("data", (chunk: Uint8Array) => {
  // A chunk may contain part of a frame, several frames, or garbage.
  for (const event of decoder.push(chunk)) {
    if (!event.ok) {
      console.warn("SFP:", event.error.code, event.error.message);
      continue;
    }

    // event.frame has already passed CRC validation and contains CMD | PAYLOAD | CRC.
    const { command, payload } = parseFrame(event.frame);
    console.log("command:", command, "payload:", payload);
  }
});

// Encodes command 0x01 with its payload; adds the CRC, COBS, and trailing 0x00.
const frame = encodeCommand(0x01, Uint8Array.of(0x00, 0x7f, 0xaa));
port.write(frame);
```

For USB CDC ACM devices, `baudRate` is often ignored by the device.
You can get the current port path through `SerialPort.list()`.

## Quick start: Web Serial

```ts
import { Decoder, encodeCommand, parseFrame } from "sfp-js";

const port = await navigator.serial.requestPort();
await port.open({ baudRate: 115200 });

const decoder = new Decoder();
const writer = port.writable!.getWriter();
const reader = port.readable!.getReader();

await writer.write(encodeCommand(0x01, Uint8Array.of(0x10, 0x20)));
writer.releaseLock();

try {
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;

    for (const event of decoder.push(value)) {
      if (event.ok) {
        console.log(parseFrame(event.frame));
      } else {
        console.error(event.error.code, event.error.message);
      }
    }
  }
} finally {
  reader.releaseLock();
}
```

For Web Serial types, TypeScript may require the `@types/w3c-web-serial` package.
Reading and writing use separate port streams, so they can run concurrently.

## Main API

### Encoding

```ts
import { encode, encodeCommand } from "sfp-js";

encode(Uint8Array.of(0x01, 0x02, 0x03));
// Uint8Array [0x06, 0x01, 0x02, 0x03, 0x61, 0x61, 0x00]

encodeCommand(0x10, Uint8Array.of(0x00, 0xaa, 0xff));
// same as encode([0x10, 0x00, 0xaa, 0xff])
```

`encode(body)` accepts a complete frame body (`CMD | PAYLOAD`) and returns bytes
ready to write to the port, including the trailing `0x00`. `encodeCommand(command,
payload?)` is the variant that takes the command explicitly. An empty body is not allowed.

### Streaming decoding

```ts
import { Decoder } from "sfp-js";

const decoder = new Decoder({ maxFrameSize: 512 });

const events = decoder.push(chunk);
// events: Array<
//   { ok: true; frame: Uint8Array } |
//   { ok: false; error: CobsDecodeError | ChecksumMismatchError | FrameTooLargeError }
// >
```

- `decoder.push(chunk)` accepts a `Uint8Array`, `Buffer`, or byte array and
  returns all events completed in that chunk.
- `event.ok === true`: `event.frame` is the decoded frame **including its two
  CRC bytes** (the same value returned by the Rust decoder).
- `event.ok === false`: a protocol error; `push` does not throw.
- `decoder.pendingBytes` is the number of bytes buffered for the unfinished frame.
- `decoder.reset()` forgets buffered data, for example after reconnecting.
- `decoder.isDiscardingFrame` indicates that the decoder is skipping the rest of an
  oversized frame.

The decoder is independent of chunk boundaries: a frame can arrive one byte at a time,
and several frames can arrive in a single read. Empty zero bytes and frames shorter
than three decoded bytes are silently ignored.

CRC validation is enabled by default. Explicit disabling is only needed for
compatibility with builds of `sfp-rs` without the `validate_crc` feature:

```ts
const decoder = new Decoder({ validateCrc: false });
```

`maxFrameSize` is the maximum size of a **decoded** frame in bytes, including the CRC.
The default is 512, like `Decoder::<512>` in Rust. A frame over the limit is rejected;
the rest of the frame is skipped until the next `0x00`, after which the decoder resumes.

### Inspecting a frame

```ts
import { parseFrame } from "sfp-js";

const { command, payload } = parseFrame(event.frame);
```

`parseFrame` accepts a decoded frame from a successful event and separates the
command byte from the payload, excluding the two trailing CRC bytes.

### Decoding an existing buffer

```ts
import { decode } from "sfp-js";

const events = decode(bytes);
```

Creates a new `Decoder`, feeds it the entire buffer, and returns the events. An
unfinished frame at the end of the buffer is not returned; use `Decoder` for reading
from a port.

### Low-level functions

```ts
import {
  cobsEncode,
  cobsDecode,
  maxEncodedLength,
  crc16Modbus,
} from "sfp-js";
```

- `cobsEncode(bytes)` / `cobsDecode(bytes)` — standard COBS without the trailing
  `0x00`. `cobsDecode` throws `CobsDecodeError` on invalid input.
- `maxEncodedLength(n)` — the maximum COBS-encoded length of `n` bytes, excluding
  the trailing zero.
- `crc16Modbus(bytes)` — CRC-16/MODBUS (polynomial `0xA001`, initial value
  `0xFFFF`), returning a number in `0..0xFFFF`.

### Packer and Unpacker

`Packer` writes values in big-endian order and grows its buffer dynamically:

```ts
import { Packer, Unpacker, encode, decode, parseFrame } from "sfp-js";

const body = new Packer()
  .packU8(0x10)       // command
  .packU16(0x1234)
  .packI32(-42)
  .packF32(1.5, 100)
  .finish();

const wire = encode(body);
const event = decode(wire)[0];

if (event.ok) {
  const { command, payload } = parseFrame(event.frame);
  const unpacker = new Unpacker(payload);

  const u16 = unpacker.unpackU16();   // 0x1234
  const i32 = unpacker.unpackI32();   // -42
  const f32 = unpacker.unpackF32(100); // ~1.5, a JavaScript number

  console.log(command, u16, i32, f32, unpacker.remaining); // 16 4660 -42 1.5 0
}
```

`Packer` methods: `packU8`, `packU16`, `packI16`, `packU32`, `packI32`, `packF32`,
`packBytes`, `finish`, and the `length` property.

`Unpacker` methods: `unpackU8`, `unpackU16`, `unpackI16`, `unpackU32`, `unpackI32`,
`unpackF32(scale)`, `unpackF16(scale)`, `unpackF32Auto`, `unpackCString(maxLength)`,
`unpackUuid` (12 bytes), `unpackBytes(length)`, and the `pos` and `remaining` properties.

`packF32(value, scale)` / `unpackF32(scale)` are the **scaled integers** from the Rust API:
`value * scale` (or the result of the division) is stored as a signed 32-bit fixed-point
integer. This is not an IEEE-754 float. Use `unpackF32Auto()` to read an actual
four-byte `f32`.

`unpackCString(maxLength)` matches the Rust behavior: it returns an array of exactly
`maxLength` bytes padded with zeros, while the cursor advances only through the first
zero byte. If no zero byte appears within `maxLength` bytes, it throws `UnpackError`
with code `INVALID_FRAME`.

Integer methods on `Packer` throw `RangeError` if the value does not fit the specified
type or is not an integer. When there is not enough data, `Unpacker` throws `UnpackError`
with code `INCOMPLETE_DATA` without advancing `pos`.

### Errors

All protocol errors extend `SfpError` and have a `code` field.

| Class | `code` | Additional fields |
| --- | --- | --- |
| `ChecksumMismatchError` | `CHECKSUM_MISMATCH` | `expected` is the calculated CRC; `actual` is the CRC from the frame |
| `CobsDecodeError` | `COBS_ZERO_BYTE`, `COBS_TRUNCATED` | `offset` |
| `FrameTooLargeError` | `FRAME_TOO_LARGE` | `limit`; `length` is set if the frame was decoded first |
| `UnpackError` | `INCOMPLETE_DATA`, `INVALID_FRAME` | — |

The streaming `Decoder` reports these errors in events rather than throwing them.
Direct `cobsDecode` calls and `Unpacker` methods throw them as exceptions.

## USB CDC notes

- Reading from CDC is a byte stream, not a sequence of messages. Do not tie
  processing to a single `data`/`read` callback; always pass the chunk to `Decoder.push`.
- `encode`/`encodeCommand` already append the trailing `0x00`. An extra zero is not
  needed, although the decoder ignores empty zero bytes.
- After a connection drops, call `decoder.reset()` and start with a new `Decoder`
  instance so an unfinished old frame is not joined with new data.
- The library does not open a port or perform USB I/O. It only builds and parses
  bytes, so it works the same with `serialport`, Web Serial, and a custom driver.

## sfp-rs compatibility

Tested against `sfp-rs` 0.1.3 (the `validate_crc` feature is enabled by default):
encoding matches byte for byte, and the streaming decoder returns the same frames and
detects the same CRC/COBS errors. `test/fixtures/sfp-rs-vectors.json` contains vectors
generated by the Rust implementation.

The only differences are in the JavaScript API: instead of a Rust iterator, `Decoder`
returns an array of events from `push`; `Packer` manages its own memory; and errors are
represented by classes.

## Development

```bash
npm install
npm test
npm run typecheck
npm run build
npm pack --dry-run
```

GitHub Actions runs typechecking, tests, and the build on Node.js 20, 22, and 24 for
pushes to `main`, pull requests, and manual runs.

To publish from your own repository:

```bash
git add .
git commit -m "Implement SFP in TypeScript"
git tag v0.1.3
git push origin main --tags
```

After that, the package can be installed with `npm install github:USER/sfp-js#v0.1.3`.

## License

[MIT](./LICENSE). Protocol and original implementation: [Guddiny/sfp-rs](https://github.com/Guddiny/sfp-rs).
