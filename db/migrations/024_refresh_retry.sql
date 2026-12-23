-- A lost refresh response can be retried (#907). When a refresh token is rotated, the new pair is stored on the old
-- token's row, sealed with AES-256-GCM under a key derived from the old refresh token itself. The server keeps only
-- the SHA-256 of that token, so only a caller that presents the same refresh token can open it. A second use within
-- 60 seconds returns that pair once and clears the column; any other reuse still revokes the grant.
-- Additive and idempotent. Rollback: older code never reads the column.
set local lock_timeout = '5s';

alter table oauth_tokens add column if not exists retry_pair text;
