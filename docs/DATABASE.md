# Database and recovery

Run `npm run migrate` to apply checksum-tracked numbered SQL scripts. The runner holds a MySQL advisory lock and creates missing tables using restart-safe statements. Sprint 1 `parties` and `operations` are reused. Existing unrelated tables remain in place. The migration leaves old party UUIDs and operation replay hashes intact. The reference HTML is a workflow reference and its demonstration records are never imported.

| Tables | Purpose |
| --- | --- |
| `hp_migrations` | Version and checksum for each applied schema change |
| `parties`, `hp_party_details` | Core party data and extended contact, tax, credit and opening details |
| `hp_records` | Versioned master records and immutable posted payloads with status and indexed identity, supplier reference and business date |
| `hp_sequences` | Atomic financial-year document counters |
| `chart_of_accounts`, `journal_entries`, `journal_lines` | Double entry, posting date, document references and account/party ledgers |
| `stock_movements`, `inventory_balances` | Stock movement history and weighted-average carrying values |
| `payment_allocations` | Movement-to-document payment and refund links |
| `hp_attachments` | Local expense receipts, metadata and binary content |
| `operations`, `hp_state`, `sync_changes` | Idempotency, operation history, restore epoch and ordered synchronization changes |
| `hp_audit_events` | Durable operation action, time and version history, included in recovery archives |

## Recovery detail

A backup reads application-owned InnoDB tables inside one repeatable-read transaction, capturing receipts with their metadata. Its JSON archive contains a format version, row counts, timestamp, SHA-256 checksum, and HMAC signed with the installation's 32-byte verification key. Backups are verified after being written and after discovery. The application archives HisabPro data and the Sprint 1 directory and operations it uses. Back up unrelated legacy tables and MySQL administration separately.

Restore accepts only an installation-signed archive in the configured local backup directory. To transfer to a replacement desktop, create the database and migrate, copy the verified archive and the matching `config/backup.key` to the replacement's protected storage, and select that backup in the UI. Archive versions must match the migration generation supported by the restore program.

Restore pauses sync and writes, creates a pre-restore backup, and replaces application rows in a single MySQL transaction. Table counts, foreign keys, journals and inventory are checked before committing. Successful restore resets the server cursor and issues a new epoch. A failure rolls back the database transaction. Check the service log and test the pre-restore backup in a separate instance if a repair is necessary.

Automatic retention only removes verified files beyond the configured count and retains at least one verified archive. Backups are unencrypted and capped at 250 MiB to bound local memory use. Protect the archive and verification key through storage permissions and, if required, an encrypted disk.
