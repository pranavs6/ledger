CREATE TABLE account (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  username text NOT NULL,
  pw_hash text NOT NULL,
  location_token_hash text,
  location_token_created_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  user_agent text
);

CREATE TABLE login_failures (
  id bigserial PRIMARY KEY,
  ip text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_failures_ip_at ON login_failures (ip, at);

CREATE TABLE kinds (
  name text PRIMARY KEY,
  position integer NOT NULL DEFAULT 0
);
INSERT INTO kinds (name, position) VALUES
  ('debug', 1), ('review', 2), ('feature', 3), ('release', 4), ('ops', 5), ('personal', 6);

CREATE TABLE case_ref_counters (
  month text PRIMARY KEY,
  last integer NOT NULL
);

CREATE TABLE cases (
  id serial PRIMARY KEY,
  ref text NOT NULL UNIQUE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  kind text REFERENCES kinds (name) ON UPDATE CASCADE,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'waiting', 'closed', 'dropped')),
  requested_by text NOT NULL DEFAULT '',
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  summary text NOT NULL DEFAULT '',
  cause text NOT NULL DEFAULT '',
  decision text NOT NULL DEFAULT '',
  outcome text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', ref), 'A') ||
    setweight(to_tsvector('english', title), 'A') ||
    setweight(to_tsvector('simple', requested_by), 'B') ||
    setweight(to_tsvector('english', summary || ' ' || cause || ' ' || decision || ' ' || outcome), 'C')
  ) STORED
);
CREATE INDEX cases_search ON cases USING gin (search);
CREATE INDEX cases_pending ON cases (last_activity_at) WHERE status IN ('open', 'waiting');
CREATE INDEX cases_opened ON cases (opened_at);

CREATE TABLE case_events (
  id bigserial PRIMARY KEY,
  case_id integer NOT NULL REFERENCES cases (id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  type text NOT NULL CHECK (type IN ('opened', 'note', 'status', 'edit', 'link', 'attachment')),
  body text NOT NULL DEFAULT '',
  search tsvector GENERATED ALWAYS AS (to_tsvector('english', body)) STORED
);
CREATE INDEX case_events_case_at ON case_events (case_id, at);
CREATE INDEX case_events_at ON case_events (at);
CREATE INDEX case_events_search ON case_events USING gin (search);

CREATE TABLE case_links (
  id serial PRIMARY KEY,
  case_id integer NOT NULL REFERENCES cases (id) ON DELETE CASCADE,
  url text NOT NULL,
  type text NOT NULL CHECK (type IN ('pr', 'github', 'kibana', 'metabase', 'grafana', 'other')),
  label text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (
    to_tsvector('simple', label || ' ' || regexp_replace(url, '[^a-zA-Z0-9]+', ' ', 'g'))
  ) STORED
);
CREATE INDEX case_links_case ON case_links (case_id);
CREATE INDEX case_links_search ON case_links USING gin (search);

CREATE TABLE attachments (
  id serial PRIMARY KEY,
  case_id integer NOT NULL REFERENCES cases (id) ON DELETE CASCADE,
  filename text NOT NULL,
  content_type text NOT NULL,
  size_bytes integer NOT NULL,
  storage_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attachments_case ON attachments (case_id);

CREATE TABLE places (
  id serial PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX places_name ON places (lower(name));

CREATE TABLE place_events (
  id bigserial PRIMARY KEY,
  place_id integer NOT NULL REFERENCES places (id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('arrive', 'leave')),
  at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL DEFAULT 'shortcut'
);
CREATE INDEX place_events_place_at ON place_events (place_id, at);

CREATE TABLE visits (
  id bigserial PRIMARY KEY,
  place_id integer NOT NULL REFERENCES places (id) ON DELETE CASCADE,
  arrived_at timestamptz,
  left_at timestamptz,
  CHECK (arrived_at IS NOT NULL OR left_at IS NOT NULL),
  CHECK (left_at IS NULL OR arrived_at IS NULL OR left_at >= arrived_at)
);
CREATE INDEX visits_place_arrived ON visits (place_id, arrived_at);
CREATE INDEX visits_open ON visits (place_id) WHERE left_at IS NULL;

CREATE TABLE imports (
  source text NOT NULL,
  source_id integer NOT NULL,
  target_id integer NOT NULL,
  PRIMARY KEY (source, source_id)
);
