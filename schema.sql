CREATE TABLE IF NOT EXISTS rounds (id INTEGER PRIMARY KEY AUTOINCREMENT, task TEXT, reveal_at INTEGER, window_s INTEGER, validator TEXT);
CREATE TABLE IF NOT EXISTS submissions (round_id INTEGER, player TEXT, answer TEXT, at INTEGER, elapsed_s REAL, correct INTEGER, PRIMARY KEY (round_id, player));
CREATE TABLE IF NOT EXISTS codes (name TEXT PRIMARY KEY, code TEXT);
