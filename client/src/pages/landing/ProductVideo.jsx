import { useEffect, useRef } from "react";
import { playWhileVisible } from "./behaviour";
import "./ProductVideo.css";

// A muted, looping recording of PyCollab that plays only while on screen.
export default function ProductVideo({ video }) {
  const videoRef = useRef(null);

  useEffect(() => playWhileVisible(videoRef.current), []);

  return (
    <figure className="pv" style={{ aspectRatio: `${video.width} / ${video.height}` }}>
      <video ref={videoRef} src={video.src} poster={video.poster} muted loop playsInline preload="metadata" aria-label={video.alt} />
    </figure>
  );
}
