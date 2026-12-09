import { motion, AnimatePresence } from "framer-motion";
import { FiFile, FiFilePlus, FiFolder, FiFolderPlus, FiChevronDown, FiChevronRight, FiEdit2, FiTrash2, FiSearch, FiZap, FiPlus } from "react-icons/fi";
import { Skeleton } from "../../components/Skeleton";

export default function FileTree({
  tree,
  canEdit,
  isBlocksProject,
  editorSkeletonActive,
  files,
  folders,
  blockDocuments,
  isEditorEntryActive,
  openEditorEntry,
}) {
  const {
    fileSearch,
    setFileSearch,
    createFileMenuOpen,
    createFileMenuRef,
    filesCollapsed,
    setFilesCollapsed,
    draggingTreeEntry,
    treeDropTarget,
    setTreeDropTarget,
    filteredEditorEntries,
    openCreateFileMenu,
    createFile,
    deleteFile,
    renameFile,
    renameFolder,
    deleteFolder,
    renameBlockDocument,
    deleteBlockDocument,
    toggleFolderExpanded,
    isFolderExpanded,
    handleTreeDragStart,
    handleTreeDragOver,
    handleTreeRootDragOver,
    handleTreeDrop,
    handleTreeDragEnd,
  } = tree;

  const renderEditorTreeEntry = (entry, depth = 0) => {
    const isActive = isEditorEntryActive(entry);
    const isFolder = entry.kind === "folder";
    const isFile = entry.kind === "file";
    const isBlocks = entry.kind === "blocks";
    const isExpanded = isFolder ? isFolderExpanded(entry.path) : false;
    const canDragEntry = canEdit && (isFile || (isFolder && entry.id));
    const isDragging =
      draggingTreeEntry && draggingTreeEntry.kind === entry.kind && draggingTreeEntry.id === entry.id;
    const isDropTarget =
      treeDropTarget &&
      ((treeDropTarget.mode === "inside" && isFolder && treeDropTarget.targetKind === "folder" && treeDropTarget.targetId === entry.id) ||
        (treeDropTarget.mode !== "inside" && treeDropTarget.targetKind === entry.kind && treeDropTarget.targetId === entry.id));
    const dropClass = isDropTarget ? `drop-${treeDropTarget.mode}` : "";
    const file = isFile ? files.find((item) => item.id === entry.id) : null;
    const document = isBlocks ? blockDocuments.find((item) => item.id === entry.id) : null;
    const folder = isFolder ? folders.find((item) => item.id === entry.id) : null;
    const NameElement = isFolder ? "span" : "button";

    return (
      <div key={entry.key} className="es-file-tree-node">
        <div className="es-file-tree-row-wrap">
          {isActive && (
            <motion.div
              layoutId="activeFileBg"
              className="es-file-active-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            />
          )}
          <motion.div
            layout
            className={`es-file-item es-file-tree-row ${isActive ? "active" : ""} ${isFolder ? "folder" : ""} ${isDragging ? "dragging" : ""} ${dropClass}`}
            style={{ "--tree-depth": depth }}
            draggable={canDragEntry}
            onDragStart={(event) => handleTreeDragStart(event, entry)}
            onDragOver={(event) => (isFile || isFolder ? handleTreeDragOver(event, entry) : undefined)}
            onDrop={handleTreeDrop}
            onDragEnd={handleTreeDragEnd}
            onClick={() => {
              if (isFolder) {
                toggleFolderExpanded(entry.path);
                return;
              }
              openEditorEntry(entry);
            }}
            whileHover={{ x: 2 }}
          >
            {/* Files get a real button so the keyboard can open them; its click
                bubbles to the row. Folders already have the toggle button. */}
            <NameElement
              className="es-file-name"
              title={entry.path || entry.fullName || entry.name}
              {...(isFolder ? {} : { type: "button" })}
            >
              {isFolder && (
                <button
                  type="button"
                  className="es-folder-toggle"
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleFolderExpanded(entry.path);
                  }}
                  aria-label={isExpanded ? "Collapse folder" : "Expand folder"}
                >
                  {isExpanded ? <FiChevronDown size={13} /> : <FiChevronRight size={13} />}
                </button>
              )}
              {isBlocks ? (
                <FiZap size={13} className="es-file-icon-py" />
              ) : isFolder ? (
                <FiFolder size={14} className="es-folder-icon" />
              ) : (
                <FiFile size={13} className={(entry.fullName || entry.name).endsWith(".py") ? "es-file-icon-py" : "es-file-icon"} />
              )}
              <span className="es-file-label">{entry.name}</span>
            </NameElement>
            <div className="es-file-actions">
              {canEdit && (
                <>
                  {isFolder && entry.id && (
                    <>
                      <button
                        type="button"
                        className="es-file-action"
                        title="New file in this folder"
                        aria-label="New file in this folder"
                        onClick={(event) => {
                          event.stopPropagation();
                          createFile("text", entry.path);
                        }}
                      >
                        <FiFilePlus size={13} />
                      </button>
                      <button
                        type="button"
                        className="es-file-action"
                        title="New folder in this folder"
                        aria-label="New folder in this folder"
                        onClick={(event) => {
                          event.stopPropagation();
                          createFile("folder", entry.path);
                        }}
                      >
                        <FiFolderPlus size={13} />
                      </button>
                    </>
                  )}
                  {(isFile || isBlocks || (isFolder && entry.id)) && (
                    <button
                      type="button"
                      className="es-file-action"
                      title="Rename"
                      aria-label={`Rename ${entry.name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (isBlocks && document) {
                          renameBlockDocument(document);
                        } else if (isFolder && folder) {
                          renameFolder(folder);
                        } else if (file) {
                          renameFile(file);
                        }
                      }}
                    >
                      <FiEdit2 size={13} />
                    </button>
                  )}
                  {(isFile || isBlocks || (isFolder && entry.id)) && (
                    <button
                      type="button"
                      className="es-file-action danger"
                      title="Delete"
                      aria-label={`Delete ${entry.name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (isBlocks) {
                          deleteBlockDocument(entry.id);
                        } else if (isFolder && folder) {
                          deleteFolder(folder);
                        } else {
                          deleteFile(entry.id);
                        }
                      }}
                    >
                      <FiTrash2 size={13} />
                    </button>
                  )}
                </>
              )}
            </div>
            {isActive && <span className="es-file-live-dot" aria-hidden="true" />}
          </motion.div>
        </div>
        {isFolder && isExpanded && entry.children?.length > 0 && (
          <div className="es-folder-children">{entry.children.map((child) => renderEditorTreeEntry(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <div className="es-section es-files-section">
      <div className="es-file-group-header">
        <button
          type="button"
          className={`es-file-group-toggle ${filesCollapsed ? "collapsed" : ""}`}
          onClick={() => setFilesCollapsed((prev) => !prev)}
          aria-expanded={!filesCollapsed}
          aria-label={filesCollapsed ? "Show files" : "Hide files"}
          title={filesCollapsed ? "Show files" : "Hide files"}
        >
          <FiChevronDown size={15} />
        </button>
        <span className="es-file-group-title">Files</span>
        {canEdit && (
          <div className="es-create-file-menu-wrap es-file-create-menu-wrap" ref={createFileMenuRef}>
            <button
              type="button"
              className={`es-icon-btn es-file-create-btn${createFileMenuOpen ? " active" : ""}`}
              onClick={openCreateFileMenu}
              aria-label="New file or folder"
              aria-expanded={createFileMenuOpen}
              title="New file or folder"
            >
              <FiPlus size={14} />
            </button>
            {createFileMenuOpen && (
              <div className="es-create-file-menu" role="menu" aria-label="Create file">
                <button type="button" className="es-create-file-option" onClick={() => createFile("text")}>
                  <FiFile size={13} />
                  <span>Python file</span>
                </button>
                <button type="button" className="es-create-file-option" onClick={() => createFile("folder")}>
                  <FiFolderPlus size={13} />
                  <span>Folder</span>
                </button>
                {isBlocksProject && (
                  <button type="button" className="es-create-file-option" onClick={() => createFile("blocks")}>
                    <FiZap size={13} />
                    <span>Block file</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <AnimatePresence initial={false}>
        {!filesCollapsed && (
          <motion.div
            key="files"
            className="es-file-collapse-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
          >
            <div className="es-file-search-row">
              <div className="es-search-wrap">
                <FiSearch className="es-search-icon" size={13} />
                <input
                  className="es-search-input"
                  placeholder="Search files…"
                  aria-label="Search files"
                  value={fileSearch}
                  onChange={(e) => setFileSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="es-file-list-shell">
              <div
                className={`es-file-list es-file-tree ${treeDropTarget?.targetKind === "root" ? "drop-root" : ""}`}
                onDragOver={handleTreeRootDragOver}
                onDrop={handleTreeDrop}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) {
                    setTreeDropTarget(null);
                  }
                }}
              >
                {editorSkeletonActive ? (
                  <div className="skeleton-stack skeleton-file-tree">
                    {Array.from({ length: 8 }).map((_, index) => (
                      <Skeleton key={index} className="skeleton-file-row" />
                    ))}
                  </div>
                ) : (
                  <>
                    {filteredEditorEntries.map((entry) => renderEditorTreeEntry(entry))}
                    {filteredEditorEntries.length === 0 && (
                      <div className="es-empty">{fileSearch.trim() ? "No files match your search." : "No files yet."}</div>
                    )}
                  </>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
