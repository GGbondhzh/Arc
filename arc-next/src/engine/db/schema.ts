/**
 * Arc Next schema.
 *
 * "No fact without author confirmation" is enforced here, in the database:
 *   proposal confirmed (bound to its content hash) → commit → entity versions / chapter text.
 * Facts, commits and chapter text are append-only; an undo is another confirmed commit.
 * These guards stop bugs and model steps. They do not stop someone editing the file directly.
 *
 * Deleted entity = a version whose body is JSON null. Deleted chapter = a revision with NULL text.
 */
export const SCHEMA_VERSION = 2;
const NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))";

export const SCHEMA = `
CREATE TABLE books (
  id TEXT PRIMARY KEY, title TEXT NOT NULL CHECK (length(trim(title)) > 0), created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;

CREATE TABLE proposals (
  seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, book_id TEXT NOT NULL REFERENCES books(id),
  kind TEXT NOT NULL CHECK (kind IN ('change','undo')), source TEXT NOT NULL CHECK (source IN ('author','model')),
  undoes TEXT UNIQUE REFERENCES proposals(id), base_revision INTEGER NOT NULL CHECK (base_revision >= 0),
  status TEXT NOT NULL CHECK (status IN ('draft','verified','awaiting_author','confirmed','committed','reverted','rejected','stale')),
  content TEXT NOT NULL CHECK (json_valid(content)), content_hash TEXT NOT NULL CHECK (length(content_hash) = 64),
  confirmed_by TEXT, confirmed_hash TEXT, reason TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}, decided_at TEXT,
  CHECK ((kind = 'undo') = (undoes IS NOT NULL))
) STRICT;
CREATE INDEX proposals_by_book ON proposals (book_id, status);

CREATE TABLE commits (
  id INTEGER PRIMARY KEY, book_id TEXT NOT NULL REFERENCES books(id),
  revision INTEGER NOT NULL, proposal_id TEXT NOT NULL UNIQUE REFERENCES proposals(id),
  created_at TEXT NOT NULL DEFAULT ${NOW}, UNIQUE (book_id, revision)
) STRICT;

CREATE TABLE entity_versions (
  book_id TEXT NOT NULL REFERENCES books(id), kind TEXT NOT NULL, entity_id TEXT NOT NULL,
  version INTEGER NOT NULL, commit_id INTEGER NOT NULL REFERENCES commits(id),
  body TEXT NOT NULL CHECK (json_valid(body)),
  PRIMARY KEY (book_id, kind, entity_id, version)
) STRICT;
CREATE INDEX entity_versions_by_commit ON entity_versions (commit_id);

CREATE TABLE chapter_revisions (
  book_id TEXT NOT NULL REFERENCES books(id), number INTEGER NOT NULL CHECK (number > 0), rev INTEGER NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('proposal','author','undo')), commit_id INTEGER REFERENCES commits(id),
  title TEXT NOT NULL, text TEXT, created_at TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (book_id, number, rev),
  CHECK ((origin = 'author') = (commit_id IS NULL)), CHECK (text IS NOT NULL OR origin = 'undo')
) STRICT;

-- Cross-book author memory, deliberately unrelated to any book's facts.
CREATE TABLE preferences (
  id INTEGER PRIMARY KEY, topic TEXT NOT NULL, rule TEXT NOT NULL CHECK (json_valid(rule)),
  status TEXT NOT NULL CHECK (status IN ('candidate','confirmed','rejected','superseded')),
  source TEXT NOT NULL CHECK (source IN ('author','edits','model')), evidence TEXT NOT NULL,
  confirmed_by TEXT, supersedes INTEGER REFERENCES preferences(id), created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE UNIQUE INDEX one_confirmed_preference_per_topic ON preferences (topic) WHERE status = 'confirmed';

CREATE TRIGGER proposal_starts_as_draft BEFORE INSERT ON proposals BEGIN
  SELECT RAISE(ABORT, 'ARC_PROPOSAL_EXISTS') WHERE EXISTS (SELECT 1 FROM proposals WHERE id = NEW.id OR seq = NEW.seq OR (undoes IS NOT NULL AND undoes = NEW.undoes));
  SELECT RAISE(ABORT, 'ARC_PROPOSAL_MUST_START_AS_DRAFT') WHERE NEW.status <> 'draft' OR NEW.confirmed_by IS NOT NULL OR NEW.confirmed_hash IS NOT NULL;
END;

CREATE TRIGGER proposal_transition BEFORE UPDATE OF status ON proposals
WHEN NEW.status <> OLD.status AND NOT (
  (OLD.status = 'draft' AND NEW.status IN ('verified','rejected','stale')) OR
  (OLD.status = 'verified' AND NEW.status IN ('awaiting_author','draft','rejected','stale')) OR
  (OLD.status = 'awaiting_author' AND NEW.status IN ('confirmed','draft','rejected','stale')) OR
  (OLD.status = 'confirmed' AND NEW.status = 'committed') OR
  (OLD.status = 'committed' AND NEW.status = 'reverted'))
BEGIN SELECT RAISE(ABORT, 'ARC_ILLEGAL_TRANSITION'); END;

CREATE TRIGGER proposal_confirmation BEFORE UPDATE ON proposals
WHEN NEW.status IN ('confirmed','committed','reverted') AND (NEW.confirmed_by IS NOT 'author' OR NEW.confirmed_hash IS NOT NEW.content_hash)
BEGIN SELECT RAISE(ABORT, 'ARC_CONFIRMATION_INVALID'); END;

CREATE TRIGGER proposal_committed_needs_commit BEFORE UPDATE OF status ON proposals
WHEN NEW.status = 'committed' AND NOT EXISTS (SELECT 1 FROM commits WHERE proposal_id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'ARC_COMMIT_MISSING'); END;

CREATE TRIGGER proposal_reverted_needs_undo BEFORE UPDATE OF status ON proposals
WHEN NEW.status = 'reverted' AND NOT EXISTS (SELECT 1 FROM proposals p JOIN commits c ON c.proposal_id = p.id WHERE p.undoes = NEW.id)
BEGIN SELECT RAISE(ABORT, 'ARC_UNDO_MISSING'); END;

CREATE TRIGGER proposal_content_frozen BEFORE UPDATE ON proposals
WHEN NEW.id IS NOT OLD.id OR NEW.book_id IS NOT OLD.book_id OR NEW.kind IS NOT OLD.kind OR NEW.source IS NOT OLD.source
  OR NEW.undoes IS NOT OLD.undoes OR NEW.base_revision IS NOT OLD.base_revision
  OR (OLD.status <> 'draft' AND (NEW.content IS NOT OLD.content OR NEW.content_hash IS NOT OLD.content_hash))
BEGIN SELECT RAISE(ABORT, 'ARC_PROPOSAL_FROZEN'); END;

CREATE TRIGGER commit_guard BEFORE INSERT ON commits BEGIN
  SELECT RAISE(ABORT, 'ARC_NOT_CONFIRMED') WHERE (SELECT status FROM proposals WHERE id = NEW.proposal_id) IS NOT 'confirmed';
  SELECT RAISE(ABORT, 'ARC_WRONG_BOOK') WHERE (SELECT book_id FROM proposals WHERE id = NEW.proposal_id) IS NOT NEW.book_id;
  SELECT RAISE(ABORT, 'ARC_PROPOSAL_STALE') WHERE
    (SELECT base_revision FROM proposals WHERE id = NEW.proposal_id) IS NOT (SELECT COALESCE(MAX(revision), 0) FROM commits WHERE book_id = NEW.book_id);
  SELECT RAISE(ABORT, 'ARC_REVISION_GAP') WHERE NEW.revision <> (SELECT COALESCE(MAX(revision), 0) + 1 FROM commits WHERE book_id = NEW.book_id);
END;

CREATE TRIGGER entity_guard BEFORE INSERT ON entity_versions BEGIN
  SELECT RAISE(ABORT, 'ARC_NOT_CONFIRMED') WHERE
    (SELECT p.status FROM commits c JOIN proposals p ON p.id = c.proposal_id WHERE c.id = NEW.commit_id AND c.book_id = NEW.book_id) IS NOT 'confirmed';
  SELECT RAISE(ABORT, 'ARC_VERSION_GAP') WHERE
    NEW.version <> (SELECT COALESCE(MAX(version), 0) + 1 FROM entity_versions WHERE book_id = NEW.book_id AND kind = NEW.kind AND entity_id = NEW.entity_id);
END;

CREATE TRIGGER chapter_guard BEFORE INSERT ON chapter_revisions BEGIN
  SELECT RAISE(ABORT, 'ARC_NOT_CONFIRMED') WHERE NEW.origin <> 'author' AND
    (SELECT p.status || ':' || p.kind FROM commits c JOIN proposals p ON p.id = c.proposal_id WHERE c.id = NEW.commit_id AND c.book_id = NEW.book_id)
      IS NOT ('confirmed:' || CASE NEW.origin WHEN 'undo' THEN 'undo' ELSE 'change' END);
  -- Any author edit made after the commit being undone blocks it, even if later commits sit in between.
  SELECT RAISE(ABORT, 'ARC_HUMAN_EDITED') WHERE NEW.origin = 'undo' AND EXISTS (
    SELECT 1 FROM chapter_revisions WHERE book_id = NEW.book_id AND number = NEW.number AND origin = 'author' AND rev > COALESCE(
      (SELECT r.rev FROM commits u JOIN proposals up ON up.id = u.proposal_id JOIN commits t ON t.proposal_id = up.undoes
        JOIN chapter_revisions r ON r.commit_id = t.id AND r.number = NEW.number WHERE u.id = NEW.commit_id), 0));
  SELECT RAISE(ABORT, 'ARC_CHAPTER_MISSING') WHERE NEW.origin = 'author' AND
    (SELECT text FROM chapter_revisions WHERE book_id = NEW.book_id AND number = NEW.number ORDER BY rev DESC LIMIT 1) IS NULL;
  SELECT RAISE(ABORT, 'ARC_VERSION_GAP') WHERE
    NEW.rev <> (SELECT COALESCE(MAX(rev), 0) + 1 FROM chapter_revisions WHERE book_id = NEW.book_id AND number = NEW.number);
END;

CREATE TRIGGER preference_insert BEFORE INSERT ON preferences BEGIN
  SELECT RAISE(ABORT, 'ARC_PREFERENCE_EXISTS') WHERE EXISTS (SELECT 1 FROM preferences WHERE id = NEW.id);
  SELECT RAISE(ABORT, 'ARC_PREFERENCE_MUST_START_AS_CANDIDATE') WHERE NEW.status <> 'candidate' OR NEW.confirmed_by IS NOT NULL;
END;
CREATE TRIGGER preference_update BEFORE UPDATE ON preferences BEGIN
  SELECT RAISE(ABORT, 'ARC_PREFERENCE_FROZEN') WHERE NEW.id IS NOT OLD.id OR NEW.topic IS NOT OLD.topic OR NEW.rule IS NOT OLD.rule OR NEW.source IS NOT OLD.source OR NEW.evidence IS NOT OLD.evidence;
  SELECT RAISE(ABORT, 'ARC_ILLEGAL_TRANSITION') WHERE NEW.status <> OLD.status AND NOT (
    (OLD.status = 'candidate' AND NEW.status IN ('confirmed','rejected')) OR (OLD.status = 'confirmed' AND NEW.status = 'superseded'));
  SELECT RAISE(ABORT, 'ARC_CONFIRMATION_INVALID') WHERE NEW.status = 'confirmed' AND NEW.confirmed_by IS NOT 'author';
END;

${["proposals", "commits", "entity_versions", "chapter_revisions", "preferences", "books"].map((t) =>
  `CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t} BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;`).join("\n")}
${["commits", "entity_versions", "chapter_revisions"].map((t) =>
  `CREATE TRIGGER ${t}_no_update BEFORE UPDATE ON ${t} BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;`).join("\n")}

CREATE VIEW current_entities AS
  SELECT e.book_id, e.kind, e.entity_id, e.version, c.revision, e.body FROM entity_versions e JOIN commits c ON c.id = e.commit_id
  WHERE e.version = (SELECT MAX(version) FROM entity_versions x WHERE x.book_id = e.book_id AND x.kind = e.kind AND x.entity_id = e.entity_id)
    AND e.body <> 'null';
CREATE VIEW current_chapters AS
  SELECT * FROM chapter_revisions c WHERE text IS NOT NULL
    AND rev = (SELECT MAX(rev) FROM chapter_revisions x WHERE x.book_id = c.book_id AND x.number = c.number);
`;
