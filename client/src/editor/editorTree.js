// Subsequence fuzzy match for the Cmd/Ctrl+K file switcher.
// Returns a score (higher is better) or -1 when the query is not a subsequence.
export const fuzzyFileScore = (text, query) => {
  if (!query) return 0;
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  let cursor = 0;
  let score = 0;
  let prevMatch = -2;
  for (const char of needle) {
    const found = haystack.indexOf(char, cursor);
    if (found === -1) return -1;
    score += found === prevMatch + 1 ? 4 : 1; // reward consecutive matches
    if (found === 0 || /[\/_\-. ]/.test(haystack[found - 1])) score += 6; // reward word boundaries
    prevMatch = found;
    cursor = found + 1;
  }
  return score - haystack.length * 0.01; // gently prefer shorter names
};

export const TREE_ROOT = "";

export const normalizeTreePath = (path) =>
  String(path || "")
    .replace(/\\/g, "/")
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean)
    .join("/");

export const treeParentPath = (path) => {
  const normalized = normalizeTreePath(path);
  const index = normalized.lastIndexOf("/");
  return index === -1 ? TREE_ROOT : normalized.slice(0, index);
};

export const treeBaseName = (path) => {
  const normalized = normalizeTreePath(path);
  const index = normalized.lastIndexOf("/");
  return index === -1 ? normalized : normalized.slice(index + 1);
};

const compareTreeEntries = (left, right) => {
  const leftOrder = Number.isFinite(Number(left.sortOrder)) ? Number(left.sortOrder) : 0;
  const rightOrder = Number.isFinite(Number(right.sortOrder)) ? Number(right.sortOrder) : 0;
  if (leftOrder !== rightOrder) return leftOrder - rightOrder;
  const rank = { blocks: 0, folder: 1, file: 2 };
  const leftRank = rank[left.kind] ?? 99;
  const rightRank = rank[right.kind] ?? 99;
  if (leftRank !== rightRank) return leftRank - rightRank;
  return String(left.name || "").localeCompare(String(right.name || ""), undefined, { sensitivity: "base" });
};

const createFolderNode = ({ id = null, path, sortOrder = 0, explicit = false }) => ({
  kind: "folder",
  id,
  key: id ? `folder-${id}` : `folder-implicit-${path}`,
  path,
  parentPath: treeParentPath(path),
  name: treeBaseName(path),
  sortOrder,
  explicit,
  children: [],
});

export const buildEditorTree = ({ files, folders, blockDocuments, query }) => {
  const folderByPath = new Map();
  const entriesByParent = new Map();
  const root = { kind: "root", path: TREE_ROOT, children: [] };

  const addChild = (parentPath, node) => {
    const key = parentPath || TREE_ROOT;
    const siblings = entriesByParent.get(key) || [];
    if (!siblings.some((entry) => entry.key === node.key)) {
      siblings.push(node);
      entriesByParent.set(key, siblings);
    }
  };

  const ensureFolder = (path, explicitFolder = null) => {
    const normalized = normalizeTreePath(path);
    if (!normalized) return root;
    const existing = folderByPath.get(normalized);
    if (existing) {
      if (explicitFolder) {
        existing.id = explicitFolder.id;
        existing.key = `folder-${explicitFolder.id}`;
        existing.sortOrder = explicitFolder.sort_order ?? explicitFolder.sortOrder ?? existing.sortOrder;
        existing.explicit = true;
      }
      return existing;
    }

    const parentPath = treeParentPath(normalized);
    const parentNode = ensureFolder(parentPath);
    const node = createFolderNode({
      id: explicitFolder?.id ?? null,
      path: normalized,
      sortOrder: explicitFolder?.sort_order ?? explicitFolder?.sortOrder ?? 0,
      explicit: Boolean(explicitFolder),
    });
    folderByPath.set(normalized, node);
    parentNode.children.push(node);
    addChild(parentPath, node);
    return node;
  };

  (folders || []).forEach((folder) => ensureFolder(folder.path, folder));

  (blockDocuments || []).forEach((document, index) => {
    const node = {
      kind: "blocks",
      id: document.id,
      key: `blocks-${document.id}`,
      name: document.name,
      generatedEntryModule: document.generated_entry_module || "main.py",
      sortOrder: -100000 + index,
      parentPath: TREE_ROOT,
    };
    root.children.push(node);
  });

  (files || []).forEach((file) => {
    const filePath = normalizeTreePath(file.name);
    const parentPath = treeParentPath(filePath);
    const parentNode = ensureFolder(parentPath);
    const node = {
      kind: "file",
      id: file.id,
      key: `file-${file.id}`,
      name: treeBaseName(filePath),
      path: filePath,
      fullName: file.name,
      parentPath,
      sortOrder: file.sort_order ?? file.sortOrder ?? 0,
    };
    parentNode.children.push(node);
    addChild(parentPath, node);
  });

  const sortNode = (node) => {
    node.children?.sort(compareTreeEntries);
    node.children?.forEach(sortNode);
  };
  sortNode(root);
  entriesByParent.forEach((siblings) => siblings.sort(compareTreeEntries));

  const normalizedQuery = String(query || "").trim().toLowerCase();
  const filterNode = (node) => {
    if (!normalizedQuery) return node;
    if (node.kind === "file" || node.kind === "blocks") {
      return String(node.fullName || node.name || "").toLowerCase().includes(normalizedQuery) ? node : null;
    }
    if (node.kind === "folder") {
      const nextChildren = (node.children || []).map(filterNode).filter(Boolean);
      const selfMatches = node.path.toLowerCase().includes(normalizedQuery);
      if (!selfMatches && nextChildren.length === 0) return null;
      return { ...node, children: nextChildren };
    }
    return {
      ...node,
      children: (node.children || []).map(filterNode).filter(Boolean),
    };
  };

  return {
    root: filterNode(root),
    entriesByParent,
  };
};

export const upsertById = (items, nextItem) => {
  if (!nextItem || typeof nextItem.id !== "number") return items;
  const index = items.findIndex((item) => item.id === nextItem.id);
  if (index === -1) return [...items, nextItem];
  return items.map((item) => (item.id === nextItem.id ? nextItem : item));
};
