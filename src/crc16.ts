import { type Bytes, toUint8Array } from "./bytes";

/**
 * CRC-16/MODBUS parameters: reflected polynomial 0xA001, initial value
 * 0xFFFF, input/output reflected, no final XOR.
 */
const CRC16_TABLE = (() => {
  const table = new Uint16Array(256);
  for (let byte = 0; byte < 256; byte += 1) {
    let value = byte;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? (value >>> 1) ^ 0xa001 : value >>> 1;
    }
    table[byte] = value;
  }
  return table;
})();

/**
 * Calculates CRC-16/MODBUS over `data`.
 *
 * This is the checksum used by SFP frames. The returned 16-bit value is
 * written to the wire most-significant byte first.
 */
export function crc16Modbus(data: Bytes): number {
  const bytes = toUint8Array(data);
  let crc = 0xffff;

  for (let i = 0; i < bytes.length; i += 1) {
    crc = (crc >>> 8) ^ CRC16_TABLE[(crc ^ bytes[i]) & 0xff];
  }

  return crc & 0xffff;
}
