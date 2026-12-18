-- Sécurité (audit de décembre 2026) : double authentification des comptes admin.
-- Le secret est chiffré par l'application (AES-256-GCM) ; les codes de secours
-- ne sont stockés que sous forme de hash. Migration rejouable sans risque.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS totp_secret_enc VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS totp_pending_secret_enc VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS totp_enabled_at DATETIME(3) NULL,
  ADD COLUMN IF NOT EXISTS totp_last_step BIGINT NULL;

CREATE TABLE IF NOT EXISTS admin_recovery_codes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id CHAR(36) NOT NULL,
  code_hash CHAR(64) NOT NULL,
  used_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY admin_recovery_codes_uq (user_id, code_hash),
  CONSTRAINT admin_recovery_codes_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
