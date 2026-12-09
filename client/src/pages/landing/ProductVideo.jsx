import { useEffect, useRef } from "react";
import "./ProductVideo.css";

// A muted, looping recording of PyCollab that plays only while on screen, and
// not at all for people who prefer reduced motion.
export default function ProductVideo({ video }) {
  const videoRef = useRef(null);

  useEffect(() => {
    const element = videoRef.current;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) element.play().catch(() => {});
      else element.pause();
    }, { threshold: 0.3 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <figure className="pv" style={{ aspectRatio: `${video.width} / ${video.height}` }}>
      <video ref={videoRef} src={video.src} poster={video.poster} muted loop playsInline preload="metadata" aria-label={video.alt} />
    </figure>
  );
}
