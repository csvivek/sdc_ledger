-- Cash as a way an expense was paid (2026-11-30).
--
-- "Cash" means paid from the patient cash collected at the clinic (for
-- example a consultant paid in cash), NOT from the petty cash box. The app
-- keeps it out of petty cash and bank matching, counts it in the P&L, and
-- takes it off "cash collected, not yet deposited" on Reconciliation.
--
-- Safe to run more than once. Nothing else changes: existing expenses and
-- recurring templates keep their current Paid by value.
alter type public.paid_by add value if not exists 'CASH' after 'PETTY_CASH';
