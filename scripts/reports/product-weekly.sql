-- 近 7 天产品使用聚合（只读；不返回任何会话、问题、牌面或解读原文）。
-- 用法示例：wrangler d1 execute tarot-web-product --remote --file scripts/reports/product-weekly.sql

SELECT metric_day AS day, name, SUM(count) AS total
FROM metric_counts
WHERE metric_day >= date('now', '-6 day')
GROUP BY metric_day, name
ORDER BY metric_day DESC, name;

-- 反馈按天、版本与提示词版本查看分布；原因标签以 reason: 前缀出现在 rating 列。
SELECT rating_day AS day, release_version, prompt_version, rating, SUM(count) AS total
FROM feedback_counts
WHERE rating_day >= date('now', '-6 day')
GROUP BY rating_day, release_version, prompt_version, rating
ORDER BY rating_day DESC, release_version, prompt_version, rating;

-- 汇总漏斗（近 7 天全部版本合计）。
SELECT name, SUM(count) AS total
FROM metric_counts
WHERE metric_day >= date('now', '-6 day')
GROUP BY name
ORDER BY name;
