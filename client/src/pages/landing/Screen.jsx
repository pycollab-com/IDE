import "./Screen.css";

// A real screenshot of PyCollab in a consistent frame. Recordings use ProductVideo.
// `ratio` crops the frame (e.g. "4 / 3"); by default it matches the image.
export default function Screen({ item, ratio }) {
  return (
    <figure className="scr" style={{ aspectRatio: ratio || `${item.width} / ${item.height}` }}>
      <img src={item.src} alt={item.alt} width={item.width} height={item.height} loading="lazy" decoding="async" />
    </figure>
  );
}
