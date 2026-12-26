CREATE TABLE statuses (
  name text PRIMARY KEY CHECK (name ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 40),
  position int NOT NULL DEFAULT 0,
  category text NOT NULL CHECK (category IN ('open', 'waiting', 'closed', 'dropped'))
);

INSERT INTO statuses (name, label, position, category) VALUES
  ('open', 'Open', 1, 'open'),
  ('waiting', 'Waiting', 2, 'waiting'),
  ('closed', 'Closed', 3, 'closed'),
  ('dropped', 'Dropped', 4, 'dropped');

ALTER TABLE cases DROP CONSTRAINT cases_status_check;
ALTER TABLE cases ALTER COLUMN status DROP DEFAULT;
ALTER TABLE cases ADD CONSTRAINT cases_status_fkey FOREIGN KEY (status) REFERENCES statuses (name) ON UPDATE CASCADE;

DROP INDEX cases_pending;
CREATE INDEX cases_last_activity ON cases (last_activity_at);
CREATE INDEX cases_status ON cases (status);
