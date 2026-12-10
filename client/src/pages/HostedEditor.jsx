import { useEffect } from "react";
import { useParams } from "react-router-dom";
import { hostedApi, localApi } from "../api";
import DevicePickerModal from "../components/DevicePickerModal";
import EditorPage from "./Editor";

export default function HostedEditorPage(props) {
  const { id } = useParams();
  const userId = props.user?.id ?? null;

  useEffect(() => {
    let cancelled = false;

    const cacheProject = async () => {
      if (!id || userId == null) return;
      try {
        const res = await hostedApi.get(`/projects/${id}`);
        if (cancelled) return;
        const project = res.data;
        const cacheId = project?.public_id || id;
        await localApi.post(`/ide/hosted-cache/${encodeURIComponent(cacheId)}`, { project, user_id: userId, source: "opened" });
      } catch (err) {
        // Caching is opportunistic; EditorPage shows hosted errors. Lost access drops the offline snapshot.
        if ([403, 404].includes(err.response?.status)) {
          localApi.post(`/ide/hosted-cache/${encodeURIComponent(id)}/revoke`, { user_id: userId }).catch(() => {});
        }
      }
    };

    cacheProject();

    return () => {
      cancelled = true;
    };
  }, [id, userId]);

  return (
    <>
      <EditorPage {...props} />
      <DevicePickerModal />
    </>
  );
}
