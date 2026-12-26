ALTER TABLE case_events ADD COLUMN recorded_tz text CHECK (char_length(recorded_tz) <= 64);
ALTER TABLE cases ADD COLUMN recorded_tz text CHECK (char_length(recorded_tz) <= 64);
ALTER TABLE notes ADD COLUMN recorded_tz text CHECK (char_length(recorded_tz) <= 64);
ALTER TABLE goals ADD COLUMN recorded_tz text CHECK (char_length(recorded_tz) <= 64);
ALTER TABLE visits ADD COLUMN recorded_tz text CHECK (char_length(recorded_tz) <= 64);
