# Offline synchronization

A first sync loads each entity in pages and stores a server epoch and cursor. It starts the paginated bootstrap from a known cursor and then pulls all committed changes after that cursor. Business writes lock the state row until commit, so a client cannot advance past an uncommitted change.

The client queues business commands in IndexedDB before attempting upload. Each has a client UUID, record UUID, operation type, payload, optional base version and local timestamp. Retry preserves the operation UUID after network interruption. The server returns the authoritative record for the same operation and payload without posting it twice. A successful push is followed by an incremental pull. Socket.IO notifications, a foreground timer, network reconnect, visibility changes and **Synchronize now** trigger HTTP synchronization.

Offline-created invoices show provisional details without official numbers. A synced draft can also be worked on offline. The server checks stock, party, numbering, GST and document versions at posting. Reports and statements retain the last successful result for each visited set of filters. An offline device cannot load a filter combination that has never been retrieved.

If a write fails or conflicts, the pending list preserves the error and original payload. Review the server record and choose retry against its latest version or discard the queued change. Browser storage can be cleared by the user or browser. Use pending export to retain an offline copy before clearing data. The browser may suspend background work, particularly on mobile.

Each successful restore changes the epoch. A previously synced client clears authoritative cached records and pulls replacement data. Pending operations are flagged for review before they can be replayed. Browser cache updates replace only app shell assets and leave IndexedDB and queued operations intact.
