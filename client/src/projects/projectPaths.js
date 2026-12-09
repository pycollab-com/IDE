// Project pages live at /projects/<public id>: 20 lowercase letters/digits, starting with a
// letter (server/models.py generate_project_public_id). Numeric ids are internal only.
export const PROJECT_PUBLIC_ID_PATTERN = /^[a-z][a-z0-9]{19}$/;

export const isProjectPublicId = (value) => PROJECT_PUBLIC_ID_PATTERN.test(value || "");

export const getProjectRouteId = (project) => project?.public_id || "";

export const toProjectPath = (project) => `/projects/${getProjectRouteId(project)}`;
