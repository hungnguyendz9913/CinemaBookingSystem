# Spec Delta

## Purpose

Defines the direct movie poster file upload workflow on `SCR-ADM-08` (create and edit movie), covering client-side validation, signed upload progress, cancellation, error recovery, and automatic poster URL population and preview.

## ADDED Requirements

### Requirement: Direct poster upload on movie create and edit screens (`FR-12`, `UC-17`, `SCR-ADM-08`, `ADM-16B`)
`SCR-ADM-08` (`/admin/movies/new` and `/admin/movies/:movieId/edit`) SHALL allow an authenticated Admin to select a local `JPG`, `PNG`, or `WebP` image file, upload it directly to Cloudinary using a signature from `ADM-16B`, and automatically populate and preview the returned `posterUrl`.

#### Scenario: Admin uploads a valid poster when creating a movie
- **WHEN** an Admin selects a valid `.jpg`, `.png`, or `.webp` file (`≤ 10 MB`) on `/admin/movies/new`
- **THEN** the UI requests a signature from `POST /api/v1/admin/movies/poster-upload-signature`, uploads the file with the signed parameters to Cloudinary, populates the `posterUrl` field with the validated `secure_url`, renders the `2:3` poster preview, and submits that `posterUrl` on `POST /api/v1/admin/movies` (`ADM-14`)

#### Scenario: Admin uploads a replacement poster when editing a movie
- **WHEN** an Admin selects a valid image file on `/admin/movies/:movieId/edit`
- **THEN** the UI uploads the file, replaces the form's `posterUrl` with the validated `secure_url`, marks the form dirty, updates the `2:3` preview, and sends the updated `posterUrl` on `PATCH /api/v1/admin/movies/:movieId` (`ADM-16`)

### Requirement: Client-side file validation before upload (`SCR-ADM-08`, `SEC-04`)
`SCR-ADM-08` SHALL validate the selected file's MIME type, extension, and size before requesting an upload signature, rejecting unsupported formats, empty files, and oversized files locally.

#### Scenario: Admin selects an unsupported file type
- **WHEN** an Admin selects a non-JPG/PNG/WebP file (such as `.gif`, `.svg`, or `.pdf`)
- **THEN** the UI displays an inline Vietnamese error alert (`role="alert"`), does not call `ADM-16B` or Cloudinary, and preserves any existing `posterUrl` in the form

#### Scenario: Admin selects an empty or oversized file
- **WHEN** an Admin selects a `0`-byte file or a file exceeding `10 MB`
- **THEN** the UI displays an inline Vietnamese error alert (`role="alert"`), does not call `ADM-16B` or Cloudinary, and preserves any existing `posterUrl` in the form

### Requirement: Upload progress, cancellation, and failure recovery (`SCR-ADM-08`, `UI-04`)
`SCR-ADM-08` SHALL display upload progress, prevent premature form submission while an upload is active, allow cancelling an in-flight upload, and recover cleanly from signature or upload failures without losing form input.

#### Scenario: Upload progress and submit lock during active upload
- **WHEN** a poster file upload is in progress
- **THEN** the UI renders an accessible progress bar (`role="progressbar"`) with current upload percentage, offers a cancel action, and disables form submission until the upload completes, fails, or is cancelled

#### Scenario: Admin cancels an in-flight upload
- **WHEN** an Admin clicks cancel while a poster upload is in progress
- **THEN** the UI aborts the upload request, returns the uploader to idle state, preserves the prior `posterUrl`, and re-enables form submission

#### Scenario: Signature or Cloudinary upload failure preserves form state
- **WHEN** `ADM-16B` fails (such as `403`, `429`, or `503`) or Cloudinary returns an error, network failure, or invalid `secure_url` outside the configured cloud
- **THEN** the UI displays a localized Vietnamese error alert, preserves all form fields and any existing `posterUrl`, and allows retrying the upload

### Requirement: Preservation of existing movie management and poster URL rules (`BR-105`–`BR-107`, `ADM-14`, `ADM-16`)
Adding direct poster upload MUST NOT break manual Cloudinary HTTPS URL entry, clearing a poster (`posterUrl: null`), existing `isValidCloudinaryPosterUrl` validation, or movie create/edit/archive/restore flows.

#### Scenario: Admin manually pastes or clears a Cloudinary poster URL
- **WHEN** an Admin manually enters a valid versioned Cloudinary URL or clears the `posterUrl` input to empty without using the file uploader
- **THEN** `SCR-ADM-08` validates the URL with the existing Cloudinary poster rules and submits `posterUrl` (or `null` when cleared) identically to prior behavior
