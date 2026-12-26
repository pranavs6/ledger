CREATE TABLE goals (
  id serial PRIMARY KEY,
  day date NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  case_id integer REFERENCES cases (id) ON DELETE SET NULL,
  done_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX goals_day ON goals (day);
CREATE INDEX goals_case ON goals (case_id);

CREATE TABLE notes (
  id serial PRIMARY KEY,
  day date NOT NULL,
  title text NOT NULL DEFAULT '' CHECK (length(title) <= 200),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 50000),
  case_id integer REFERENCES cases (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (to_tsvector('english', title || ' ' || body)) STORED
);
CREATE INDEX notes_day ON notes (day);
CREATE INDEX notes_case ON notes (case_id);
CREATE INDEX notes_search ON notes USING gin (search);
