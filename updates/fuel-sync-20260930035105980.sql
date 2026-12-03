-- 本机采集浙江发改委官网公告并同步至 Cloudflare D1。
INSERT INTO collection_runs
  (trigger_type, started_at, finished_at, status, discovered_count, inserted_count)
VALUES ('manual', '2026-09-30T03:51:05.980Z', '2026-09-30T03:51:07.509Z', 'success', 0, 0);
