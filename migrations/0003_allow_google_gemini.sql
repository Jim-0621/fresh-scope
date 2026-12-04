-- Expand the model provider constraint for Google Gemini.
-- SQLite requires rebuilding this table to change a CHECK constraint.
CREATE TABLE model_catalog_models_new (
  snapshot_id INTEGER NOT NULL REFERENCES model_catalog_snapshots(id) ON DELETE CASCADE, -- Parent snapshot.
  model_id TEXT NOT NULL, -- Stable identifier for the model and reasoning tier.
  name TEXT NOT NULL, -- Display name from the source leaderboard.
  provider TEXT NOT NULL CHECK (provider IN ('Anthropic', 'OpenAI', 'Google')), -- Model creator.
  created_at TEXT, -- Release date from the source, when available.
  context_length INTEGER, -- Public context length in tokens.
  input_price_usd_per_million_tokens REAL, -- Input token price in USD per million tokens.
  output_price_usd_per_million_tokens REAL, -- Output token price in USD per million tokens.
  raw_json TEXT NOT NULL CHECK (json_valid(raw_json)), -- Original leaderboard record.
  PRIMARY KEY (snapshot_id, model_id)
);

INSERT INTO model_catalog_models_new (
  snapshot_id, model_id, name, provider, created_at, context_length,
  input_price_usd_per_million_tokens, output_price_usd_per_million_tokens, raw_json
)
SELECT
  snapshot_id, model_id, name, provider, created_at, context_length,
  input_price_usd_per_million_tokens, output_price_usd_per_million_tokens, raw_json
FROM model_catalog_models;

DROP TABLE model_catalog_models;
ALTER TABLE model_catalog_models_new RENAME TO model_catalog_models;

CREATE INDEX idx_model_catalog_models_provider
  ON model_catalog_models (snapshot_id, provider, created_at DESC);
