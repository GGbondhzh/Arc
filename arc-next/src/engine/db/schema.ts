/**
 * Arc Next schema (R0: the trusted-facts core only).
 *
 * "No fact without author confirmation" is enforced here, in the database:
 *   proposal confirmed (bound to its content hash) → commit → entity versions.
 * Facts and commits are append-only. These guards stop bugs and model steps; they
 * do not stop someone who can edit the database file directly.
 */
export const SCHEMA_VERSION = 1;

export const SCHEMA = `
CREATE TABLE books (
  id TEXT PRIMARY KEY, title TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE proposals (
  id TEXT PRIMARY KEY, book_id TEXT NOT NULL REFERENCES books(id),
  base_revision INTEGER NOT NULL CHECK (base_revision >= 0),
  status TEXT NOT NULL CHECK (status IN ('draft','verified','awaiting_author','confirmed','committed','reverted','rejected','stale')),
  content TEXT NOT NULL, content_hash TEXT NOT NULL CHECK (length(content_hash) = 64),
  confirmed_by TEXT, confirmed_hash TEXT
) STRICT;

CREATE TABLE commits (
  id INTEGER PRIMARY KEY, book_id TEXT NOT NULL REFERENCES books(id),
  revision INTEGER NOT NULL, proposal_id TEXT NOT NULL UNIQUE REFERENCES proposals(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (book_id, revision)
) STRICT;

CREATE TABLE entity_versions (
  book_id TEXT NOT NULL REFERENCES books(id), kind TEXT NOT NULL, entity_id TEXT NOT NULL,
  version INTEGER NOT NULL, commit_id INTEGER NOT NULL REFERENCES commits(id),
  body TEXT NOT NULL CHECK (json_valid(body)),
  PRIMARY KEY (book_id, kind, entity_id, version)
) STRICT;

CREATE TRIGGER proposal_starts_as_draft BEFORE INSERT ON proposals
WHEN NEW.status <> 'draft' OR NEW.confirmed_by IS NOT NULL OR NEW.confirmed_hash IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'ARC_PROPOSAL_MUST_START_AS_DRAFT'); END;

CREATE TRIGGER proposal_no_replace BEFORE INSERT ON proposals
WHEN EXISTS (SELECT 1 FROM proposals WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'ARC_PROPOSAL_EXISTS'); END;

CREATE TRIGGER proposal_transition BEFORE UPDATE OF status ON proposals
WHEN NEW.status <> OLD.status AND NOT (
  (OLD.status = 'draft' AND NEW.status IN ('verified','rejected','stale')) OR
  (OLD.status = 'verified' AND NEW.status IN ('awaiting_author','draft','rejected','stale')) OR
  (OLD.status = 'awaiting_author' AND NEW.status IN ('confirmed','draft','rejected','stale')) OR
  (OLD.status = 'confirmed' AND NEW.status = 'committed') OR
  (OLD.status = 'committed' AND NEW.status = 'reverted'))
BEGIN SELECT RAISE(ABORT, 'ARC_ILLEGAL_TRANSITION'); END;

CREATE TRIGGER proposal_confirmation BEFORE UPDATE ON proposals
WHEN NEW.status = 'confirmed' AND (NEW.confirmed_by IS NOT 'author' OR NEW.confirmed_hash IS NOT NEW.content_hash)
BEGIN SELECT RAISE(ABORT, 'ARC_CONFIRMATION_INVALID'); END;

CREATE TRIGGER proposal_committed_needs_commit BEFORE UPDATE OF status ON proposals
WHEN NEW.status = 'committed' AND NOT EXISTS (SELECT 1 FROM commits WHERE proposal_id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'ARC_COMMIT_MISSING'); END;

CREATE TRIGGER proposal_content_frozen BEFORE UPDATE ON proposals
WHEN OLD.status <> 'draft' AND (NEW.content IS NOT OLD.content OR NEW.content_hash IS NOT OLD.content_hash
  OR NEW.base_revision IS NOT OLD.base_revision OR NEW.book_id IS NOT OLD.book_id)
BEGIN SELECT RAISE(ABORT, 'ARC_PROPOSAL_FROZEN'); END;

CREATE TRIGGER proposal_no_delete BEFORE DELETE ON proposals
BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;

CREATE TRIGGER commit_guard BEFORE INSERT ON commits BEGIN
  SELECT RAISE(ABORT, 'ARC_NOT_CONFIRMED') WHERE
    (SELECT status FROM proposals WHERE id = NEW.proposal_id) IS NOT 'confirmed';
  SELECT RAISE(ABORT, 'ARC_WRONG_BOOK') WHERE
    (SELECT book_id FROM proposals WHERE id = NEW.proposal_id) IS NOT NEW.book_id;
  SELECT RAISE(ABORT, 'ARC_PROPOSAL_STALE') WHERE
    (SELECT base_revision FROM proposals WHERE id = NEW.proposal_id)
      IS NOT (SELECT COALESCE(MAX(revision), 0) FROM commits WHERE book_id = NEW.book_id);
  SELECT RAISE(ABORT, 'ARC_REVISION_GAP') WHERE
    NEW.revision <> (SELECT COALESCE(MAX(revision), 0) + 1 FROM commits WHERE book_id = NEW.book_id);
END;

CREATE TRIGGER entity_guard BEFORE INSERT ON entity_versions BEGIN
  SELECT RAISE(ABORT, 'ARC_NOT_CONFIRMED') WHERE
    (SELECT p.status FROM commits c JOIN proposals p ON p.id = c.proposal_id
      WHERE c.id = NEW.commit_id AND c.book_id = NEW.book_id) IS NOT 'confirmed';
  SELECT RAISE(ABORT, 'ARC_VERSION_GAP') WHERE
    NEW.version <> (SELECT COALESCE(MAX(version), 0) + 1 FROM entity_versions
      WHERE book_id = NEW.book_id AND kind = NEW.kind AND entity_id = NEW.entity_id);
END;

CREATE TRIGGER entity_no_update BEFORE UPDATE ON entity_versions BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;
CREATE TRIGGER entity_no_delete BEFORE DELETE ON entity_versions BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;
CREATE TRIGGER commit_no_update BEFORE UPDATE ON commits BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;
CREATE TRIGGER commit_no_delete BEFORE DELETE ON commits BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;
`;
