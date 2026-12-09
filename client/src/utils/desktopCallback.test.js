import assert from "node:assert/strict";
import test from "node:test";
import { isDesktopCallbackUrl } from "./desktopCallback.js";

test("accepts the desktop app's loopback callback", () => {
  assert.equal(isDesktopCallbackUrl("http://127.0.0.1:53124/ide/auth/google/desktop/aZ_9-x/complete"), true);
});

test("rejects anything that could deliver the token elsewhere", () => {
  for (const url of [
    "https://evil.example/ide/auth/google/desktop/abc/complete",
    "http://localhost.evil.example/ide/auth/google/desktop/abc/complete",
    "http://127.0.0.1.evil.example/ide/auth/google/desktop/abc/complete",
    "http://user@127.0.0.1:5000/ide/auth/google/desktop/abc/complete",
    "https://127.0.0.1:5000/ide/auth/google/desktop/abc/complete",
    "http://127.0.0.1:5000/other",
    "http://127.0.0.1:5000/ide/auth/google/desktop/abc/complete?next=https://evil.example",
    "http://127.0.0.1:5000/ide/auth/google/desktop/../../x/complete",
    "javascript:alert(1)",
    "/ide/auth/google/desktop/abc/complete",
    "",
    null,
  ]) {
    assert.equal(isDesktopCallbackUrl(url), false, String(url));
  }
});
