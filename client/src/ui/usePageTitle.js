import { useEffect } from "react";

// Sets the browser tab title to "<title> · PyCollab" while the page is mounted.
export default function usePageTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · PyCollab` : "PyCollab";
  }, [title]);
}
