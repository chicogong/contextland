# 0003 · Google Drive as a read-only Mac source

Accepted for the Mac app in 0.2. The source browser reads an explicitly selected folder. People can turn evidence in the folder into a reviewed, portable Core record.

## Decisions

- Support Drive for desktop and cloud accounts separately. The native sidebar exposes both. The desktop adapter reads the Darwin dataless flag before reading files, recognizes local document pointers and preserves canonical paths. Existing registrations under recognized mounts retain the same local source ID.
- Bundle a pinned rclone Google Drive backend. The Mac app sends read-only discovery, listing and by-ID download requests. New logins request the Google drive.readonly scope. The system browser handles consent via an ephemeral loopback callback. The app can also use configured rclone Drive connections or an installed-application OAuth client supplied by the user.
- App-managed rclone configuration is encrypted with a random local key kept in macOS Keychain. Existing external configurations remain under rclone's management. SQLite and downloaded preview files are private to the local user and contain readable evidence.
- Key cloud rows and tags by source and Drive file ID. Store title, folder path, link, modification evidence and cached-body state separately. Enumerate the configured connection root, walk selected descendants by parent ID, commit complete inventories atomically, retain caches after connection failure, and invalidate a cached body when its source version changes. Check metadata before and after a download. Text and PDF previews have explicit size limits.
- Export a user-written conclusion and an optional substring checked against the indexed text. Use the existing Core v1 Markdown record format and a private sensitivity default. Preserve the restricted level when deriving a note from a restricted record. Include display path, link and file ID when available, indexed modification information, and a hash of the available evidence. Restrict Sheets text previews to the first worksheet and record that scope. An exported record is a snapshot of the evidence the user saw.
- Reuse the CLI manifest schema for actual workspace originals. A Drive URL is carried in the record's Markdown provenance. Saving and copying are explicit local user actions. Opening the original uses existing Google sharing permissions.

## On-demand visual previews

Mac 0.2.1 extends the existing by-ID read to images and Office Open XML documents. Listing a folder and selecting an uncached cloud item make no content request. An explicit preview request checks the version before and after download, limits each visual file to 32 MiB and stores it in the source-specific preview cache. A refresh removes superseded previews. macOS renders the local bytes. A visual preview has a content digest and supplies no searchable or quotable text. The original Google permission grant and Core record format remain the same.

## Verification

Cover old registrations, folder isolation, duplicate names, renames, changing versions, cloud quota failures, evidence validation and reopening the library. Test packaged rclone with a local Google API fixture, multiple pages, three export formats, a PDF, canceled OAuth and fictional grants. Test the Finder file chooser, cloud folder picker, text reader and Markdown save panel in a real application window.
