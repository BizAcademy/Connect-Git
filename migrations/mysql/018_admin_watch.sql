-- Sécurité (audit 2026-12) : surveillance des comptes admin.
-- La dernière liste d'admins connue. Toutes les 5 minutes, le serveur la compare
-- à user_roles et envoie une alerte par email pour tout admin ajouté ou retiré,
-- tout email d'admin modifié et toute double authentification désactivée,
-- même quand le changement a été fait directement dans la base.
-- Pas de clé étrangère : un admin supprimé doit rester visible ici pour être signalé.
CREATE TABLE IF NOT EXISTS security_admin_watch (
  user_id CHAR(36) NOT NULL,
  email VARCHAR(320) NOT NULL,
  totp_enabled TINYINT(1) NOT NULL DEFAULT 0,
  first_seen_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
