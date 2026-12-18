import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decode, encode } from "../src/index";
import { fromHex, toHex } from "./helpers";

interface EncodingVector {
  bodyHex: string;
  wireHex: string;
}

interface ExpectedEvent {
  ok: boolean;
  frameHex?: string;
  errorCode?: string;
}

interface DecodingVector {
  name: string;
  wireHex: string;
  events: ExpectedEvent[];
}

interface Fixtures {
  source: string;
  encoding: EncodingVector[];
  decoding: DecodingVector[];
}

const fixtures = JSON.parse(
  readFileSync(new URL("./fixtures/sfp-rs-vectors.json", import.meta.url), "utf8"),
) as Fixtures;

describe("sfp-rs 0.1.2 compatibility fixtures", () => {
  it("loads fixtures produced with the default Rust feature set", () => {
    expect(fixtures.source).toContain("sfp-rs 0.1.2");
    expect(fixtures.encoding.length).toBeGreaterThan(10);
    expect(fixtures.decoding.length).toBeGreaterThan(5);
  });

  it("produces byte-for-byte identical frames", () => {
    for (const vector of fixtures.encoding) {
      expect(toHex(encode(fromHex(vector.bodyHex)))).toBe(vector.wireHex);
    }
  });

  it("produces the same stream decode results", () => {
    for (const vector of fixtures.decoding) {
      const actual = decode(fromHex(vector.wireHex));
      expect(actual, vector.name).toHaveLength(vector.events.length);

      for (let index = 0; index < vector.events.length; index += 1) {
        const expectedEvent = vector.events[index];
        const actualEvent = actual[index];

        if (expectedEvent.ok) {
          expect(actualEvent.ok, `${vector.name} event ${index}`).toBe(true);
          if (actualEvent.ok) {
            expect(toHex(actualEvent.frame)).toBe(expectedEvent.frameHex);
          }
        } else {
          expect(actualEvent.ok, `${vector.name} event ${index}`).toBe(false);
          if (!actualEvent.ok) {
            expect(actualEvent.error.code).toBe(expectedEvent.errorCode);
          }
        }
      }
    }
  });
});
