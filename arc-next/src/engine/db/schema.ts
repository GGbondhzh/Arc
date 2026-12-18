import { DEFAULT_TUNING } from "../../shared/domain.ts";
export const SCHEMA_VERSION = 9;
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

export const SCHEMA_V3 = `
CREATE TABLE jobs (
  seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, book_id TEXT NOT NULL REFERENCES books(id),
  kind TEXT NOT NULL CHECK (kind IN ('foundation','chapter')), chapter INTEGER, spec TEXT NOT NULL CHECK (json_valid(spec)),
  status TEXT NOT NULL CHECK (status IN ('running','interrupted','failed','ready','cancelled')),
  epoch INTEGER NOT NULL DEFAULT 1, error_code TEXT, error TEXT, proposal_id TEXT REFERENCES proposals(id),
  created_at TEXT NOT NULL DEFAULT ${NOW}, updated_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK ((kind = 'chapter') = (chapter IS NOT NULL)), CHECK ((status = 'ready') = (proposal_id IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX one_unfinished_job_per_book ON jobs (book_id) WHERE status IN ('running','interrupted','failed');

CREATE TABLE job_steps (
  id INTEGER PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), name TEXT NOT NULL, round INTEGER NOT NULL, input_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','done','failed','interrupted','outcome_unknown')),
  output TEXT CHECK (output IS NULL OR json_valid(output)), error TEXT, started_at TEXT NOT NULL DEFAULT ${NOW}, ended_at TEXT,
  CHECK ((status = 'done') = (output IS NOT NULL))
) STRICT;
CREATE INDEX job_steps_by_job ON job_steps (job_id, name, input_hash);
CREATE TRIGGER job_step_frozen BEFORE UPDATE ON job_steps
WHEN OLD.status <> 'running' OR NEW.job_id IS NOT OLD.job_id OR NEW.name IS NOT OLD.name OR NEW.input_hash IS NOT OLD.input_hash
BEGIN SELECT RAISE(ABORT, 'ARC_STEP_FROZEN'); END;

CREATE TABLE model_calls (
  id INTEGER PRIMARY KEY, step_id INTEGER NOT NULL REFERENCES job_steps(id), backend TEXT NOT NULL, model TEXT, purpose TEXT NOT NULL,
  request_hash TEXT NOT NULL, skill_hash TEXT NOT NULL, context_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sent','ok','refused','failed','unknown')),
  estimate INTEGER NOT NULL, charged INTEGER NOT NULL CHECK (charged >= 0),
  input INTEGER, output INTEGER, cache_write INTEGER, cache_read INTEGER, duration_ms INTEGER,
  reply TEXT CHECK (reply IS NULL OR json_valid(reply)), error TEXT, started_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK ((status = 'ok') = (reply IS NOT NULL))
) STRICT;
CREATE INDEX model_calls_by_step ON model_calls (step_id);
CREATE TRIGGER model_call_frozen BEFORE UPDATE ON model_calls WHEN OLD.status <> 'sent' BEGIN SELECT RAISE(ABORT, 'ARC_CALL_FROZEN'); END;

CREATE TABLE proposal_evidence (
  proposal_id TEXT PRIMARY KEY REFERENCES proposals(id), job_id TEXT NOT NULL REFERENCES jobs(id),
  citations TEXT NOT NULL CHECK (json_valid(citations)), issues TEXT NOT NULL CHECK (json_valid(issues)), gaps TEXT NOT NULL CHECK (json_valid(gaps))
) STRICT;

CREATE TABLE reference_versions (
  id TEXT NOT NULL, version INTEGER NOT NULL, book_id TEXT REFERENCES books(id), title TEXT NOT NULL, text TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}, PRIMARY KEY (id, version)
) STRICT;
CREATE VIEW current_references AS SELECT * FROM reference_versions r WHERE text IS NOT NULL
  AND version = (SELECT MAX(version) FROM reference_versions x WHERE x.id = r.id);

CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL CHECK (json_valid(value))) STRICT;

${["jobs", "job_steps", "model_calls", "proposal_evidence", "reference_versions"].map((t) =>
  `CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t} BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;`).join("\n")}
${["proposal_evidence", "reference_versions"].map((t) =>
  `CREATE TRIGGER ${t}_no_update BEFORE UPDATE ON ${t} BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;`).join("\n")}
`;

export const SCHEMA_V4 = `
ALTER TABLE model_calls ADD COLUMN effort TEXT;
ALTER TABLE proposal_evidence ADD COLUMN reviews TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(reviews));
CREATE TABLE localizations (hash TEXT PRIMARY KEY, text TEXT NOT NULL) STRICT;
`;

export const SCHEMA_V5 = `
ALTER TABLE model_calls ADD COLUMN thinking INTEGER;
ALTER TABLE model_calls ADD COLUMN cost_micro INTEGER CHECK (cost_micro >= 0);
`;

const R4_TABLES = ["tuning_versions", "tuning_events", "eval_results", "judge_samples", "judge_labels", "judge_scores"];
export const SCHEMA_V6 = `
ALTER TABLE model_calls ADD COLUMN tuning INTEGER;
CREATE TABLE tuning_versions (
  id INTEGER PRIMARY KEY, parent INTEGER REFERENCES tuning_versions(id), patch TEXT CHECK (patch IS NULL OR json_valid(patch)), reason TEXT NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value)), scripted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE TABLE tuning_events (
  id INTEGER PRIMARY KEY, version INTEGER NOT NULL REFERENCES tuning_versions(id), kind TEXT NOT NULL CHECK (kind IN ('gate','reject','activate')),
  data TEXT CHECK (data IS NULL OR json_valid(data)), at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE TRIGGER tuning_needs_gate BEFORE INSERT ON tuning_events WHEN NEW.kind = 'activate' AND NEW.version <> 1
  AND NOT EXISTS (SELECT 1 FROM tuning_events WHERE version = NEW.version AND kind = 'gate' AND json_array_length(data, '$.problems') = 0)
  BEGIN SELECT RAISE(ABORT, 'ARC_TUNING_NOT_VERIFIED'); END;
CREATE TABLE eval_runs (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('running','done','failed','stopped')), choice TEXT NOT NULL CHECK (json_valid(choice)),
  groups TEXT NOT NULL CHECK (json_valid(groups)), rounds INTEGER NOT NULL, tuning INTEGER NOT NULL REFERENCES tuning_versions(id), cases_hash TEXT NOT NULL, scripted INTEGER NOT NULL,
  tokens INTEGER NOT NULL DEFAULT 0, cost_micro INTEGER NOT NULL DEFAULT 0, replay TEXT CHECK (replay IS NULL OR json_valid(replay)), error TEXT, started_at TEXT NOT NULL DEFAULT ${NOW}, ended_at TEXT
) STRICT;
CREATE TRIGGER eval_run_frozen BEFORE UPDATE ON eval_runs WHEN OLD.status <> 'running' BEGIN SELECT RAISE(ABORT, 'ARC_EVAL_FROZEN'); END;
CREATE TRIGGER eval_runs_no_delete BEFORE DELETE ON eval_runs BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;
CREATE TABLE eval_results (
  id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL REFERENCES eval_runs(id), case_id TEXT NOT NULL, title TEXT NOT NULL, grp TEXT NOT NULL, stage TEXT NOT NULL, round INTEGER NOT NULL,
  passed INTEGER NOT NULL, problems TEXT NOT NULL CHECK (json_valid(problems)), output TEXT, tokens INTEGER NOT NULL, cost_micro INTEGER NOT NULL, duration_ms INTEGER NOT NULL, UNIQUE (run_id, case_id, round)
) STRICT;
CREATE TABLE judge_samples (id INTEGER PRIMARY KEY, title TEXT NOT NULL, text TEXT NOT NULL, writer TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT ${NOW}) STRICT;
CREATE TABLE judge_labels (id INTEGER PRIMARY KEY, sample INTEGER NOT NULL REFERENCES judge_samples(id), score INTEGER NOT NULL CHECK (score IN (0,1,2)), at TEXT NOT NULL DEFAULT ${NOW}) STRICT;
CREATE TABLE judge_scores (id INTEGER PRIMARY KEY, sample INTEGER NOT NULL REFERENCES judge_samples(id), run_id INTEGER NOT NULL REFERENCES eval_runs(id), score INTEGER NOT NULL CHECK (score IN (0,1,2)), reasons TEXT NOT NULL CHECK (json_valid(reasons)), issues TEXT NOT NULL CHECK (json_valid(issues)), backend TEXT NOT NULL) STRICT;
INSERT INTO tuning_versions (id,parent,patch,reason,value) VALUES (1,NULL,NULL,'App 自带的设置','${JSON.stringify(DEFAULT_TUNING)}');
INSERT INTO tuning_events (version,kind) VALUES (1,'activate');
${R4_TABLES.flatMap((t) => ["UPDATE", "DELETE"].map((op) => `CREATE TRIGGER ${t}_no_${op.toLowerCase()} BEFORE ${op} ON ${t} BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;`)).join("\n")}
`;

export const SCHEMA_V7 = `
CREATE TABLE jobs_v7 (
  seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, book_id TEXT NOT NULL REFERENCES books(id),
  kind TEXT NOT NULL CHECK (kind IN ('foundation','volume','chapter')), chapter INTEGER, spec TEXT NOT NULL CHECK (json_valid(spec)),
  status TEXT NOT NULL CHECK (status IN ('running','interrupted','failed','ready','cancelled')),
  epoch INTEGER NOT NULL DEFAULT 1, error_code TEXT, error TEXT, proposal_id TEXT REFERENCES proposals(id),
  created_at TEXT NOT NULL DEFAULT ${NOW}, updated_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK ((kind = 'chapter') = (chapter IS NOT NULL)), CHECK ((status = 'ready') = (proposal_id IS NOT NULL))
) STRICT;
INSERT INTO jobs_v7 SELECT * FROM jobs;
DROP TABLE jobs;
ALTER TABLE jobs_v7 RENAME TO jobs;
CREATE UNIQUE INDEX one_unfinished_job_per_book ON jobs (book_id) WHERE status IN ('running','interrupted','failed');
CREATE TRIGGER jobs_no_delete BEFORE DELETE ON jobs BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;
`;

const MARKET_TABLES = ["market_sources", "market_hidden", "market_reports", "market_links"];
export const SCHEMA_V8 = `
CREATE TABLE market_sources (
  id TEXT PRIMARY KEY, tier TEXT NOT NULL CHECK (tier IN ('user_pasted','user_url','observed')),
  origin TEXT NOT NULL CHECK (origin IN ('first_party','third_party','report')), platform TEXT, chart TEXT,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0), url TEXT, window_end TEXT,
  text TEXT NOT NULL, entries TEXT NOT NULL CHECK (json_valid(entries)), notes TEXT NOT NULL CHECK (json_valid(notes)),
  content_hash TEXT NOT NULL CHECK (length(content_hash) = 64), fetched_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK ((tier = 'observed') = (chart IS NOT NULL)), CHECK (tier = 'user_pasted' OR url IS NOT NULL)
) STRICT;
CREATE INDEX market_sources_by_chart ON market_sources (chart, fetched_at);
CREATE TABLE market_hidden (source_id TEXT PRIMARY KEY REFERENCES market_sources(id), at TEXT NOT NULL DEFAULT ${NOW}) STRICT;
CREATE TABLE market_reports (
  seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, scope TEXT NOT NULL CHECK (scope IN ('topic','book')), book_id TEXT REFERENCES books(id),
  brief TEXT NOT NULL, sources TEXT NOT NULL CHECK (json_valid(sources)), findings TEXT NOT NULL CHECK (json_valid(findings)),
  checks TEXT NOT NULL CHECK (json_valid(checks)), backend TEXT NOT NULL, tokens INTEGER NOT NULL CHECK (tokens >= 0),
  cost_micro INTEGER NOT NULL CHECK (cost_micro >= 0), content_hash TEXT NOT NULL CHECK (length(content_hash) = 64),
  created_at TEXT NOT NULL DEFAULT ${NOW}, CHECK ((scope = 'book') = (book_id IS NOT NULL))
) STRICT;
CREATE TABLE market_links (
  proposal_id TEXT PRIMARY KEY REFERENCES proposals(id), report_id TEXT NOT NULL REFERENCES market_reports(id),
  report_hash TEXT NOT NULL, book_id TEXT NOT NULL REFERENCES books(id), created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE TRIGGER market_link_matches_report BEFORE INSERT ON market_links BEGIN
  SELECT RAISE(ABORT, 'ARC_HASH_MISMATCH') WHERE (SELECT content_hash FROM market_reports WHERE id = NEW.report_id) IS NOT NEW.report_hash;
  SELECT RAISE(ABORT, 'ARC_WRONG_BOOK') WHERE (SELECT book_id FROM proposals WHERE id = NEW.proposal_id) IS NOT NEW.book_id;
END;
${MARKET_TABLES.flatMap((t) => ["UPDATE", "DELETE"].map((op) => `CREATE TRIGGER ${t}_no_${op.toLowerCase()} BEFORE ${op} ON ${t} BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;`)).join("\n")}
`;

const WORK_TABLES = ["work_profiles", "work_links"];
export const SCHEMA_V9 = `
CREATE TABLE work_profiles (
  seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  text_hash TEXT NOT NULL CHECK (length(text_hash) = 64), stats TEXT NOT NULL CHECK (json_valid(stats)),
  cards TEXT NOT NULL CHECK (json_valid(cards)), evidence TEXT NOT NULL CHECK (json_valid(evidence)), gaps TEXT NOT NULL CHECK (json_valid(gaps)),
  checks TEXT NOT NULL CHECK (json_valid(checks)), backend TEXT NOT NULL, tokens INTEGER NOT NULL CHECK (tokens >= 0),
  cost_micro INTEGER NOT NULL CHECK (cost_micro >= 0), content_hash TEXT NOT NULL CHECK (length(content_hash) = 64),
  created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE TABLE work_links (
  proposal_id TEXT PRIMARY KEY REFERENCES proposals(id), profile_id TEXT NOT NULL REFERENCES work_profiles(id),
  profile_hash TEXT NOT NULL, book_id TEXT NOT NULL REFERENCES books(id), created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE TRIGGER work_link_matches_profile BEFORE INSERT ON work_links BEGIN
  SELECT RAISE(ABORT, 'ARC_HASH_MISMATCH') WHERE (SELECT content_hash FROM work_profiles WHERE id = NEW.profile_id) IS NOT NEW.profile_hash;
  SELECT RAISE(ABORT, 'ARC_WRONG_BOOK') WHERE (SELECT book_id FROM proposals WHERE id = NEW.proposal_id) IS NOT NEW.book_id;
END;
${WORK_TABLES.flatMap((t) => ["UPDATE", "DELETE"].map((op) => `CREATE TRIGGER ${t}_no_${op.toLowerCase()} BEFORE ${op} ON ${t} BEGIN SELECT RAISE(ABORT, 'ARC_APPEND_ONLY'); END;`)).join("\n")}
`;
