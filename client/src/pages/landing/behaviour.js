// What the landing pages do beyond their markup, as plain DOM code: the React
// components run it in effects, and the static /welcome page (src/landing/static.js)
// runs it on the pre-rendered markup without React.
import { track } from "../../analytics";

// Plays a muted looping video only while it's on screen, and not at all for
// people who prefer reduced motion. Returns a cleanup function.
export function playWhileVisible(video) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const observer = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) video.play().catch(() => {});
    else video.pause();
  }, { threshold: 0.3 });
  observer.observe(video);
  return () => observer.disconnect();
}

// Counts clicks on links marked data-outbound="<name>" inside `root`. Returns a cleanup function.
export function trackOutboundClicks(root) {
  const onClick = (event) => {
    const link = event.target.closest?.("a[data-outbound]");
    if (link && root.contains(link)) track("outbound_click", { target: link.dataset.outbound });
  };
  root.addEventListener("click", onClick);
  return () => root.removeEventListener("click", onClick);
}
