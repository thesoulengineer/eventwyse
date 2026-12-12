-- Slice 5: a message key for the organisers' "missed the bus" email (D17).
-- Enum values need a migration of their own.
alter type public.message_key add value if not exists 'missed_bus';
