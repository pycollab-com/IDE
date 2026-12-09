import assert from "node:assert/strict";
import test from "node:test";
import { fingerprintCommitment, sdpFingerprint, voiceSafetyCode } from "./voiceSafetyCode.js";

const sdp = (fingerprint) => `v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\na=fingerprint:sha-256 ${fingerprint}\r\na=setup:actpass\r\n`;
const ALICE = sdp("AA:BB:CC:01");
const BOB = sdp("dd:ee:ff:02");
const MALLORY = sdp("12:34:56:78");

test("reads the DTLS fingerprint from an SDP", () => {
  assert.equal(sdpFingerprint(BOB), "sha-256 DD:EE:FF:02");
  assert.equal(sdpFingerprint(`${BOB}m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=fingerprint:sha-256 dd:ee:ff:02\r\n`), "sha-256 DD:EE:FF:02");
  assert.equal(sdpFingerprint("v=0\r\n"), null);
});

test("refuses SDPs whose fingerprints could differ from the one in use", () => {
  const mediaOverride = `${BOB}m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=fingerprint:sha-256 12:34:56:78\r\n`;
  assert.equal(sdpFingerprint(mediaOverride), null);
  assert.equal(sdpFingerprint(`${BOB}a=fingerprint: sha-256 12:34\r\n`), null);
  assert.equal(sdpFingerprint(`${BOB}A=FINGERPRINT:sha-256 12:34:56:78\r\n`), null);
});

test("both ends of a direct call see the same code", async () => {
  const aliceView = await voiceSafetyCode(ALICE, BOB);
  assert.match(aliceView, /^\d{3} \d{3}$/);
  assert.equal(await voiceSafetyCode(BOB, ALICE), aliceView);
});

test("a relay that swaps fingerprints shows each end a different code", async () => {
  const aliceView = await voiceSafetyCode(ALICE, MALLORY);
  const bobView = await voiceSafetyCode(BOB, MALLORY);
  assert.notEqual(aliceView, bobView);
});

test("a commitment matches only the fingerprint it was made for", async () => {
  const commitment = await fingerprintCommitment(BOB);
  assert.match(commitment, /^[0-9a-f]{64}$/);
  assert.equal(await fingerprintCommitment(sdp("DD:EE:FF:02")), commitment);
  assert.notEqual(await fingerprintCommitment(MALLORY), commitment);
  assert.equal(await fingerprintCommitment("v=0\r\n"), null);
});
