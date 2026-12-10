import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import CodeMirror from "@uiw/react-codemirror";
import { dracula } from "@uiw/codemirror-theme-dracula";
import { python } from "@codemirror/lang-python";
import { FiChevronLeft, FiCopy, FiWifi } from "react-icons/fi";
import { localApi } from "../api";
import { confirmDialog } from "../ui/dialogs";
import PybricksBlocksEditor from "../pybricks-blocks/ui/PybricksBlocksEditor";
import SpikeBlocksEditor from "../spike-blocks/SpikeBlocksEditor";
import { PROJECT_TYPE_SPIKE, projectSupportsBlocks } from "../projects/projectTypes";

export default function CachedProjectPage({ user, hostedOnline = false }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [cache, setCache] = useState(null);
  const [selectedFileName, setSelectedFileName] = useState("");
  const [selectedBlockId, setSelectedBlockId] = useState(null);
  const [error, setError] = useState("");
  const [copying, setCopying] = useState(false);

  const files = useMemo(() => cache?.project?.files || [], [cache]);
  const blockDocuments = useMemo(
    () => (projectSupportsBlocks(cache?.project) ? cache?.project?.block_documents || [] : []),
    [cache],
  );
  const selectedBlock = blockDocuments.find((doc) => doc.id === selectedBlockId) || null;
  const selectedFile = selectedBlock ? null : files.find((file) => file.name === selectedFileName) || files[0] || null;
  const spikeCodeProviderRef = useRef(null);
  const copyUnsupported = cache?.project?.project_type === PROJECT_TYPE_SPIKE;

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      if (!id) return;
      try {
        const res = await localApi.get(`/ide/hosted-cache/${encodeURIComponent(id)}`, { params: { user_id: user?.id } });
        if (cancelled) return;
        setCache(res.data);
        setSelectedFileName(res.data?.project?.files?.[0]?.name || "");
        const documents = res.data?.project?.block_documents || [];
        const entryId = res.data?.project?.entry_block_document_id;
        const entry = documents.find((doc) => doc.id === entryId) || documents[0];
        const opensBlocks = projectSupportsBlocks(res.data?.project) && res.data?.project?.editor_mode !== "text";
        setSelectedBlockId(opensBlocks && entry ? entry.id : null);
        setError("");
      } catch (err) {
        if (cancelled) return;
        setError(err.response?.data?.detail || "No cached copy is available for this hosted project.");
      }
    };

    load();

    return () => {
      cancelled = true;
    };
  }, [id, user?.id]);

  const createLocalCopy = async () => {
    if (!id || copying) return;
    setCopying(true);
    try {
      // The local service decides which files a local project can hold; ask before leaving any out.
      const plan = await localApi.get(`/ide/hosted-cache/${encodeURIComponent(id)}/copy-plan`, { params: { user_id: user?.id } });
      const skippedFiles = plan.data?.skipped_files || [];
      if (skippedFiles.length > 0) {
        const confirmed = await confirmDialog({
          title: "Some files won't be copied",
          message: `Offline copies hold lowercase .py files outside hidden folders, plus blocks. These stay in the cached project: ${skippedFiles.join(", ")}.`,
          confirmLabel: "Create local copy",
        });
        if (!confirmed) return;
      }
      const res = await localApi.post(`/ide/hosted-cache/${encodeURIComponent(id)}/copy`, {
        name: `${cache?.project?.name || "Hosted Project"} Offline Copy`,
        user_id: user?.id,
      });
      navigate(`/local/projects/${res.data.id}`);
    } catch (err) {
      setError(err.response?.data?.detail || "Could not create a local copy.");
    } finally {
      setCopying(false);
    }
  };

  return (
    <main className="cached-project-page">
      <header className="cached-project-header">
        <div>
          <div className="cached-project-header-main">
            <button className="btn-ghost cached-project-back" type="button" onClick={() => navigate("/")}>
              <FiChevronLeft size={14} />
              Back to dashboard
            </button>
            <div className="muted">Read-only cached hosted project</div>
          </div>
          <h1>{cache?.project?.name || "Cached Project"}</h1>
          <p>
            {cache?.cached_at
              ? `Last cached ${new Date(cache.cached_at).toLocaleString()}.`
              : "This snapshot is stored locally."}{" "}
            Create a local copy if you need to edit offline.
          </p>
        </div>
        <div className="cached-project-actions">
          <button
            className="btn"
            type="button"
            onClick={createLocalCopy}
            disabled={!cache || copying || copyUnsupported}
            title={copyUnsupported ? "SPIKE projects can't be copied for offline editing yet." : undefined}
          >
            <FiCopy size={15} />
            {copying ? "Creating..." : "Create local copy"}
          </button>
        </div>
      </header>

      {error && <div className="alert alert-error cached-project-alert">{error}</div>}
      {hostedOnline ? (
        <div className="alert alert-success cached-project-live-alert">
          <span>The hosted project is available again. Open the live version to resume collaboration.</span>
          <button className="btn-secondary" type="button" onClick={() => navigate(`/projects/${id}`)}>
            <FiWifi size={14} />
            Open live project
          </button>
        </div>
      ) : null}

      {cache && (
        <section className="cached-project-shell">
          <aside className="cached-project-files">
            {blockDocuments.length > 0 && (
              <>
                <div className="panel-title">Blocks</div>
                {blockDocuments.map((doc) => (
                  <button
                    key={`block-${doc.id}`}
                    type="button"
                    className={`cached-project-file ${selectedBlock?.id === doc.id ? "active" : ""}`}
                    onClick={() => setSelectedBlockId(doc.id)}
                  >
                    {doc.name}
                  </button>
                ))}
              </>
            )}
            <div className="panel-title">Files</div>
            {files.length === 0 ? (
              <p className="muted">No cached files.</p>
            ) : (
              files.map((file) => (
                <button
                  key={file.name}
                  type="button"
                  className={`cached-project-file ${selectedFile?.name === file.name ? "active" : ""}`}
                  onClick={() => {
                    setSelectedBlockId(null);
                    setSelectedFileName(file.name);
                  }}
                >
                  {file.name}
                </button>
              ))
            )}
          </aside>

          <div className="cached-project-editor">
            <div className="cached-project-editor-bar">
              <strong>{selectedBlock?.name || selectedFile?.name || "No file selected"}</strong>
              <span>Read-only</span>
            </div>
            {selectedBlock ? (
              cache.project.project_type === PROJECT_TYPE_SPIKE ? (
                <SpikeBlocksEditor
                  key={selectedBlock.id}
                  blockDocument={selectedBlock}
                  canEdit={false}
                  codeProviderRef={spikeCodeProviderRef}
                />
              ) : (
                <PybricksBlocksEditor key={selectedBlock.id} blockDocument={selectedBlock} canEdit={false} />
              )
            ) : (
              <CodeMirror
                value={selectedFile?.content || ""}
                height="100%"
                extensions={[python()]}
                theme={dracula}
                editable={false}
                basicSetup={{ lineNumbers: true, foldGutter: true }}
              />
            )}
          </div>
        </section>
      )}
    </main>
  );
}
