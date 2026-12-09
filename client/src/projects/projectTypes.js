export const PROJECT_TYPE_NORMAL = "normal";
export const PROJECT_TYPE_PYBRICKS = "pybricks";
export const PROJECT_TYPE_SPIKE = "spike";
export const LOCAL_PROJECT_KIND_OFFLINE_COPY = "offline-copy";

export const isPybricksProject = (project) => project?.project_type === PROJECT_TYPE_PYBRICKS;
export const isSpikeProject = (project) => project?.project_type === PROJECT_TYPE_SPIKE;
export const isOfflineCopyProject = (project) =>
  project?.local_project_kind === LOCAL_PROJECT_KIND_OFFLINE_COPY || project?.origin?.kind === "hosted-cache";
export const projectSupportsBlocks = (project) => isPybricksProject(project) || isSpikeProject(project);

// The names and one-line descriptions people see for each project type.
export const PROJECT_TYPE_INFO = Object.freeze({
  [PROJECT_TYPE_NORMAL]: { label: "Python", description: "Write and run Python in your browser." },
  [PROJECT_TYPE_PYBRICKS]: { label: "Pybricks", description: "Program LEGO hubs running Pybricks, with blocks or Python." },
  [PROJECT_TYPE_SPIKE]: { label: "SPIKE", description: "Program LEGO SPIKE Prime and Essential hubs, with blocks or Python." },
});
