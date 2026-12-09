import hashlib
import uuid
import secrets
from sqlalchemy import Column, Integer, String, DateTime, ForeignKey, Text, UniqueConstraint, Boolean, Index, LargeBinary, text
from sqlalchemy.orm import relationship
from .clock import utcnow
from .database import Base


PROJECT_PUBLIC_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"
PROJECT_PUBLIC_ID_LETTERS = "abcdefghijklmnopqrstuvwxyz"
PROJECT_PUBLIC_ID_LENGTH = 20
BLOCK_COLLABORATION_PROTOCOL_VERSION = 1


def generate_account_incarnation() -> str:
    return str(uuid.uuid4())


def generate_block_document_epoch() -> str:
    return str(uuid.uuid4())


def hash_block_workspace(workspace_json: str) -> str:
    return hashlib.sha256((workspace_json or "{}").encode("utf-8")).hexdigest()


def generate_project_public_id(length: int = PROJECT_PUBLIC_ID_LENGTH) -> str:
    if length < 2:
        raise ValueError("Project public ID length must be at least 2")
    return secrets.choice(PROJECT_PUBLIC_ID_LETTERS) + "".join(
        secrets.choice(PROJECT_PUBLIC_ID_ALPHABET) for _ in range(length - 1)
    )


class Follow(Base):
    __tablename__ = "follows"

    follower_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    followed_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    __table_args__ = (
        Index("ix_follows_followed_id", "followed_id"),
    )


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True)
    account_incarnation = Column(
        String(36),
        default=generate_account_incarnation,
        unique=True,
        index=True,
        nullable=False,
    )
    username = Column(String, unique=True, index=True, nullable=False)
    email = Column(String, unique=True, index=True, nullable=True)
    email_verified = Column(Boolean, default=False, nullable=False, server_default=text("false"))
    google_sub = Column(String, unique=True, index=True, nullable=True)
    password_hash = Column(String, nullable=False)
    password_set = Column(Boolean, default=True, nullable=False, server_default=text("true"))
    token_version = Column(Integer, default=0, nullable=False, server_default=text("0"))
    created_at = Column(DateTime, default=utcnow, nullable=False)
    display_name = Column(String, default="User", nullable=False, index=True)
    is_admin = Column(Boolean, default=False, nullable=False)
    is_banned = Column(Boolean, default=False, nullable=False, server_default=text("false"))
    
    # Profile fields
    bio = Column(Text, nullable=True)
    description = Column(Text, nullable=True)
    links = Column(Text, nullable=True)
    profile_picture_path = Column(String, nullable=True) # Path to local file

    projects = relationship("Project", back_populates="owner", cascade="all, delete-orphan")
    collaborations = relationship("ProjectCollaborator", back_populates="user", cascade="all, delete-orphan")
    
    # Social relationships
    followers = relationship(
        "User", 
        secondary="follows", 
        primaryjoin=id==Follow.followed_id,
        secondaryjoin=id==Follow.follower_id,
        backref="following"
    )


class UserCredential(Base):
    __tablename__ = "user_credentials"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    credential_id = Column(LargeBinary, nullable=False, unique=True)
    public_key = Column(LargeBinary, nullable=False)
    sign_count = Column(Integer, default=0, nullable=False)
    device_name = Column(String, default="Passkey", nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    user = relationship("User", backref="credentials")


class Project(Base):
    __tablename__ = "projects"

    id = Column(Integer, primary_key=True)
    public_id = Column(String, unique=True, nullable=False, index=True, default=generate_project_public_id)
    name = Column(String, nullable=False, index=True)
    project_type = Column(String, nullable=False, default="normal", server_default=text("'normal'"), index=True)
    editor_mode = Column(String, nullable=False, default="text", server_default=text("'text'"))
    entry_block_document_id = Column(
        Integer,
        ForeignKey("project_block_documents.id", use_alter=True, name="fk_projects_entry_block_document_id"),
        nullable=True,
        index=True,
    )
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)
    is_public = Column(Boolean, default=False, nullable=False, index=True)
    description = Column(Text, nullable=True)
    share_pin = Column(String, unique=True, nullable=True, index=True)


    owner = relationship("User", back_populates="projects")
    files = relationship("ProjectFile", back_populates="project", cascade="all, delete-orphan")
    folders = relationship("ProjectFolder", back_populates="project", cascade="all, delete-orphan")
    block_documents = relationship(
        "ProjectBlockDocument",
        back_populates="project",
        cascade="all, delete-orphan",
        foreign_keys="ProjectBlockDocument.project_id",
    )
    entry_block_document = relationship(
        "ProjectBlockDocument",
        foreign_keys=[entry_block_document_id],
        post_update=True,
    )
    collaborators = relationship("ProjectCollaborator", back_populates="project", cascade="all, delete-orphan")
    tasks = relationship("ProjectTask", back_populates="project", cascade="all, delete-orphan")
    snapshots = relationship("ProjectSnapshot", back_populates="project", cascade="all, delete-orphan")

    __table_args__ = (
        Index("ix_projects_public_name", "is_public", "name"),
        Index("ix_projects_owner_public", "owner_id", "is_public"),
    )


class ProjectFile(Base):
    __tablename__ = "project_files"

    id = Column(Integer, primary_key=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    content = Column(Text, default="", nullable=False)
    sort_order = Column(Integer, default=0, nullable=False, server_default=text("0"))
    rev = Column(Integer, default=0, nullable=False, server_default=text("0"))
    created_at = Column(DateTime, default=utcnow, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    project = relationship("Project", back_populates="files")

    __table_args__ = (UniqueConstraint("project_id", "name", name="uq_project_file_name"),)


class ProjectFolder(Base):
    __tablename__ = "project_folders"

    id = Column(Integer, primary_key=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    path = Column(String, nullable=False)
    sort_order = Column(Integer, default=0, nullable=False, server_default=text("0"))
    created_at = Column(DateTime, default=utcnow, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    project = relationship("Project", back_populates="folders")

    __table_args__ = (
        UniqueConstraint("project_id", "path", name="uq_project_folder_path"),
    )


class ProjectBlockDocument(Base):
    __tablename__ = "project_block_documents"

    id = Column(Integer, primary_key=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    name = Column(String, nullable=False, default="Blocks")
    workspace_json = Column(Text, default="{}", nullable=False)
    workspace_version = Column(Integer, default=1, nullable=False)
    generated_entry_module = Column(String, default="main.py", nullable=False)
    epoch = Column(String(36), default=generate_block_document_epoch, nullable=False, index=True)
    revision = Column(Integer, default=0, nullable=False, server_default=text("0"))
    base_revision = Column(Integer, default=0, nullable=False, server_default=text("0"))
    workspace_hash = Column(String(64), default=lambda: hash_block_workspace("{}"), nullable=False)
    protocol_version = Column(
        Integer,
        default=BLOCK_COLLABORATION_PROTOCOL_VERSION,
        nullable=False,
        server_default=text(str(BLOCK_COLLABORATION_PROTOCOL_VERSION)),
    )
    created_at = Column(DateTime, default=utcnow, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    project = relationship("Project", back_populates="block_documents", foreign_keys=[project_id])
    operations = relationship(
        "ProjectBlockOperation",
        back_populates="document",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ProjectBlockOperation.revision",
    )
    operation_tombstones = relationship(
        "ProjectBlockOperationTombstone",
        back_populates="document",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ProjectBlockOperationTombstone.revision",
    )
    operation_publications = relationship(
        "ProjectBlockOperationPublication",
        back_populates="document",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ProjectBlockOperationPublication.revision",
    )

    __table_args__ = (
        UniqueConstraint("project_id", "name", name="uq_project_block_document_name"),
    )


class ProjectBlockOperation(Base):
    __tablename__ = "project_block_operations"

    id = Column(Integer, primary_key=True)
    document_id = Column(Integer, ForeignKey("project_block_documents.id", ondelete="CASCADE"), nullable=False)
    epoch = Column(String(36), nullable=False)
    revision = Column(Integer, nullable=False)
    user_id = Column(Integer, nullable=False, index=True)
    op_id = Column(String(128), nullable=False)
    events_json = Column(Text, nullable=False)
    result_workspace_json = Column(Text, nullable=False)
    base_hash = Column(String(64), nullable=False)
    result_hash = Column(String(64), nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    document = relationship("ProjectBlockDocument", back_populates="operations")

    __table_args__ = (
        UniqueConstraint("document_id", "epoch", "revision", name="uq_project_block_operation_revision"),
        UniqueConstraint("document_id", "epoch", "user_id", "op_id", name="uq_project_block_operation_op_id"),
        Index("ix_project_block_operations_document_revision", "document_id", "revision"),
        Index("ix_project_block_operations_document_created", "document_id", "created_at"),
    )


class ProjectBlockOperationTombstone(Base):
    __tablename__ = "project_block_operation_tombstones"

    id = Column(Integer, primary_key=True)
    document_id = Column(Integer, ForeignKey("project_block_documents.id", ondelete="CASCADE"), nullable=False)
    epoch = Column(String(36), nullable=False)
    revision = Column(Integer, nullable=False)
    base_revision = Column(Integer, nullable=False)
    user_id = Column(Integer, nullable=False, index=True)
    op_id = Column(String(128), nullable=False)
    payload_hash = Column(String(64), nullable=False)
    base_hash = Column(String(64), nullable=False)
    result_hash = Column(String(64), nullable=False)
    protocol_version = Column(
        Integer,
        default=BLOCK_COLLABORATION_PROTOCOL_VERSION,
        nullable=False,
        server_default=text(str(BLOCK_COLLABORATION_PROTOCOL_VERSION)),
    )
    created_at = Column(DateTime, default=utcnow, nullable=False)

    document = relationship("ProjectBlockDocument", back_populates="operation_tombstones")

    __table_args__ = (
        UniqueConstraint("document_id", "epoch", "revision", name="uq_project_block_tombstone_revision"),
        UniqueConstraint("document_id", "epoch", "user_id", "op_id", name="uq_project_block_tombstone_op_id"),
        Index("ix_project_block_tombstones_document_revision", "document_id", "revision"),
        Index("ix_project_block_tombstones_document_created", "document_id", "created_at"),
    )


class ProjectBlockOperationPublication(Base):
    __tablename__ = "project_block_operation_publications"

    id = Column(Integer, primary_key=True)
    document_id = Column(Integer, ForeignKey("project_block_documents.id", ondelete="CASCADE"), nullable=False)
    epoch = Column(String(36), nullable=False)
    revision = Column(Integer, nullable=False)
    payload_json = Column(Text, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    document = relationship("ProjectBlockDocument", back_populates="operation_publications")

    __table_args__ = (
        UniqueConstraint("document_id", "epoch", "revision", name="uq_project_block_publication_revision"),
        Index("ix_project_block_publications_document_revision", "document_id", "revision"),
        Index("ix_project_block_publications_document_created", "document_id", "created_at"),
    )


class ProjectCollaborator(Base):
    __tablename__ = "project_collaborators"

    id = Column(Integer, primary_key=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    role = Column(String, default="editor", nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    project = relationship("Project", back_populates="collaborators")
    user = relationship("User", back_populates="collaborations")

    __table_args__ = (UniqueConstraint("project_id", "user_id", name="uq_project_collaborator"),)


class ProjectTask(Base):
    __tablename__ = "project_tasks"

    id = Column(Integer, primary_key=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    content = Column(String(240), nullable=False)
    is_done = Column(Boolean, default=False, nullable=False, index=True)
    created_by_user_id = Column(Integer, nullable=False, index=True)
    created_by_name = Column(String, nullable=False)
    assigned_to_user_id = Column(Integer, nullable=True, index=True)
    assigned_to_name = Column(String, nullable=True)
    completed_by_user_id = Column(Integer, nullable=True, index=True)
    completed_by_name = Column(String, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    project = relationship("Project", back_populates="tasks")

    __table_args__ = (
        Index("ix_project_tasks_project_created", "project_id", "created_at"),
        Index("ix_project_tasks_project_done", "project_id", "is_done"),
    )


class ProjectSnapshot(Base):
    __tablename__ = "project_snapshots"

    id = Column(Integer, primary_key=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    created_by_user_id = Column(Integer, nullable=False, index=True)
    created_by_name = Column(String, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False, index=True)

    project = relationship("Project", back_populates="snapshots")
    files = relationship("ProjectSnapshotFile", back_populates="snapshot", cascade="all, delete-orphan")
    block_documents = relationship(
        "ProjectSnapshotBlockDocument",
        back_populates="snapshot",
        cascade="all, delete-orphan",
    )

    __table_args__ = (
        Index("ix_project_snapshots_project_created", "project_id", "created_at"),
    )


class ProjectSnapshotFile(Base):
    __tablename__ = "project_snapshot_files"

    id = Column(Integer, primary_key=True)
    snapshot_id = Column(Integer, ForeignKey("project_snapshots.id"), nullable=False, index=True)
    file_name = Column(String, nullable=False)
    content = Column(Text, default="", nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    snapshot = relationship("ProjectSnapshot", back_populates="files")

    __table_args__ = (
        UniqueConstraint("snapshot_id", "file_name", name="uq_snapshot_file_name"),
    )


class ProjectSnapshotBlockDocument(Base):
    __tablename__ = "project_snapshot_block_documents"

    id = Column(Integer, primary_key=True)
    snapshot_id = Column(Integer, ForeignKey("project_snapshots.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    workspace_json = Column(Text, default="{}", nullable=False)
    workspace_version = Column(Integer, default=1, nullable=False)
    generated_entry_module = Column(String, default="main.py", nullable=False)
    is_entry = Column(Boolean, default=False, nullable=False, server_default=text("false"))
    created_at = Column(DateTime, default=utcnow, nullable=False)

    snapshot = relationship("ProjectSnapshot", back_populates="block_documents")

    __table_args__ = (
        UniqueConstraint("snapshot_id", "name", name="uq_snapshot_block_document_name"),
    )


class Block(Base):
    __tablename__ = "blocks"

    blocker_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    blocked_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    __table_args__ = (
        Index("ix_blocks_blocked_id", "blocked_id"),
    )


class Conversation(Base):
    __tablename__ = "conversations"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_a_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    user_b_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    pair_key = Column(String, nullable=False, unique=True, index=True)
    requester_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    status = Column(String, nullable=False, default="pending")
    created_at = Column(DateTime, default=utcnow, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)
    last_message_at = Column(DateTime, nullable=True)
    last_message_preview = Column(String, nullable=True)

    messages = relationship("Message", back_populates="conversation", cascade="all, delete-orphan")

    __table_args__ = (
        Index("ix_conversations_last_message_at", "last_message_at"),
    )


class Message(Base):
    __tablename__ = "messages"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    conversation_id = Column(String, ForeignKey("conversations.id"), nullable=False, index=True)
    sender_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    body = Column(Text, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    delivered_at = Column(DateTime, nullable=True)
    read_at = Column(DateTime, nullable=True)
    client_message_id = Column(String, nullable=True)

    conversation = relationship("Conversation", back_populates="messages")

    __table_args__ = (
        Index("ix_messages_conversation_created_at", "conversation_id", "created_at"),
    )


class Presence(Base):
    __tablename__ = "presence"

    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    last_seen_at = Column(DateTime, default=utcnow, nullable=False)
    status = Column(String, default="offline", nullable=False)


# --- Analytics ---
# Raw IP addresses are never stored: requests are resolved to a country code and
# the address is dropped. See client/src/pages/Privacy.jsx for the public list.


class AnalyticsState(Base):
    """One row: when this deployment started collecting analytics."""

    __tablename__ = "analytics_state"

    id = Column(Integer, primary_key=True)
    collection_started_at = Column(DateTime, default=utcnow, nullable=False)


class AnalyticsVisit(Base):
    """A logged-out browsing session, and the signup it led to, if any."""

    __tablename__ = "analytics_visits"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    started_at = Column(DateTime, default=utcnow, nullable=False, index=True)
    landing_path = Column(String(64), nullable=False)
    referrer_domain = Column(String(128), nullable=True)
    utm_source = Column(String(64), nullable=True)
    utm_medium = Column(String(64), nullable=True)
    utm_campaign = Column(String(64), nullable=True)
    invite_project_id = Column(Integer, nullable=True)
    referrer_user_id = Column(Integer, nullable=True)
    country = Column(String(2), nullable=True)
    country_source = Column(String(16), nullable=True)
    timezone = Column(String(64), nullable=True)
    locale = Column(String(16), nullable=True)
    device = Column(String(16), nullable=True)
    browser = Column(String(16), nullable=True)
    os = Column(String(16), nullable=True)
    platform = Column(String(16), nullable=True)
    register_viewed_at = Column(DateTime, nullable=True)
    user_id = Column(Integer, nullable=True, index=True)
    converted_at = Column(DateTime, nullable=True)


class UserAcquisition(Base):
    """How and where a user signed up, plus their onboarding survey answers."""

    __tablename__ = "user_acquisition"

    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    method = Column(String(16), nullable=True)
    platform = Column(String(16), nullable=True)
    country = Column(String(2), nullable=True, index=True)
    country_source = Column(String(16), nullable=True)
    timezone = Column(String(64), nullable=True)
    locale = Column(String(16), nullable=True)
    device = Column(String(16), nullable=True)
    browser = Column(String(16), nullable=True)
    os = Column(String(16), nullable=True)
    first_visit_at = Column(DateTime, nullable=True)
    landing_path = Column(String(64), nullable=True)
    referrer_domain = Column(String(128), nullable=True)
    utm_source = Column(String(64), nullable=True)
    utm_medium = Column(String(64), nullable=True)
    utm_campaign = Column(String(64), nullable=True)
    channel = Column(String(24), nullable=True, index=True)
    invite_project_id = Column(Integer, nullable=True)
    referred_by_user_id = Column(Integer, nullable=True, index=True)
    heard_from = Column(String(32), nullable=True)
    heard_from_other = Column(String(120), nullable=True)
    role = Column(String(32), nullable=True)
    survey_answered_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False, index=True)


class UserActivity(Base):
    """One row per user per active UTC hour: the basis of DAU/WAU/MAU and retention."""

    __tablename__ = "user_activity"

    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    day = Column(DateTime, primary_key=True)
    hour = Column(Integer, primary_key=True)
    country = Column(String(2), nullable=True)
    platform = Column(String(16), nullable=True)
    device = Column(String(16), nullable=True)
    browser = Column(String(16), nullable=True)
    os = Column(String(16), nullable=True)

    __table_args__ = (
        Index("ix_user_activity_day", "day"),
    )


class AnalyticsEvent(Base):
    __tablename__ = "analytics_events"

    id = Column(Integer, primary_key=True)
    name = Column(String(40), nullable=False)
    user_id = Column(Integer, nullable=True, index=True)
    project_id = Column(Integer, nullable=True, index=True)
    country = Column(String(2), nullable=True)
    props = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    __table_args__ = (
        Index("ix_analytics_events_name_created", "name", "created_at"),
    )


class AnalyticsDailyPeak(Base):
    __tablename__ = "analytics_daily_peaks"

    day = Column(DateTime, primary_key=True)
    online_users = Column(Integer, default=0, nullable=False)
    editing_users = Column(Integer, default=0, nullable=False)
    open_projects = Column(Integer, default=0, nullable=False)
