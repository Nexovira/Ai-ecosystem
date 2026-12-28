-- Enforce idempotency and prevent duplicate active digital entitlements at the database layer.
create unique index if not exists nexovira_unified_transactions_idempotency_unique
on public.nexovira_records ((payload->>'idempotencyKey'))
where collection_path = 'unifiedTransactions' and payload ? 'idempotencyKey';

create unique index if not exists nexovira_accounting_journal_source_transaction_unique
on public.nexovira_records ((payload->>'sourceTransactionId'))
where collection_path = 'accountingJournal' and payload ? 'sourceTransactionId';

create unique index if not exists nexovira_active_digital_entitlement_unique
on public.nexovira_records ((payload->>'userId'), (payload->>'productId'))
where collection_path = 'digitalEntitlements' and payload->>'status' = 'ACTIVE';

create unique index if not exists nexovira_order_payment_reference_unique
on public.nexovira_records ((payload->>'paymentReference'))
where collection_path = 'orders' and payload ? 'paymentReference';
