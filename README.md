# sfp-ts
https://github.com/Guddiny/sfp-js
TypeScript-реализация [Simple Frame Protocol](https://github.com/Guddiny/sfp-rs) для обмена
бинарными данными через USB CDC, UART и любые другие потоки байтов.

Реализация совместима по проводу с `sfp-rs` 0.1.2: те же кадры, COBS-кодирование,
CRC-16/MODBUS и правила потокового декодирования.

- не требует runtime-зависимостей;
- поставляется как ESM и CommonJS с TypeScript-декларациями;
- принимает произвольные по размеру и границам чанки из последовательного порта;
- не привязана к конкретному USB/serial API;
- включает `Packer`/`Unpacker` для big-endian полей протокола.

## Формат кадра

```text
body = CMD | PAYLOAD
crc  = CRC-16/MODBUS(body)

wire = COBS(body | CRC_H | CRC_L) | 0x00
```

- `CMD` — один байт команды;
- `PAYLOAD` — ноль или больше байтов;
- CRC считается по `CMD | PAYLOAD`, записывается **старшим байтом вперёд**;
- каждый кадр заканчивается нулевым байтом, а внутри COBS-части нулевых байтов нет.

> Важно: SFP записывает CRC как `CRC_H, CRC_L`. В Modbus RTU тот же CRC обычно
> передаётся младшим байтом вперёд — для SFP порядок другой.

## Установка из Git

Замените `USER/sfp-ts` на путь к вашему репозиторию:

```bash
npm install github:USER/sfp-ts
```

Или закрепите версию тегом либо коммитом:

```bash
npm install git+https://github.com/USER/sfp-ts.git#v0.1.2
```

В `package.json`:

```json
{
  "dependencies": {
    "sfp-ts": "github:USER/sfp-ts#v0.1.2"
  }
}
```

Пакет уже содержит собранные ESM-, CommonJS- и `.d.ts`-файлы в `dist`, поэтому
собирать его после установки не нужно. Скрипт `prepare` оставлен для сборки при
разработке и в версиях npm, которые разрешают lifecycle-скрипты git-зависимостей;
если npm их не запускает, используется готовый `dist`.

Для примера с Node.js понадобится отдельный пакет для работы с портом:

```bash
npm install serialport
```

## Быстрый старт: Node.js + serialport

```ts
import { SerialPort } from "serialport";
import { Decoder, encodeCommand, parseFrame } from "sfp-ts";

const port = new SerialPort({
  path: "/dev/ttyACM0", // Windows: "COM3", macOS: "/dev/cu.usbmodem..."
  baudRate: 115200,
});

const decoder = new Decoder();

port.on("data", (chunk: Uint8Array) => {
  // chunk может содержать часть кадра, несколько кадров или мусор.
  for (const event of decoder.push(chunk)) {
    if (!event.ok) {
      console.warn("SFP:", event.error.code, event.error.message);
      continue;
    }

    // event.frame уже проверен CRC и содержит CMD | PAYLOAD | CRC.
    const { command, payload } = parseFrame(event.frame);
    console.log("command:", command, "payload:", payload);
  }
});

// Кодирует команду 0x01 с payload и добавляет CRC, COBS и завершающий 0x00.
const frame = encodeCommand(0x01, Uint8Array.of(0x00, 0x7f, 0xaa));
port.write(frame);
```

Для USB CDC ACM значение `baudRate` часто игнорируется устройством.
Актуальный путь к порту можно получить через `SerialPort.list()`.

## Быстрый старт: Web Serial

```ts
import { Decoder, encodeCommand, parseFrame } from "sfp-ts";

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

Для типов Web Serial в TypeScript может понадобиться пакет `@types/w3c-web-serial`.
Запись и чтение используют разные потоки порта, поэтому могут работать одновременно.

## Основной API

### Кодирование

```ts
import { encode, encodeCommand } from "sfp-ts";

encode(Uint8Array.of(0x01, 0x02, 0x03));
// Uint8Array [0x06, 0x01, 0x02, 0x03, 0x61, 0x61, 0x00]

encodeCommand(0x10, Uint8Array.of(0x00, 0xaa, 0xff));
// то же самое, что encode([0x10, 0x00, 0xaa, 0xff])
```

`encode(body)` принимает полное тело кадра (`CMD | PAYLOAD`) и возвращает байты,
готовые к записи в порт, включая завершающий `0x00`. `encodeCommand(command,
payload?)` — вариант для явного указания команды. Пустое тело не допускается.

### Потоковое декодирование

```ts
import { Decoder } from "sfp-ts";

const decoder = new Decoder({ maxFrameSize: 512 });

const events = decoder.push(chunk);
// events: Array<
//   { ok: true; frame: Uint8Array } |
//   { ok: false; error: CobsDecodeError | ChecksumMismatchError | FrameTooLargeError }
// >
```

- `decoder.push(chunk)` принимает `Uint8Array`, `Buffer` или массив байтов и
  возвращает все события, завершившиеся в этом чанке.
- `event.ok === true`: `event.frame` — декодированный кадр **вместе с двумя
  байтами CRC** (так же, как возвращает Rust-декодер).
- `event.ok === false`: ошибка протокола; `push` не выбрасывает исключение.
- `decoder.pendingBytes` — сколько байтов незавершённого кадра накоплено.
- `decoder.reset()` — забыть накопленные данные, например после переподключения.
- `decoder.isDiscardingFrame` — декодер пропускает остаток слишком большого кадра.

Декодер не зависит от границ чанков: кадр может прийти по одному байту, несколько
кадров могут прийти в одном чтении. Пустые нулевые байты и кадры меньше трёх
декодированных байтов молча игнорируются.

По умолчанию проверяется CRC. Явное отключение нужно только для совместимости со
сборкой `sfp-rs` без feature `validate_crc`:

```ts
const decoder = new Decoder({ validateCrc: false });
```

`maxFrameSize` — максимальный размер **декодированного** кадра в байтах, включая CRC;
по умолчанию 512, как у `Decoder::<512>` в Rust. Кадр больше лимита отклоняется,
остаток кадра пропускается до следующего `0x00`, после чего декодер продолжает работу.

### Разбор кадра

```ts
import { parseFrame } from "sfp-ts";

const { command, payload } = parseFrame(event.frame);
```

`parseFrame` принимает декодированный кадр из успешного события и отделяет первый
байт команды от payload, исключая последние два байта CRC.

### Декодирование готового буфера

```ts
import { decode } from "sfp-ts";

const events = decode(bytes);
```

Создаёт новый `Decoder`, передаёт ему весь буфер и возвращает события. Незавершённый
кадр в конце буфера не возвращается — для чтения из порта используйте `Decoder`.

### Низкоуровневые функции

```ts
import {
  cobsEncode,
  cobsDecode,
  maxEncodedLength,
  crc16Modbus,
} from "sfp-ts";
```

- `cobsEncode(bytes)` / `cobsDecode(bytes)` — стандартный COBS без завершающего
  `0x00`. `cobsDecode` при некорректной строке выбрасывает `CobsDecodeError`.
- `maxEncodedLength(n)` — максимальная длина COBS-представления `n` байтов, без
  завершающего нуля.
- `crc16Modbus(bytes)` — CRC-16/MODBUS (полином `0xA001`, начальное значение
  `0xFFFF`), возвращает число `0..0xFFFF`.

### Packer и Unpacker

`Packer` пишет значения в big-endian порядке и динамически увеличивает буфер:

```ts
import { Packer, Unpacker, encode, decode, parseFrame } from "sfp-ts";

const body = new Packer()
  .packU8(0x10)       // команда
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
  const f32 = unpacker.unpackF32(100); // ~1.5, число JavaScript

  console.log(command, u16, i32, f32, unpacker.remaining); // 16 4660 -42 1.5 0
}
```

Методы `Packer`: `packU8`, `packU16`, `packI16`, `packU32`, `packI32`, `packF32`,
`packBytes`, `finish`, свойство `length`.

Методы `Unpacker`: `unpackU8`, `unpackU16`, `unpackI16`, `unpackU32`, `unpackI32`,
`unpackF32(scale)`, `unpackF16(scale)`, `unpackF32Auto`, `unpackCString(maxLength)`,
`unpackUuid` (12 байт), `unpackBytes(length)`, свойства `pos` и `remaining`.

`packF32(value, scale)` / `unpackF32(scale)` — это **масштабируемые целые** из Rust API:
значение `value * scale` (или результат деления) хранится как знаковый 32-битный
индекс с фиксированной точкой. Это не IEEE-754 float. Для чтения настоящего
четырёхбайтового `f32` используйте `unpackF32Auto()`.

`unpackCString(maxLength)` повторяет поведение Rust: возвращает массив ровно из
`maxLength` байтов, дополненный нулями, а курсор сдвигается только до первого
нулевого байта. Если нулевого байта в пределах `maxLength` нет, выбрасывается
`UnpackError` с кодом `INVALID_FRAME`.

Целочисленные методы `Packer` выбрасывают `RangeError`, если значение не помещается
в указанный тип или не является целым. `Unpacker` при нехватке данных выбрасывает
`UnpackError` с кодом `INCOMPLETE_DATA`, не сдвигая `pos`.

### Ошибки

Все ошибки протокола наследуются от `SfpError` и имеют поле `code`.

| Класс | `code` | Дополнительные поля |
| --- | --- | --- |
| `ChecksumMismatchError` | `CHECKSUM_MISMATCH` | `expected` — посчитанный CRC, `actual` — CRC из кадра |
| `CobsDecodeError` | `COBS_ZERO_BYTE`, `COBS_TRUNCATED` | `offset` |
| `FrameTooLargeError` | `FRAME_TOO_LARGE` | `limit`; `length` известен, если кадр успели декодировать |
| `UnpackError` | `INCOMPLETE_DATA`, `INVALID_FRAME` | — |

Потоковый `Decoder` не выбрасывает эти ошибки, а возвращает их в событиях. Прямые
вызовы `cobsDecode` и методы `Unpacker` выбрасывают их как исключения.

## Особенности USB CDC

- Чтение из CDC — это поток байтов, а не последовательность сообщений. Не привязывайте
  обработку к одному `data`/`read`; всегда передавайте чанк в `Decoder.push`.
- `encode`/`encodeCommand` уже добавляют завершающий `0x00`. Дополнительный ноль не
  нужен, хотя пустые нули декодер игнорирует.
- После разрыва соединения вызовите `decoder.reset()` и начните с нового экземпляра
  `Decoder`, чтобы не склеить старый незавершённый кадр с новым.
- Библиотека не открывает порт и не выполняет USB-ввод-вывод. Она формирует и
  разбирает байты, поэтому одинаково работает с `serialport`, Web Serial и
  собственным драйвером.

## Совместимость с sfp-rs

Проверено на `sfp-rs` 0.1.2 (feature `validate_crc` включена по умолчанию):
кодирование совпадает побайтово, потоковый декодер возвращает те же кадры и
обнаруживает те же ошибки CRC/COBS. В `test/fixtures/sfp-rs-vectors.json` лежат
векторы, сгенерированные Rust-реализацией.

Отличия только в JavaScript-API: вместо итератора Rust `Decoder` возвращает массив
событий из `push`, `Packer` сам управляет памятью, а ошибки представлены классами.

## Разработка

```bash
npm install
npm test
npm run typecheck
npm run build
npm pack --dry-run
```

Для публикации из собственного репозитория:

```bash
git add .
git commit -m "Implement SFP in TypeScript"
git tag v0.1.2
git push origin main --tags
```

После этого пакет можно подключать командой `npm install github:USER/sfp-ts#v0.1.2`.

## Лицензия

[MIT](./LICENSE). Протокол и идея реализации: [Guddiny/sfp-rs](https://github.com/Guddiny/sfp-rs).
