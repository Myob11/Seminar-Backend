CREATE TABLE IF NOT EXISTS push_installations (
  installation_id BINARY(16) NOT NULL,
  user_id BINARY(16) NOT NULL,
  fid VARCHAR(128) NOT NULL,
  platform ENUM('android') NOT NULL,
  notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  last_seen_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (installation_id),
  INDEX idx_push_installations_user_enabled (user_id, notifications_enabled),
  CONSTRAINT fk_push_installations_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS notification_outbox (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  recipient_id BINARY(16) NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  payload JSON NOT NULL,
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  available_at DATETIME(6) NOT NULL,
  claimed_at DATETIME(6) NULL,
  last_error_code VARCHAR(128) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  completed_at DATETIME(6) NULL,
  PRIMARY KEY (id),
  INDEX idx_notification_outbox_pending (completed_at, available_at, claimed_at, id),
  CONSTRAINT fk_notification_outbox_recipient FOREIGN KEY (recipient_id) REFERENCES users(id)
) ENGINE=InnoDB;
