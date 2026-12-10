import { resolveHostedAssetUrl } from "./hostedAssets";

// Profiles live only at /users/@username; numeric ids aren't public URLs.
export const toProfilePath = (user) => {
  const handle = user?.username?.trim();
  return handle ? `/users/@${handle}` : null;
};

// "@name" from the URL → the user's id, or null when there's no such user.
export const resolveProfileId = async (identifier, api) => {
  if (!identifier?.startsWith("@")) return null;
  const username = identifier.slice(1).trim();
  if (!username) return null;

  try {
    const res = await api.get(`/users/by-username/${encodeURIComponent(username)}`);
    return res.data.id;
  } catch (error) {
    if (error?.response?.status === 404) return null;
    throw error;
  }
};

// Uploaded pictures are stored as server-relative paths; Google ones are absolute.
// The desktop app loads both through its local asset proxy.
export const avatarUrl = (path) => resolveHostedAssetUrl(path);
