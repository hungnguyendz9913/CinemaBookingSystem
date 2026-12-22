# Spec Delta

## Purpose

Extends `SCR-PUB-02` (`/movies/:movieId`) in the React CSR SPA with accessible sharing actions for both the movie and each visible public showtime, copying the concrete `/share/movies/:id` and `/share/showtimes/:id` URLs without altering existing CSR discovery or booking behavior per `ARC-01`, `AD-09`, and `doc/screen-specification.md` (`SCR-PUB-02`).

## ADDED Requirements

### Requirement: Visitors on SCR-PUB-02 can share a movie via its public SSR URL
Per `ARC-01`, `AD-09`, and `SCR-PUB-02`, `SCR-PUB-02` (`/movies/:movieId`) SHALL provide an accessible share action for the displayed public movie that copies `<window.location.origin>/share/movies/<movieId>` and communicates the outcome via polite status feedback without changing existing movie-detail CSR behavior.

#### Scenario: Clicking movie share button copies the movie SSR share URL and shows confirmation
- **WHEN** any visitor (Guest, Customer, or operational role) clicks the movie share button on `SCR-PUB-02` while `navigator.clipboard.writeText` is available
- **THEN** the application copies `<window.location.origin>/share/movies/<movieId>` to the clipboard and renders an accessible status toast (`role="status"`, `aria-live="polite"`) confirming the movie share link was copied

#### Scenario: Clipboard failure falls back gracefully without crashing SCR-PUB-02
- **WHEN** a visitor clicks a share button on `SCR-PUB-02` and `navigator.clipboard.writeText` is unavailable or rejects
- **THEN** the application catches the failure gracefully, surfaces accessible fallback feedback containing the share URL for manual copy, and keeps all movie detail and showtime controls functional

### Requirement: Visitors on SCR-PUB-02 can share individual public showtimes via their public SSR URL
Per `ARC-01`, `AD-09`, `BR-56`, and `SCR-PUB-02`, `SCR-PUB-02` SHALL provide a clearly labelled share action alongside each displayed public showtime (bookable or unavailable, for all roles) that copies `<window.location.origin>/share/showtimes/<showtimeId>` without interfering with booking navigation, showtime filters, or pagination.

#### Scenario: Clicking a showtime share button copies that showtime's SSR share URL without triggering booking navigation
- **WHEN** a visitor clicks the share button for a specific public showtime on `SCR-PUB-02`
- **THEN** the application copies `<window.location.origin>/share/showtimes/<showtimeId>` to the clipboard, displays an accessible status toast confirming the showtime share link was copied, and remains on `/movies/:movieId` with existing filters and pagination intact
