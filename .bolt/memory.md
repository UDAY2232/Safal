# Project memory

## Product intent & audience

- **SAFAL** — a fruit trading/export business management app. Tracks purchase orders, invoices, customer dues, expenses, attendance, wages, truck tracking, suppliers, buyers, employees, and stock availability.
- Audience includes internal staff (Admin, Accountant, Employee, Sales) plus external vendors (suppliers) and buyers who use their own portals.
- User prioritizes not breaking existing features; new work is additive and verified against existing modules.

## Brand personality & voice

- Practical, operations-first tool for day-to-day business use; friendly plain-language communication in assistant replies.
- Familiar, approachable patterns (e.g., "shopping-style" product cards) to make business data feel simple.
- Jargon-heavy copy is replaced with plain language when noticed (e.g., hero subtext).

## Visual design & UX direction

- Layout: desktop sidebar navigation; mobile bottom navigation bar; global search bar in top header.
- Role-based home dashboards — each role sees tailored stats and quick actions.
- Home hero (redesigned for all roles): personalized time-of-day greeting with user's first name + initials avatar, full date/weekday header, one role-specific plain-language line, and translucent quick-action chips (primary action highlighted in white).
- Home banner aesthetic: gentle diagonal green gradient with subtle decorative circles ("premium" style); small pills for quick-glance counters (active orders, pending dues). A light/white or photo-background variant was offered but not chosen yet.
- Stock Availability presented as rounded product-style cards with image-style header, net box count, and colour-coded badges (In Stock / Low Stock / Out of Stock); a toggle preserves the legacy detailed table view.
- Global search returns grouped results (POs, dues, employees, suppliers, buyers, invoices) with icons and short descriptions; results are role-filtered; vendor/buyer portals do not use global search.
- PWA: installable with app icon; notifications include phone push alerts.

## Decisions, constraints & rationale

- Role-based access enforced throughout, including search result visibility and role-specific hero copy/quick actions.
- Real backend and database in use (not mocked); frontend and backend deploy together.
- Known non-issue: `ECONNREFUSED 127.0.0.1:5000` in sandbox preview only means the backend server isn't running there; not a frontend bug.
- Existing modules verified as intact rather than rewritten, per user's stability preference; redesigns keep all buttons/actions functional (home hero redesign touched only the banner, not stat cards/attendance sections).

## Open questions & assumptions

- User said the home page should get a "decent customize" refresh; the green-gradient personalized hero was applied, but preferred final mood (dark green vs. light/white vs. photo background) is unconfirmed.
- Which specific form or screen the user finds clunky day-to-day and wants streamlined next.
- Assume search covers all major record types; confirm if more entities should be searchable.
- Assume card/table toggle pattern is acceptable for other list screens if reused.