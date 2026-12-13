CREATE TABLE IF NOT EXISTS parties (
  id CHAR(36) PRIMARY KEY, name VARCHAR(160) NOT NULL,
  kind ENUM('customer','supplier','both') NOT NULL,
  phone VARCHAR(30) NOT NULL DEFAULT '', gstin VARCHAR(15) NOT NULL DEFAULT '',
  version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS operations (
  id CHAR(36) PRIMARY KEY, payload_hash CHAR(64) NOT NULL, result JSON NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hp_state (
  singleton TINYINT PRIMARY KEY, epoch CHAR(36) NOT NULL, sequence BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO hp_state VALUES (1, UUID(), 0);

CREATE TABLE IF NOT EXISTS hp_party_details (
  id CHAR(36) PRIMARY KEY, body JSON NOT NULL,
  FOREIGN KEY (id) REFERENCES parties(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hp_records (
  id CHAR(36) PRIMARY KEY, kind VARCHAR(24) NOT NULL, version INT NOT NULL,
  label VARCHAR(200) NOT NULL, status VARCHAR(30) NOT NULL, business_date DATE,
  party_id CHAR(36), unique_ref VARCHAR(255), body JSON NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (kind,unique_ref), KEY (kind,business_date,id), KEY (kind,party_id,business_date),
  FOREIGN KEY (party_id) REFERENCES parties(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hp_sequences (
  series VARCHAR(80) PRIMARY KEY, next_number INT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chart_of_accounts (
  code VARCHAR(24) PRIMARY KEY, name VARCHAR(80) NOT NULL, class VARCHAR(12) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO chart_of_accounts VALUES
('CASH','Cash','ASSET'),('BANK','Bank','ASSET'),('FUNDS','Other funds','ASSET'),
('AR','Accounts receivable','ASSET'),('INVENTORY','Inventory','ASSET'),
('GST_IN','Input GST','ASSET'),('AP','Accounts payable','LIABILITY'),
('GST_OUT','Output GST','LIABILITY'),('SALES','Sales revenue','INCOME'),
('OTHER_INCOME','Other income','INCOME'),('COGS','Cost of goods sold','EXPENSE'),
('EXPENSE','Operating expenses','EXPENSE'),('OPENING','Opening balance equity','EQUITY'),
('CAPITAL','Owner capital','EQUITY');

CREATE TABLE IF NOT EXISTS journal_entries (
  id CHAR(36) PRIMARY KEY, reference_type VARCHAR(24) NOT NULL, reference_id CHAR(36) NOT NULL,
  event VARCHAR(24) NOT NULL, business_date DATE NOT NULL, memo VARCHAR(255) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY (reference_type,reference_id,event), KEY (business_date,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS journal_lines (
  entry_id CHAR(36) NOT NULL, line_no SMALLINT UNSIGNED NOT NULL, code VARCHAR(24) NOT NULL,
  debit BIGINT UNSIGNED NOT NULL, credit BIGINT UNSIGNED NOT NULL,
  party_id CHAR(36), account_id CHAR(36),
  PRIMARY KEY (entry_id,line_no), KEY (party_id,entry_id), KEY (account_id,entry_id), KEY (code,entry_id),
  FOREIGN KEY (entry_id) REFERENCES journal_entries(id), FOREIGN KEY (code) REFERENCES chart_of_accounts(code),
  FOREIGN KEY (party_id) REFERENCES parties(id), FOREIGN KEY (account_id) REFERENCES hp_records(id),
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventory_balances (
  product_id CHAR(36) PRIMARY KEY, quantity BIGINT UNSIGNED NOT NULL, value_minor BIGINT UNSIGNED NOT NULL,
  FOREIGN KEY (product_id) REFERENCES hp_records(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_movements (
  id CHAR(36) PRIMARY KEY, product_id CHAR(36) NOT NULL, movement_type VARCHAR(24) NOT NULL,
  quantity BIGINT NOT NULL, value_minor BIGINT NOT NULL, reference_type VARCHAR(24) NOT NULL,
  reference_id CHAR(36) NOT NULL, business_date DATE NOT NULL, reason VARCHAR(255) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY (product_id,business_date,created_at), KEY (reference_type,reference_id),
  FOREIGN KEY (product_id) REFERENCES hp_records(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payment_allocations (
  payment_id CHAR(36) NOT NULL, document_id CHAR(36) NOT NULL, amount BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (payment_id,document_id), KEY (document_id,payment_id),
  FOREIGN KEY (payment_id) REFERENCES hp_records(id), FOREIGN KEY (document_id) REFERENCES hp_records(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hp_attachments (
  id CHAR(36) PRIMARY KEY, expense_id CHAR(36) NOT NULL UNIQUE,
  filename VARCHAR(180) NOT NULL, mime VARCHAR(60) NOT NULL, content MEDIUMBLOB NOT NULL,
  FOREIGN KEY (expense_id) REFERENCES hp_records(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sync_changes (
  sequence BIGINT UNSIGNED PRIMARY KEY, entity_kind VARCHAR(24) NOT NULL, entity_id CHAR(36) NOT NULL,
  operation_id CHAR(36) NOT NULL, body JSON NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY (entity_kind,entity_id,sequence)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

