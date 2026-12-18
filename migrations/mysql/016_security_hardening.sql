-- Sécurité (audit de décembre 2026) : protections côté base de données.
--
-- 1. Journal permanent des actions admin (qui, quoi, quand, depuis où).
-- 2. Date du dernier changement de mot de passe choisi par l'utilisateur,
--    pour savoir qui a vraiment changé son mot de passe après la fuite.
-- 3. Soldes jamais négatifs, même si un bug apparaît un jour dans le code.
--
-- Les deux premières parties peuvent être rejouées sans risque. La troisième
-- est en dernier : si un solde négatif existe déjà, elle échoue avec un message
-- clair (« CONSTRAINT ... failed ») sans rien modifier, et la migration pourra
-- être relancée une fois ce solde corrigé.

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor_user_id CHAR(36) NULL,
  method VARCHAR(8) NOT NULL,
  path VARCHAR(255) NOT NULL,
  status SMALLINT UNSIGNED NOT NULL,
  ip VARCHAR(64) NULL,
  user_agent VARCHAR(255) NULL,
  details TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY admin_audit_created_idx (created_at),
  KEY admin_audit_actor_idx (actor_user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS password_changed_at DATETIME(3) NULL AFTER password_hash;

ALTER TABLE profiles
  ADD CONSTRAINT profiles_balance_nonnegative CHECK (balance_minor >= 0),
  ADD CONSTRAINT profiles_balance_usd_nonnegative CHECK (balance_usd_minor >= 0),
  ADD CONSTRAINT profiles_affiliate_earnings_nonnegative CHECK (affiliate_earnings_minor >= 0);
