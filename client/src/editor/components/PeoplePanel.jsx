import { useMemo } from "react";
import { Link } from "react-router-dom";
import { FiWifi, FiX, FiZap } from "react-icons/fi";
import { avatarUrl, toProfilePath } from "../../utils/profileLinks";

export function SidebarAvatar({ person, className = "es-presence-avatar" }) {
  const name = person?.name || "User";
  if (person?.avatar) {
    return (
      <img
        src={avatarUrl(person.avatar)}
        className={className}
        alt=""
      />
    );
  }
  return (
    <span className={`${className} fallback`} style={{ background: person?.color || "var(--primary)" }} aria-hidden="true">
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

// Everyone with access to the project (owner and collaborators) plus anyone viewing
// it right now, in one list: who they are, whether they're here, and where.
export default function PeoplePanel({ project, workspace, remoteHub, user, isBlocksProject, files, blockDocuments, canManage, onRemoveCollaborator }) {
  const { presence } = workspace;
  const {
    remoteHubSession,
    remoteHubHost,
    isRemoteHubHost,
    hasRemoteHubGuestAccess,
    remoteHubRequestPending,
    requestRemoteHubAccess,
    revokeRemoteHubAccess,
  } = remoteHub;

  const fileNames = useMemo(() => new Map(files.map((file) => [file.id, file.name])), [files]);
  const blockNames = useMemo(() => new Map(blockDocuments.map((document) => [document.id, document.name])), [blockDocuments]);

  const people = useMemo(() => {
    const byId = new Map();
    const add = (id, fields) => byId.set(id, { ...byId.get(id), user_id: id, ...fields });
    if (project?.owner_id) {
      add(project.owner_id, { name: project.owner_name, username: project.owner_username, role: "Owner" });
    }
    (project?.collaborators || []).forEach((collaborator) => {
      add(collaborator.user_id, {
        name: collaborator.display_name || collaborator.username,
        username: collaborator.username,
        role: "Editor",
      });
    });
    (presence || []).forEach((person) => {
      const known = byId.get(person.user_id);
      add(person.user_id, { ...person, name: known?.name || person.name, role: known?.role || "Viewer", online: true });
    });
    return [...byId.values()].sort((a, b) => Number(Boolean(b.online)) - Number(Boolean(a.online)));
  }, [project, presence]);

  const locationOf = (person) => {
    if (!person.online) return "Offline";
    if (Number.isInteger(person.block_presence?.documentId)) {
      return `Editing ${blockNames.get(person.block_presence.documentId) || "a block file"}`;
    }
    if (typeof person.cursor?.fileId === "number") {
      return `Editing ${fileNames.get(person.cursor.fileId) || "a file"}`;
    }
    return "Here now";
  };

  return (
    <section className="es-people" aria-labelledby="es-people-title">
      <h2 id="es-people-title" className="es-people-title">People</h2>
      <ul className="es-people-list">
        {people.map((person) => {
          const isMe = person.user_id === user?.id;
          const isHubHost = remoteHubHost?.userId === person.user_id;
          const usesSharedHub = (remoteHubSession?.guests || []).some((entry) => entry.userId === person.user_id);
          const profilePath = toProfilePath(person);
          const canRemove = canManage && person.role === "Editor" && !isMe;
          return (
            <li key={person.user_id} className={`es-person ${person.online ? "online" : "offline"}`}>
              <span className="es-person-avatar-wrap">
                <SidebarAvatar person={person} className="es-person-avatar" />
                {person.online && <span className="es-person-dot" aria-hidden="true" />}
              </span>
              <span className="es-person-main">
                <span className="es-person-name">
                  {profilePath ? <Link to={profilePath}>{person.name}</Link> : person.name}
                  {isMe && <span className="es-person-you"> (you)</span>}
                </span>
                <span className="es-person-meta" title={locationOf(person)}>
                  {person.role} · {locationOf(person)}
                </span>
                {isBlocksProject && isHubHost && (
                  <span className="es-person-hub">
                    <FiWifi size={11} /> {isMe ? "Sharing" : "Connected to"} {remoteHubHost?.deviceName || "a hub"}
                  </span>
                )}
                {isBlocksProject && usesSharedHub && !isHubHost && (
                  <span className="es-person-hub">
                    <FiZap size={11} /> Using the shared hub
                  </span>
                )}
              </span>
              <span className="es-person-actions">
                {isBlocksProject && isHubHost && !isMe && !hasRemoteHubGuestAccess && !isRemoteHubHost && (
                  remoteHubRequestPending ? (
                    <span className="es-person-note">Request sent</span>
                  ) : (
                    <button type="button" className="es-person-action" onClick={requestRemoteHubAccess}>
                      Ask to use hub
                    </button>
                  )
                )}
                {isBlocksProject && isRemoteHubHost && usesSharedHub && !isMe && (
                  <button type="button" className="es-person-action" onClick={() => revokeRemoteHubAccess(person.user_id)}>
                    Remove hub access
                  </button>
                )}
                {canRemove && (
                  <button
                    type="button"
                    className="es-icon-btn es-person-remove"
                    onClick={() => onRemoveCollaborator(person.user_id, person.name)}
                    aria-label={`Remove ${person.name} from the project`}
                    title="Remove from project"
                  >
                    <FiX size={14} />
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
