export function customerPcm(input, channels) {
  if (!Buffer.isBuffer(input)) input = Buffer.from(input);

  if (channels === 1) {
    return input.subarray(0, input.length - (input.length % 2));
  }

  if (channels !== 2) {
    throw new Error("Unsupported audio channel count");
  }

  const frames = Math.floor(input.length / 4);
  const output = Buffer.alloc(frames * 2);

  for (let i = 0; i < frames; i++) {
    input.copy(output, i * 2, i * 4, i * 4 + 2);
  }

  return output;
}
