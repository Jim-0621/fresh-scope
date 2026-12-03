-- 本机采集浙江发改委官网公告并同步至 Cloudflare D1。
INSERT INTO fuel_events
  (source_key, announced_on, effective_at, is_no_change, price_89, price_92, price_95, price_0, price_m10, source_url)
VALUES
  ('https://fzggw.zj.gov.cn/col/col1632199/cpyjg/art/2026/art_fa840097ac1b42fea2caf5bf35e71bdf.html', '2026-10-15', NULL, 1, 7.95, 8.58, 9.12, 8.28, 8.78, 'https://fzggw.zj.gov.cn/col/col1632199/cpyjg/art/2026/art_fa840097ac1b42fea2caf5bf35e71bdf.html')
ON CONFLICT(source_key) DO UPDATE SET
  effective_at = COALESCE(fuel_events.effective_at, excluded.effective_at),
  price_89 = COALESCE(fuel_events.price_89, excluded.price_89),
  price_92 = COALESCE(fuel_events.price_92, excluded.price_92),
  price_95 = COALESCE(fuel_events.price_95, excluded.price_95),
  price_0 = COALESCE(fuel_events.price_0, excluded.price_0),
  price_m10 = CASE WHEN fuel_events.price_m10 = 4.98 THEN COALESCE(excluded.price_m10, fuel_events.price_m10)
                   ELSE COALESCE(fuel_events.price_m10, excluded.price_m10) END,
  collected_at = CURRENT_TIMESTAMP;

INSERT INTO collection_runs
  (trigger_type, started_at, finished_at, status, discovered_count, inserted_count)
VALUES ('manual', '2026-10-16T01:02:02.314Z', '2026-10-16T01:02:05.223Z', 'success', 1, 1);
