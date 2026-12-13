CREATE TABLE IF NOT EXISTS hp_audit_events (
  operation_id CHAR(36) PRIMARY KEY,
  entity_kind VARCHAR(24) NOT NULL,
  entity_id CHAR(36) NOT NULL,
  action VARCHAR(20) NOT NULL,
  base_version INT,
  final_version INT NOT NULL,
  occurred_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY (entity_kind,entity_id,occurred_at), KEY (occurred_at,operation_id),
  FOREIGN KEY (operation_id) REFERENCES operations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
