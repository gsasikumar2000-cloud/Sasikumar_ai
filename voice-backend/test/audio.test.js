import test from "node:test";
import assert from "node:assert/strict";
import { customerPcm } from "../src/audio.js";

test("extracts customer channel from stereo PCM", () => {
  const input = Buffer.from([
    1, 0, 9, 0,
    2, 0, 8, 0
  ]);

  assert.deepEqual(
    customerPcm(input, 2),
    Buffer.from([1, 0, 2, 0])
  );
});

test("keeps mono PCM unchanged", () => {
  const input = Buffer.from([1, 0, 2, 0]);
  assert.deepEqual(customerPcm(input, 1), input);
});
