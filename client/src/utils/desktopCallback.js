// The desktop app's local server (IDE repo, server/ide_app.py) listens on a
// random loopback port and receives the sign-in result at this path. Sign-in
// results carry an access token, so any other target is refused.
const DESKTOP_CALLBACK_PATH = /^\/ide\/auth\/google\/desktop\/[A-Za-z0-9_-]+\/complete$/;

export function isDesktopCallbackUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "http:"
    && url.hostname === "127.0.0.1"
    && !url.username
    && !url.password
    && !url.search
    && !url.hash
    && DESKTOP_CALLBACK_PATH.test(url.pathname)
  );
}
