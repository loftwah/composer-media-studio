import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeWav } from '../public/wav.js';

test('shared WAV encoder writes playable interleaved signed 16-bit PCM', async () => {
  const channels = [Float32Array.from([-1, 0.5]), Float32Array.from([1, -0.5])];
  const blob = encodeWav({ numberOfChannels: 2, length: 2, sampleRate: 48000, getChannelData: n => channels[n] });
  const bytes = await blob.arrayBuffer();
  const v = new DataView(bytes);
  assert.equal(blob.type, 'audio/wav');
  assert.equal(Buffer.from(bytes).toString('ascii', 0, 4), 'RIFF');
  assert.equal(v.getUint16(22, true), 2);
  assert.equal(v.getUint32(24, true), 48000);
  assert.equal(v.getUint32(40, true), 8);
  assert.deepEqual([44, 46, 48, 50].map(n => v.getInt16(n, true)), [-32768, 32767, 16383, -16384]);
});

test('PCM conversion preserves clipping, non-finite values and channel order', async () => {
  const samples = Float32Array.of(-Infinity, -2, -1, -0.1, -0, NaN, 0, 0.1, 1, 2, Infinity);
  for (const channels of [1, 2, 6]) {
    const data = Array.from({ length: channels }, (_, channel) =>
      samples.map((_, i) => samples[(i + channel) % samples.length]));
    const blob = encodeWav({ numberOfChannels: channels, length: samples.length, sampleRate: 44100, getChannelData: i => data[i] });
    const view = new DataView(await blob.arrayBuffer());
    for (let i = 0; i < samples.length; i++) {
      for (let channel = 0; channel < channels; channel++) {
        const value = Math.max(-1, Math.min(1, data[channel][i] || 0));
        const expected = Math.trunc(value < 0 ? value * 32768 : value * 32767) || 0;
        assert.equal(view.getInt16(44 + (i * channels + channel) * 2, true), expected);
      }
    }
  }
});
