param([string]$Project = 'cinema-compensation-smoke')

$ErrorActionPreference = 'Stop'

function Invoke-Compose([string[]]$Arguments) {
    docker compose -p $Project @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Compose failed with exit code $LASTEXITCODE" }
}

function Invoke-TestSql([string]$Database, [string]$Sql) {
    Invoke-Compose @('exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', $Database,
        '-v', 'ON_ERROR_STOP=1', '-Atq', '-c', $Sql)
}

function Wait-TestCount([string]$Database, [string]$Sql, [string]$Expected) {
    for ($poll = 0; $poll -lt 60; $poll++) {
        if ((Invoke-TestSql $Database $Sql) -eq $Expected) { return }
        Start-Sleep -Milliseconds 500
    }
    throw "Timed out waiting for fixture state $Expected in $Database"
}

if (-not $Project.StartsWith('cinema-compensation-smoke')) {
    throw 'Use a dedicated compensation smoke project with disposable databases.'
}

$suffix = [guid]::NewGuid().ToString('N').Substring(0, 10)
$fixtures = @{}
foreach ($kind in @('reversal', 'refund')) {
    $fixtures[$kind] = @{
        booking = [guid]::NewGuid()
        attempt = [guid]::NewGuid()
        operation = [guid]::NewGuid()
        payment = [guid]::NewGuid()
        event = [guid]::NewGuid()
    }
}
$late = $fixtures.reversal
$refund = $fixtures.refund
$user = [guid]::NewGuid()

# Pause completed-result delivery after Payment commits the financial effect.
Invoke-TestSql payment_db @'
CREATE OR REPLACE FUNCTION smoke_delay_compensation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.event_type = 'payment_compensation_result' THEN
    NEW.next_retry_at := clock_timestamp() + interval '1 hour';
  END IF;
  RETURN NEW;
END
$$;
CREATE OR REPLACE TRIGGER smoke_delay_compensation BEFORE INSERT ON payment_outbox_events
  FOR EACH ROW EXECUTE FUNCTION smoke_delay_compensation();
'@

Invoke-TestSql core_db @"
BEGIN;
INSERT INTO users (id, email, full_name, role_code, session_version, email_verified_at)
VALUES ('$user', 'compensation-$suffix@example.test', 'Smoke Test Customer', 'customer', 1, clock_timestamp());
INSERT INTO bookings (id, booking_code, showtime_id, user_id, status, expired_at, ticket_total_vnd, total_amount_vnd)
VALUES ('$($late.booking)', 'REV-$suffix', (SELECT id FROM showtimes ORDER BY id LIMIT 1),
  '$user', 'expired', clock_timestamp(), 90000, 90000);
INSERT INTO bookings (id, booking_code, showtime_id, user_id, status, confirmed_at, cancelled_at,
  cancellation_source, confirming_payment_id, refund_status, ticket_total_vnd, total_amount_vnd)
VALUES ('$($refund.booking)', 'REF-$suffix', (SELECT id FROM showtimes ORDER BY id LIMIT 1),
  '$user', 'cancelled', clock_timestamp(), clock_timestamp(), 'booking_code', '$($refund.payment)',
  'required', 90000, 90000);
INSERT INTO booking_payments (id, booking_id, operation_id, execution_mode, amount_vnd)
VALUES ('$($late.attempt)', '$($late.booking)', '$($late.operation)', 'simulated', 90000);
INSERT INTO booking_payments (id, booking_id, operation_id, payment_id, execution_mode, amount_vnd,
  collected_amount_vnd, attempt_status, compensation_status, compensation_reason)
VALUES ('$($refund.attempt)', '$($refund.booking)', '$($refund.operation)', '$($refund.payment)', 'simulated',
  90000, 90000, 'succeeded', 'required', 'user_cancellation');
INSERT INTO core_outbox_events (operation_id, aggregate_id, target_service, event_type, request_id, status, payload)
VALUES ('$($late.operation)', '$($late.attempt)', 'payment', 'payment_attempt.requested', 'smoke-$suffix', 'delivered',
  jsonb_build_object('operationId','$($late.operation)','bookingId','$($late.booking)','mode','simulated',
    'amountVnd',90000,'expiresAt',clock_timestamp())),
  ('$($refund.operation)', '$($refund.attempt)', 'payment', 'payment_attempt.requested', 'smoke-$suffix', 'delivered',
  jsonb_build_object('operationId','$($refund.operation)','bookingId','$($refund.booking)','mode','simulated',
    'amountVnd',90000,'expiresAt',clock_timestamp()));
COMMIT;
"@

Invoke-TestSql payment_db @"
BEGIN;
INSERT INTO payments (id, operation_id, booking_id, request_id, expires_at, amount_vnd, collected_amount_vnd,
  execution_mode, attempt_status, success_source)
VALUES ('$($late.payment)', '$($late.operation)', '$($late.booking)', 'smoke-$suffix', clock_timestamp(),
  90000, 90000, 'simulated', 'succeeded', 'simulated'),
  ('$($refund.payment)', '$($refund.operation)', '$($refund.booking)', 'smoke-$suffix', clock_timestamp(),
  90000, 90000, 'simulated', 'succeeded', 'simulated');
INSERT INTO payment_outbox_events (event_id, payment_id, event_type, request_id, payload)
VALUES ('$($late.event)', '$($late.payment)', 'payment_attempt_result', 'smoke-$suffix',
  jsonb_build_object('type','payment_attempt_result','eventId','$($late.event)','paymentId','$($late.payment)',
  'operationId','$($late.operation)','bookingId','$($late.booking)','occurredAt',clock_timestamp(),
  'outcome','succeeded','amountCollectedVnd',90000,'evidenceSource','simulated'));
COMMIT;
"@

$refundOperation = [guid]::NewGuid()
Invoke-TestSql core_db @"
INSERT INTO core_outbox_events (operation_id, aggregate_id, target_service, event_type, request_id, payload)
VALUES ('$refundOperation', '$($refund.attempt)', 'payment', 'payment_compensation.required', 'smoke-$suffix',
  jsonb_build_object('operationId','$refundOperation','bookingId','$($refund.booking)','paymentId','$($refund.payment)',
  'kind','refund','reason','user_cancellation','amountVnd',90000));
"@

$paymentIds = "'$($late.payment)', '$($refund.payment)'"
$attemptIds = "'$($late.attempt)', '$($refund.attempt)'"
Wait-TestCount payment_db "SELECT count(*) FROM payments WHERE id IN ($paymentIds) AND compensation_status = 'completed'" '2'
Wait-TestCount core_db "SELECT count(*) FROM booking_payments WHERE id IN ($attemptIds) AND compensation_status = 'required'" '2'
Invoke-Compose @('restart', 'payment')
Invoke-TestSql payment_db @"
DROP TRIGGER smoke_delay_compensation ON payment_outbox_events;
DROP FUNCTION smoke_delay_compensation();
UPDATE payment_outbox_events SET next_retry_at = clock_timestamp()
  WHERE payment_id IN ($paymentIds) AND event_type = 'payment_compensation_result';
"@
Wait-TestCount core_db "SELECT count(*) FROM booking_payments WHERE id IN ($attemptIds) AND compensation_status = 'completed'" '2'
Wait-TestCount payment_db "SELECT count(*) FROM simulated_compensation_receipts r JOIN payments p ON p.compensation_operation_id = r.operation_id WHERE p.id IN ($paymentIds)" '2'
Wait-TestCount payment_db "SELECT count(*) FROM payments WHERE id IN ($paymentIds) AND compensation_submissions = 1" '2'
Wait-TestCount core_db "SELECT count(*) FROM bookings WHERE (id = '$($late.booking)' AND status = 'expired' AND refund_status = 'none') OR (id = '$($refund.booking)' AND status = 'cancelled' AND refund_status = 'completed')" '2'

$lateOperation = Invoke-TestSql core_db "SELECT operation_id FROM core_outbox_events WHERE aggregate_id = '$($late.attempt)' AND event_type = 'payment_compensation.required'"
@"
import assert from "node:assert/strict";
import { parseEnv } from "./src/config/env.js";
import { createPaymentClient } from "./src/services/payment-client.js";
import { signAccessToken } from "./src/services/access-token.js";
const config = parseEnv(process.env);
const client = createPaymentClient(config);
const token = await signAccessToken({ config, user: { id: "$user", role: "customer", sessionVersion: 1 } });
for (const [kind, operation, booking, attempt] of [
  ["reversal", "$lateOperation", "$($late.booking)", "$($late.attempt)"],
  ["refund", "$refundOperation", "$($refund.booking)", "$($refund.attempt)"],
]) {
  const lookup = await client.lookupCompensation(operation, "smoke-$suffix");
  assert.equal(lookup.kind, "found");
  assert.equal(lookup.value.kind, kind);
  assert.equal(lookup.value.status, "completed");
  const response = await fetch('http://127.0.0.1:4000/api/v1/bookings/' + booking + '/payment-attempts/' + attempt,
    { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(response.status, 200);
  const view = await response.json();
  assert.equal(view.compensation, "completed");
  assert.equal(view.status, "succeeded");
}
console.log("Reversal and refund verified by S2S-04 and BKG-08 after Payment restart. One effect each.");
"@ | docker compose -p $Project exec -T core node --input-type=module
if ($LASTEXITCODE -ne 0) { throw 'Authenticated status verification failed' }
