// Built and run once per client build (vite.config.js) to pre-render /welcome.
import "../base.css";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import Landing from "../pages/landing/Landing";
import { TOGETHER_VIDEO } from "../pages/landing/media";

// The hero video's poster is the largest thing painted; fetch it before the
// images further down compete for the connection.
export const preloadImages = [TOGETHER_VIDEO.poster];

export const renderLanding = () =>
  renderToStaticMarkup(
    <StaticRouter location="/welcome">
      <Landing />
    </StaticRouter>
  );
