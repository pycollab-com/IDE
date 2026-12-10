// The first line that has any text in it, e.g. for one-line previews of a multi-line description.
export const firstLine = (text) => (text || "").split(/\r?\n/).find((line) => line.trim())?.trim() || "";
