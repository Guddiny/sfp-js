import { describe, expect, it } from "vitest";
import { crc16Modbus } from "../src/index";
import { fromHex } from "./helpers";

describe("crc16Modbus", () => {
  it("matches the CRC-16/MODBUS check vector", () => {
    const data = new TextEncoder().encode("123456789");
    expect(crc16Modbus(data)).toBe(0x4b37);
  });

  it("uses 0xFFFF as the initial value", () => {
    expect(crc16Modbus([])).toBe(0xffff);
  });

  it("matches the sfp-rs encoding vector", () => {
    expect(crc16Modbus([0x01, 0x02, 0x03])).toBe(0x6161);
    expect(crc16Modbus(fromHex("0102"))).toBe(0xe181);
  });

  it("accepts Uint8Array and number arrays", () => {
    const bytes = Uint8Array.from([0x00, 0xff, 0x80, 0x01]);
    expect(crc16Modbus(bytes)).toBe(crc16Modbus([0x00, 0xff, 0x80, 0x01]));
  });
});
