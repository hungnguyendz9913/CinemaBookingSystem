# Actor Analysis — Cinema Ticket Booking System

Source: [Software Requirements](requirement.md), based on the original
assignment's application scope, user roles, main business workflows,
technology stack, security requirements, and optional features.

This document defines actor responsibilities, permissions, relationships,
and access restrictions based on the original project requirements.

## Actors and responsibilities

| Actor    | Responsibilities                                                                                                                                                                    |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guest    | Browse movies and showtimes, search and filter showtimes, book tickets without an account, and look up or cancel bookings using a valid booking code under the cancellation policy. |
| Customer | Inherit Guest capabilities, manage their own profile, view their booking history, and prefill booking details from their account.                                                   |
| Staff    | Check in ticket holders and view showtime audience lists within their assigned cinema cluster.                                                                                      |
| Manager  | Perform Staff duties, manage showtimes, and view bookings and reports within their assigned cinema cluster.                                                                         |
| Admin    | Set up the system, manage cinema clusters, screening rooms, seat maps, movies, pricing, concession combos, showtimes, bookings, and users, and view reports across the system.      |

## Actor relationships

- A Guest can register a customer account, verify their email, and
  sign in as a Customer.
- A Customer inherits Guest capabilities and has additional permissions
  related to their personal profile and booking history.
- A Manager inherits Staff capabilities within the Manager's assigned
  cinema cluster.
- Each Staff member is assigned to one cinema cluster.
- Each Manager is responsible for one cinema cluster.
- A Manager creates and opens showtimes for sale, Guests and Customers
  book tickets, and Staff or Managers check in ticket holders.
- Admin has system-wide scope for the administrative permissions
  specified in the requirements.
- No additional role inheritance relationships are specified.

## Role-Permission Matrix

### Legend

- **✓**: Permission granted.
- **—**: Permission not granted by default or not applicable to the
  current actor state.
- **Public**: Public information accessible without authentication.
- **Own**: Limited to the user's own account or resources.
- **Code**: Requires a valid booking code and is subject to applicable
  security rules.
- **Cinema**: Limited to the assigned cinema cluster.
- **All**: System-wide scope for the specified permission.
- **N/S**: Not explicitly specified by the original requirements.
  Permission is not granted by default.

Public access indicates resource availability without authentication,
not an additional role-specific privilege.

System-wide scope does not automatically grant permissions that are
not specified for the Admin role.

### Movie and showtime discovery

| Permission                                    | Guest  | Customer | Staff  | Manager | Admin  |
| --------------------------------------------- | :----: | :------: | :----: | :-----: | :----: |
| Browse movies                                 | Public |  Public  | Public | Public  | Public |
| View movie details                            | Public |  Public  | Public | Public  | Public |
| View showtimes                                | Public |  Public  | Public | Public  | Public |
| Search movies and showtimes with autocomplete | Public |  Public  | Public | Public  | Public |
| Filter by cinema, date, format, and time slot | Public |  Public  | Public | Public  | Public |
| Query movie/showtime info via LLM Assistant (`EXT-03`) | Public |  Public  | Public | Public  | Public |

### Authentication and accounts

| Permission                                | Guest  | Customer | Staff  | Manager | Admin  |
| ----------------------------------------- | :----: | :------: | :----: | :-----: | :----: |
| Register for a customer account           |   ✓    |    —     |   —    |    —    |   —    |
| Verify email during customer registration |   ✓    |    —     |   —    |    —    |   —    |
| Access the sign-in entry point            | Public |  Public  | Public | Public  | Public |
| Sign in via Google Identity Provider (`EXT-04`) | ✓ | — | N/S | N/S | N/S |
| Explicitly link Google in authenticated profile (`BR-104`) | — | Own | — | — | — |
| Sign out of an authenticated session      |   —    |    ✓     |   ✓    |    ✓    |   ✓    |
| Manage personal profile                   |   —    |   Own    |  N/S   |   N/S   |  N/S   |
| View personal booking history             |   —    |   Own    |   —    |    —    |   —    |
| Prefill booking details from account      |   —    |   Own    |   —    |    —    |   —    |

Notes:

- Guest represents an unauthenticated user state.
- Successful authentication establishes the user's authenticated role.
- Customer registration requires email verification. Google can create a new Customer only with a verified address for which Google is authoritative. A matching email uses explicit linking from the existing verified Customer account (`BR-104`).
- Staff, Manager, and Admin must be authenticated before accessing
  protected operations. Google OAuth is scoped to Customer sign-in/onboarding. Operational accounts use local credentials under BR-100.
- Under `BR-100`, the deployment operator bootstraps the first Admin. Admin invites Staff and Manager by email and assigns a single Cinema Cluster. The invitee verifies email and sets their password before sign-in.
- Under `BR-101`, changes to a user's role or assigned Cinema Cluster end existing sessions and take effect on the next sign-in.
- Session management must comply with the JWT and refresh token
  security requirements.

### Booking and payment

| Permission                                                   | Guest | Customer | Staff | Manager | Admin |
| ------------------------------------------------------------ | :---: | :------: | :---: | :-----: | :---: |
| View the seat map and seat availability                      |   ✓   |    ✓     |   —   |    —    |   —   |
| Select and hold seats                                        |   ✓   |    ✓     |   —   |    —    |   —   |
| Select regular, VIP, and couple seats                        |   ✓   |    ✓     |   —   |    —    |   —   |
| Select concession combos                                     |   ✓   |    ✓     |   —   |    —    |   —   |
| Enter or review booking details                              |   ✓   |    ✓     |   —   |    —    |   —   |
| Complete guest checkout without authentication               |   ✓   |    —     |   —   |    —    |   —   |
| Complete authenticated customer checkout                     |   —   |    ✓     |   —   |    —    |   —   |
| Pay using simulated payment                                  |   ✓   |    ✓     |   —   |    —    |   —   |
| Receive a QR e-ticket by email                               |   ✓   |    ✓     |   —   |    —    |   —   |
| Look up tickets by booking code                              | Code  |   Code   |   —   |    —    |   —   |
| Cancel tickets by booking code under the cancellation policy | Code  |   Code   |   —   |    —    |   —   |
| View personal booking details                                |   —   |   Own    |   —   |    —    |   —   |
| Cancel personal tickets under the cancellation policy        |   —   |   Own    |   —   |    —    |   —   |

Notes:

- Seat availability must be continuously synchronized during seat
  selection.
- Guest checkout does not require an account or authentication.
- Customer checkout uses an authenticated customer account.
- The checkout distinction represents two business workflows, not
  a restriction preventing an account holder from using the system
  as an unauthenticated Guest.
- Customer inherits Guest booking and booking-code capabilities.
- Access to booking and ticket data must comply with ownership
  and booking-code validation rules.
- Ticket cancellation must comply with the cancellation policy.
- The exact seat-holding duration and cancellation policy are not
  specified in the original assignment.

### Cinema operations and ticket check-in

| Permission                            | Guest | Customer | Staff  | Manager | Admin |
| ------------------------------------- | :---: | :------: | :----: | :-----: | :---: |
| View the audience list for a showtime |   —   |    —     | Cinema | Cinema  |  N/S  |
| Check in ticket holders               |   —   |    —     | Cinema | Cinema  |  N/S  |

Notes:

- Staff can only view audience lists and check in ticket holders
  for showtimes belonging to their assigned cinema cluster.
- Manager inherits these permissions from Staff.
- The original requirements do not explicitly specify whether Admin
  can perform ticket check-in or access the dedicated audience-list
  functionality.
- Admin's general booking-management permission remains system-wide.

### Showtime management

| Permission                                   | Guest | Customer | Staff | Manager | Admin |
| -------------------------------------------- | :---: | :------: | :---: | :-----: | :---: |
| Create showtimes                             |   —   |    —     |   —   | Cinema  |  All  |
| Edit showtimes                               |   —   |    —     |   —   | Cinema  |  All  |
| Assign a screening room to a showtime        |   —   |    —     |   —   | Cinema  |  All  |
| Open ticket sales for a showtime (`on_sale`) |   —   |    —     |   —   | Cinema  |  All  |
| Start a showtime (`started`)                 |   —   |    —     |   —   | Cinema  |  All  |
| Complete a showtime (`completed`)            |   —   |    —     |   —   | Cinema  |  All  |

Notes:

- Manager can only manage showtimes belonging to their assigned
  cinema cluster.
- Manager can only assign screening rooms belonging to that cluster.
- Assigning an existing screening room to a showtime does not grant
  permission to manage screening rooms or configure seat maps.
- Admin can manage showtimes across all cinema clusters.

### Booking management

| Permission                                 | Guest | Customer | Staff | Manager | Admin |
| ------------------------------------------ | :---: | :------: | :---: | :-----: | :---: |
| View booking lists for cinema operations   |   —   |    —     |   —   | Cinema  |  All  |
| View booking details for cinema operations |   —   |    —     |   —   | Cinema  |  All  |
| Cancel an eligible whole booking with an audit reason (`BR-93`) | — | — | — | — | All |

Notes:

- Staff's audience-list permission does not grant general access
  to booking-management functionality.
- Manager is permitted to view bookings within their assigned
  cinema cluster.
- Manager is not granted general booking modification or cancellation
  permissions by the original requirements.
- Admin can view bookings across the system and cancel an eligible whole booking under `BR-93`. Core records the Admin, reason and cancellation time.

### System administration

| Permission                  | Guest | Customer | Staff | Manager | Admin |
| --------------------------- | :---: | :------: | :---: | :-----: | :---: |
| Manage cinema clusters      |   —   |    —     |   —   |    —    |  All  |
| Manage screening rooms      |   —   |    —     |   —   |    —    |  All  |
| Configure seat maps         |   —   |    —     |   —   |    —    |  All  |
| Enter movie genres          |   —   |    —     |   —   |    —    |  All  |
| Manage movies               |   —   |    —     |   —   |    —    |  All  |
| Configure price tables      |   —   |    —     |   —   |    —    |  All  |
| Configure concession combos |   —   |    —     |   —   |    —    |  All  |
| Manage users                |   —   |    —     |   —   |    —    |  All  |
| Invite Staff/Manager and assign a cluster (`BR-100`) | — | — | — | — | All |

Notes:

- System configuration and administration are assigned to Admin.
- The original requirements define five roles but do not require
  a dynamic role or permission management module.
- The system setup workflow includes entering movie genres.
  A separate full CRUD module for genres is not explicitly required.

### Statistics and reporting

| Permission                     | Guest | Customer | Staff | Manager | Admin |
| ------------------------------ | :---: | :------: | :---: | :-----: | :---: |
| View revenue statistics        |   —   |    —     |   —   | Cinema  |  All  |
| View ticket sales statistics   |   —   |    —     |   —   | Cinema  |  All  |
| View occupancy statistics      |   —   |    —     |   —   | Cinema  |  All  |
| View statistics by movie       |   —   |    —     |   —   | Cinema  |  All  |
| View statistics by cinema      |   —   |    —     |   —   | Cinema  |  All  |
| View statistics by time period |   —   |    —     |   —   | Cinema  |  All  |

Notes:

- Manager can only view statistics calculated from data belonging
  to their assigned cinema cluster.
- Admin can view statistics across all cinema clusters.
- Filtering by movie or time period must not bypass cinema-level
  access restrictions.

## Cinema-level access restrictions

Cinema-level access restrictions ensure that Staff and Manager
can only access operational resources belonging to their assigned
cinema cluster.

### Access scope by actor

| Actor    | Access scope                                                                                                               |
| -------- | -------------------------------------------------------------------------------------------------------------------------- |
| Guest    | Public information and booking or ticket data accessible through a valid booking code under the applicable security rules. |
| Customer | Guest capabilities, personal profile, personal booking history, and authorized booking or ticket data.                     |
| Staff    | Showtime audience lists and ticket check-in within the assigned cinema cluster.                                            |
| Manager  | Staff permissions, showtime management, booking viewing, and reporting within the assigned cinema cluster.                 |
| Admin    | System-wide access for the administrative permissions specified in the role-permission matrix.                             |

### Access control rules

- Staff and Manager must be associated with their assigned cinema
  cluster.
- Staff can only view audience lists and check in tickets belonging
  to showtimes within that cluster.
- Manager can only manage showtimes and view bookings and reports
  belonging to that cluster.
- Manager can only assign screening rooms belonging to the same
  cinema cluster as the showtime.
- Admin is not restricted to a specific cinema cluster for the
  administrative permissions granted by the requirements.
- Customer profile and booking-history access must be restricted
  to the authenticated Customer's own account.
- Booking-code access must be validated separately from authenticated
  account ownership.
- A valid booking code returns the limited summary in `BR-102`. Viewing QR tickets or cancelling through that path requires the email OTP in `BR-103`. A signed-in Customer uses ownership for their own booking.
- Ticket cancellation must comply with authorization checks and
  the cancellation policy.

### Server-side enforcement

- Authenticate callers before allowing protected operations.
- Use `authorize` to validate role-based permissions.
- Use `scopeToCinema` where applicable to enforce cinema-level
  restrictions for Staff and Manager.
- Apply cinema-level restrictions to both read and write operations.
- Apply cinema-level filtering to lists, reports, and aggregated data.
- Validate resource ownership before returning or modifying private
  booking and ticket data.
- Determine resource ownership and cinema association on the server.
  Do not trust cinema identifiers supplied by the client without
  validation.
- Return HTTP `404 Not Found` when a caller attempts to access
  a resource belonging to another user or cinema cluster outside
  their permitted scope.
- Do not rely solely on frontend route guards, hidden buttons,
  or disabled interface elements for authorization.

### Access control scenarios

Assume Staff A and Manager A are assigned to Cinema Cluster A,
while Cinema Cluster B is outside their assigned scope.

| Scenario                                                                   | Expected result   |
| -------------------------------------------------------------------------- | ----------------- |
| Staff A views an audience list in Cinema A                                 | Allowed           |
| Staff A checks in a ticket for Cinema A                                    | Allowed           |
| Staff A views an audience list in Cinema B                                 | Denied            |
| Staff A checks in a ticket for Cinema B                                    | Denied            |
| Staff A creates a showtime in Cinema A                                     | Denied            |
| Manager A creates a showtime in Cinema A                                   | Allowed           |
| Manager A modifies a showtime in Cinema B                                  | Denied            |
| Manager A assigns a screening room from Cinema B                           | Denied            |
| Manager A views bookings in Cinema A                                       | Allowed           |
| Manager A views bookings in Cinema B                                       | Denied            |
| Manager A attempts to cancel an operational booking                        | Denied            |
| Manager A views reports for Cinema A                                       | Allowed           |
| Manager A views reports for Cinema B                                       | Denied            |
| Customer views their own booking history                                   | Allowed           |
| Customer accesses another customer's private booking without authorization | Denied            |
| Customer calls an Admin-only API                                           | Denied            |
| Guest looks up an authorized booking using a valid booking code            | Allowed           |
| Guest looks up a booking using an invalid booking code                     | Denied            |
| Admin manages showtimes in Cinema A and Cinema B                           | Allowed           |
| Admin cancels an eligible booking in any cluster and supplies a reason    | Allowed           |
| Admin attempts cancellation at the scheduled start or after check-in     | Denied            |
| Admin views system-wide reports                                            | Allowed           |

## External system actors

### Internal services and supporting infrastructure

The baseline system consists of three Express services and the
supporting email infrastructure specified in the requirements.

| System               | Classification                  | Responsibility                                                                  |
| -------------------- | ------------------------------- | ------------------------------------------------------------------------------- |
| Core Service         | Internal service                | Handles core cinema, showtime, booking, account, and administration workflows.  |
| Payment Service      | Internal service                | Provides simulated payment functionality for ticket bookings.                   |
| Notification Service | Internal service                | Handles application notifications, including delivery of QR e-tickets by email. |
| Mailpit              | Supporting email infrastructure | Provides a simulated mailbox for email testing and demonstration.               |

Core Service, Payment Service, and Notification Service are internal
components of the Cinema Ticket Booking System, not external
business-user actors.

Mailpit supports email delivery and testing in the demonstration
environment. No real third-party email provider is required for
the baseline system.

Email verification is a required part of customer registration.
The exact internal service responsible for sending verification
emails is an architectural decision.

### In-scope extension external actors (`EXT-02`–`EXT-04`)

| External actor           | Responsibility                                                            | Status                             |
| ------------------------ | ------------------------------------------------------------------------- | ---------------------------------- |
| VNPAY Sandbox | Payment uses VNPAY for configured demo gateway checkout, IPN and refunds (`EXT-02`). | In-scope extension |
| Google Identity Provider | Provides Google OAuth authentication for Customer sign-in (`EXT-04`).     | In-scope (Team Extension)          |
| Gemini API | Core uses `gemini-3.1-flash-lite` for public discovery suggestions (`EXT-03`). | In-scope extension |

These integrations correspond to `EXT-02`–`EXT-04` in the project requirements
and have been opted into project scope by team decision.

The simulated Payment Service remains supported alongside or wrapped by the
real payment gateway adapter (`EXT-02`).
