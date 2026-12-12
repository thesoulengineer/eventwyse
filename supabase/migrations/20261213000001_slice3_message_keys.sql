-- Slice 3: new message keys. Enum values need a migration of their own
-- (they cannot be used in the transaction that adds them).
alter type public.message_key add value if not exists 'declined';
alter type public.message_key add value if not exists 'pop_received';
alter type public.message_key add value if not exists 'expired';
alter type public.message_key add value if not exists 'cancelled';
alter type public.message_key add value if not exists 'phase_notice';
alter type public.message_key add value if not exists 'broadcast';
alter type public.message_key add value if not exists 'direct';
