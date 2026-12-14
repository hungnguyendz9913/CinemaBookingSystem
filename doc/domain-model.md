# Domain Model — Cinema Ticket Booking System

**Sources:** `doc/requirement.md`, `doc/actor-analysis.md`, `doc/business-rules.md`.

## 1. Business Entities

| Entity               | Responsibility                                                     | Important Attributes                                       |
| -------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------- |
| Cinema Cluster       | Represents a cinema operating unit and access scope.               | Name, location                                             |
| Screening Room       | Represents a room used for movie showtimes.                        | Room name                                                  |
| Seat Map             | Represents the seating layout of a screening room.                 | Rows, seat positions                                       |
| Seat                 | Represents a physical seat in a screening room.                    | Seat label, position, seat type                            |
| Movie                | Represents a movie available for screening.                        | Title, description                                         |
| Genre                | Classifies movies into categories.                                 | Name                                                       |
| Showtime             | Represents a scheduled movie screening.                            | Movie, screening room, start time, format, status          |
| User Account         | Represents a registered system user.                               | Name, email, verification status, role, optional OAuth identity (`EXT-04`) |
| Role                 | Defines the user's system permissions.                             | Customer, Staff, Manager, Admin                            |
| Booking              | Represents a Guest or Customer ticket booking.                     | Booking code, contact information, status, total amount    |
| Showtime Seat        | Represents a physical seat's availability for a specific showtime. | Seat, showtime, availability status                        |
| Seat Reservation     | Temporarily holds selected seats during booking.                   | Status, expiration time                                    |
| Seat Selection       | Represents one selectable seat unit included in a booking.         | Selected Showtime Seats, ticket price snapshot             |
| Concession Combo     | Represents a configurable popcorn/drink combination.               | Name, configured price                                     |
| Concession Selection | Represents a combo selected in a booking.                          | Combo, quantity, unit price snapshot, subtotal             |
| Price Table          | Defines configured ticket pricing.                                 | Pricing criteria, ticket prices                            |
| Payment              | Represents a payment attempt associated with a booking.            | Payment identifier, provider/mode (`EXT-02`), amount, status, refund/reversal status |
| Ticket               | Represents an electronic ticket issued after successful booking.   | QR identifier, status                                      |
| Check-in             | Represents the validation of a ticket at a cinema.                 | Ticket, check-in time, responsible Staff/Manager           |

**Additional concept.** Report is derived from Booking, Payment outcome, Ticket and Showtime Seat data. Revenue, tickets and physical-seat occupancy use `BR-94`–`BR-97`.

Guest is an unauthenticated actor, not a registered User Account.

## 2. Entity Relationships and Cardinalities

Cardinality values are written in the same left-to-right order as the entities in each relationship. They correspond to the multiplicities shown at the respective entity ends in the conceptual diagram.

| Relationship                            | Cardinality  | Description                                                                                                                                          |
| --------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cinema Cluster — Screening Room         | 1 : 0..\*    | A cluster contains multiple screening rooms. Each room belongs to one cluster.                                                                       |
| Screening Room — Seat Map               | 1 : 1        | A screening room has one seating layout.                                                                                                             |
| Seat Map — Seat                         | 1 : 1..\*    | A seat map describes multiple physical seats.                                                                                                        |
| Movie — Genre                           | 0..\* : 0..\*  | A movie may have multiple genres, and a genre may classify multiple movies.                                                                          |
| Movie — Showtime                        | 1 : 0..\*    | A movie may have multiple showtimes.                                                                                                                 |
| Screening Room — Showtime               | 1 : 0..\*    | A room may host multiple showtimes over time.                                                                                                        |
| Showtime — Showtime Seat                | 1 : 1..\*    | A showtime has availability information for its screening-room seats.                                                                                |
| Seat — Showtime Seat                    | 1 : 0..\*    | A physical seat can be associated with different showtimes.                                                                                          |
| Role — User Account                     | 1 : 0..\*    | A role may be assigned to multiple accounts.                                                                                                         |
| Cinema Cluster — User Account           | 0..1 : 0..\* | Each account may belong to zero or one cluster. A cluster may have multiple assigned Staff and Manager accounts.                                     |
| User Account — Booking                  | 0..1 : 0..\* | A booking may belong to one Customer account or have no account for Guest checkout.                                                                  |
| Showtime — Booking                      | 1 : 0..\*    | Each booking refers to one showtime.                                                                                                                 |
| Booking — Seat Selection                | 1 : 1..\*    | A booking contains one or more seat selections.                                                                                                      |
| Seat Selection — Showtime Seat          | 0..\* : 1..2 | A selection contains one physical seat for Regular/VIP or two paired seats for Couple. A showtime seat may appear in multiple historical selections. |
| Booking — Seat Reservation              | 1 : 0..\*    | A booking may have multiple reservation attempts over time, with at most one active reservation.                                                     |
| Seat Reservation — Showtime Seat        | 0..\* : 1..\*  | A reservation holds one or more showtime seats. A showtime seat may appear in multiple historical reservations.                                      |
| Booking — Concession Selection          | 1 : 0..\*    | A booking may contain multiple concession selections.                                                                                                |
| Concession Combo — Concession Selection | 1 : 0..\*    | A combo may appear in multiple bookings.                                                                                                             |
| Booking — Payment                       | 1 : 0..\*    | A booking may have multiple payment attempts.                                                                                                        |
| Booking — Ticket                        | 1 : 0..\*    | A booking may have no tickets before confirmation and one or more tickets after successful booking.                                                  |
| Seat Selection — Ticket                 | 1 : 0..1     | A selected seat unit (Regular, VIP, or one paired Couple unit) produces one ticket when confirmed.                                                   |
| Ticket — Check-in                       | 1 : 0..1     | A ticket may have at most one successful check-in.                                                                                                   |
| User Account — Check-in                 | 1 : 0..\*    | Staff or Manager may perform multiple check-ins.                                                                                                     |
| Price Table — Seat Selection            | 1 : 0..\*    | A price table may be used to calculate multiple seat selections.                                                                                     |

### Cardinality and relationship notes

- A physical Seat is reusable across showtimes. Its availability is represented by Showtime Seat, not by the physical Seat globally.
- A Showtime Seat may have multiple historical Seat Selections and Seat Reservations.
- At any given time, a Showtime Seat may have at most one active reservation or one confirmed booking.
- A Regular/VIP Seat Selection contains one Showtime Seat. A Couple Seat Selection contains two paired Showtime Seats.
- Cinema Cluster assignment applies only to Staff and Manager. Each must belong to exactly one cluster. Customer and Admin do not require a cinema assignment.
- Guest bookings have no User Account association.
- A Customer booking is associated with the authenticated Customer account.
- Under `EXT-04` (Google OAuth), a Customer `User Account` may authenticate via an external Google identity without storing a local password.
- Under `EXT-02` (Real Payment Gateway), `Payment` records its execution mode/gateway reference while keeping Payment Service as the single authoritative payment ledger.
- Cardinalities not explicitly specified by the assignment are conceptual assumptions and must be confirmed by the team.

## 3. Business Constraints

- Each Showtime belongs to exactly one Movie and one Screening Room.
- Each Screening Room belongs to exactly one Cinema Cluster.
- Each physical Seat belongs to exactly one Screening Room.
- Each Showtime Seat represents exactly one physical Seat for exactly one Showtime.
- The physical Seat referenced by a Showtime Seat must belong to the Screening Room assigned to that Showtime.
- Seat availability is tracked separately for each Showtime.
- At most one active reservation or confirmed booking may occupy the same Showtime Seat at a time.
- A Booking refers to exactly one Showtime and contains at least one Seat Selection.
- All Showtime Seats referenced by a Booking's Seat Selections must belong to that Booking's Showtime.
- All Showtime Seats held by a Seat Reservation must belong to the Showtime associated with its Booking.
- A Regular/VIP Seat Selection contains exactly one Showtime Seat.
- A Couple Seat Selection contains exactly two physical seats belonging to the same couple-seat unit.
- Both seats in a Couple Seat Selection must be held or released together.
- A Couple Seat Selection produces one Ticket (one QR identifier) for the complete pair when the booking is confirmed.
- A Guest booking does not require a registered User Account.
- A Customer booking is associated with the authenticated Customer account.
- Under `EXT-04` (Google OAuth), a Customer `User Account` may authenticate via an external Google identity without storing a local password.
- Under `EXT-02` (Real Payment Gateway), `Payment` records its execution mode/gateway reference while keeping Payment Service as the single authoritative payment ledger.
- Each Concession Selection records its quantity and applicable unit price snapshot.
- Booking prices and contents are locked before the first payment attempt.
- Tickets are issued only after successful booking confirmation.
- Each Ticket must belong to the same Booking as its associated Seat Selection.
- A Ticket must correspond to the Showtime associated with its Booking.
- Staff and Manager operate only within their assigned Cinema Cluster.
- Manager can manage showtimes and view bookings and reports only within the assigned cluster.
- Admin has system-wide administrative scope.
- Ticket check-in is restricted to Staff and Manager within their assigned cluster.

## 4. Conceptual Domain Model

```mermaid
classDiagram
    CinemaCluster "1" --> "0..*" ScreeningRoom
    ScreeningRoom "1" --> "1" SeatMap
    SeatMap "1" --> "1..*" Seat

    Movie "0..*" --> "0..*" Genre
    Movie "1" --> "0..*" Showtime
    ScreeningRoom "1" --> "0..*" Showtime

    Showtime "1" --> "1..*" ShowtimeSeat
    Seat "1" --> "0..*" ShowtimeSeat

    Role "1" --> "0..*" UserAccount
    CinemaCluster "0..1" --> "0..*" UserAccount : Staff and Manager only

    UserAccount "0..1" --> "0..*" Booking
    Showtime "1" --> "0..*" Booking

    Booking "1" --> "1..*" SeatSelection
    SeatSelection "0..*" --> "1..2" ShowtimeSeat

    Booking "1" --> "0..*" SeatReservation
    SeatReservation "0..*" --> "1..*" ShowtimeSeat

    Booking "1" --> "0..*" ConcessionSelection
    ConcessionCombo "1" --> "0..*" ConcessionSelection

    Booking "1" --> "0..*" Payment
    Booking "1" --> "0..*" Ticket
    SeatSelection "1" --> "0..1" Ticket

    Ticket "1" --> "0..1" CheckIn
    UserAccount "1" --> "0..*" CheckIn

    PriceTable "1" --> "0..*" SeatSelection
```

The diagram represents conceptual business relationships only. It does not prescribe database tables or implementation structures.

## 5. Domain Terminology

| Term                 | Definition                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------ |
| Cinema Cluster       | An operational cinema unit used for management and access control.                         |
| Screening Room       | A room assigned to movie showtimes.                                                        |
| Seat Map             | A visual representation of seats in a screening room.                                      |
| Seat                 | A physical seating position.                                                               |
| Seat Type            | Regular, VIP, or Couple.                                                                   |
| Showtime             | A scheduled screening of a movie.                                                          |
| Showtime Seat        | The availability of a physical seat for a specific showtime.                               |
| Guest                | An unauthenticated user who can book without an account.                                   |
| Customer             | A registered user with verified email.                                                     |
| Staff                | A cinema employee responsible for audience lists and ticket check-in.                      |
| Manager              | A user responsible for showtimes, bookings, and reports within an assigned cinema cluster. |
| Admin                | A system-wide administrator.                                                               |
| Booking              | A transaction representing a ticket booking.                                               |
| Booking Code | A code used to retrieve a limited booking summary. A separate booking-scoped email OTP authorization protects QR disclosure and cancellation through code lookup. |
| Seat Reservation     | A temporary hold on selected seats.                                                        |
| Seat Selection       | One selectable seat unit included in a booking; may represent one or two physical seats.   |
| Concession Combo     | A configurable popcorn/drink combination.                                                  |
| Concession Selection | A combo selected in a booking, including quantity and price.                               |
| Price Table          | A configuration defining ticket prices.                                                    |
| Payment              | A payment transaction associated with a booking.                                           |
| Ticket               | An electronic ticket containing a QR identifier.                                           |
| Check-in             | The process of validating a ticket at a cinema.                                            |
| Report               | Aggregated business statistics such as revenue, ticket sales, and occupancy.               |

## 6. Modeling Assumptions

The original assignment does not explicitly define the following details:

- Whether one Movie can belong to multiple Genres.
- Whether each Screening Room has exactly one Seat Map.
- Whether a Booking can have multiple payment attempts.
- Whether each User Account can have multiple Roles. This model assumes one assigned role per account.
- Confirmed decision: a Couple Seat Selection produces one Ticket (one QR identifier) for the pair, consistent with `Seat Selection — Ticket (1 : 0..1)`.
- Whether one Cinema Cluster represents one cinema or contains multiple separately identified cinemas.
- Whether historical Seat Reservations and Seat Selections are retained after expiration or cancellation.

These are conceptual modeling assumptions, not database implementation requirements.

The domain model intentionally excludes database tables, primary keys, foreign keys, indexes, ORM models, and API structures.
