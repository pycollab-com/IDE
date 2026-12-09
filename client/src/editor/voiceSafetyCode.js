// Call signaling is relayed by the PyCollab server, so the server could swap
// the DTLS fingerprints and sit in the middle of a call. Both ends derive a
// safety code from the two fingerprints they actually connected with; reading
// it aloud and getting a match proves nobody did.
//
// A relay that sees both fingerprints first could grind certificates until the
// two codes collide. To stop that the answerer commits to a hash of its
// fingerprint before the offer reveals the offerer's, and the offerer drops any
// answer that doesn't match the commitment (the ZRTP hash-commitment pattern).

const FINGERPRINT_ATTRIBUTE = /^a=fingerprint:/i;
const FINGERPRINT_VALUE = /^a=fingerprint:(\S+) ([0-9A-Fa-f:]+)$/i;

// Browsers use one certificate per connection, so every session- and
// media-level fingerprint must agree. Anything else (a decoy line, a media
// override, a line we can't parse) yields null rather than a code for a
// fingerprint the transport may not use.
export function sdpFingerprint(sdp) {
  const fingerprints = new Set();
  for (const line of (sdp || "").split("\n")) {
    if (!FINGERPRINT_ATTRIBUTE.test(line)) continue;
    const match = FINGERPRINT_VALUE.exec(line.trim());
    if (!match) return null;
    fingerprints.add(`${match[1].toLowerCase()} ${match[2].toUpperCase()}`);
  }
  return fingerprints.size === 1 ? [...fingerprints][0] : null;
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

export async function fingerprintCommitment(sdp) {
  const fingerprint = sdpFingerprint(sdp);
  if (!fingerprint) return null;
  return Array.from(await sha256(fingerprint), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function voiceSafetyCode(localSdp, remoteSdp) {
  const local = sdpFingerprint(localSdp);
  const remote = sdpFingerprint(remoteSdp);
  if (!local || !remote) return null;
  const digest = new DataView((await sha256([local, remote].sort().join("\n"))).buffer);
  const digits = String(digest.getUint32(0) % 1_000_000).padStart(6, "0");
  return `${digits.slice(0, 3)} ${digits.slice(3)}`;
}
