# In-app diagnostics

Workers Ledger version 30 includes a privacy-limited diagnostics report under **Settings → App diagnostics**.

## What it captures

- Early JavaScript and static-resource load failures, including the PDF library, before the application module starts.
- Unhandled JavaScript errors and promise rejections.
- Handled failures at key application boundaries: startup, settings forms, user actions, backup restore, Service Worker registration, and PDF export/share.
- The PDF export stage, safe error category, JavaScript error class, and whether `window.html2pdf` is available.
- Allowlisted script names, resource timing/transfer size/HTTP status where the browser exposes them, and Service Worker controller state.

## Privacy and storage

- Diagnostics are held in page memory only, with a maximum of 30 events.
- They are not written to IndexedDB, local storage, backups, archives, or payroll records.
- The report excludes worker names, wages, transaction details, full URLs, raw exception messages, and stack traces.
- Only allowlisted static file names and stable error categories are reported.

## Limits

The report helps distinguish a missing or blocked script, a script execution error, an unavailable PDF global, a rendering failure, and a share/download failure. Browser security restrictions may hide some cross-origin details. If the application module itself cannot start, the early bootstrap can capture the failure in memory, but the in-app report may not be reachable until the underlying startup issue is resolved.
