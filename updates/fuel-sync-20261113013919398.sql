-- 本机采集浙江发改委官网公告并同步至 Cloudflare D1。
INSERT INTO fuel_events
  (source_key, announced_on, effective_at, is_no_change, price_89, price_92, price_95, price_0, price_m10, source_url)
VALUES
  ('https://fzggw.zj.gov.cn/col/col1632199/cpyjg/art/2026/art_0ab908e911ef4e62a0bb7d9d67869388.html', '2026-11-12', '2026-11-13T00:00:00+08:00', 0, 7.73, 8.34, 8.87, 8.03, 8.52, 'https://fzggw.zj.gov.cn/col/col1632199/cpyjg/art/2026/art_0ab908e911ef4e62a0bb7d9d67869388.html')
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
VALUES ('manual', '2026-11-13T01:39:19.398Z', '2026-11-13T01:39:21.941Z', 'success', 1, 1);
