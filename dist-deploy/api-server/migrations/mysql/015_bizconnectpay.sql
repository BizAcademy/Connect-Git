-- Existing payments.provider/method/transaction_id columns support both gateways.
-- No historical payments or balances are rewritten.
INSERT IGNORE INTO settings (`key`,`value`) VALUES ('deposit_gateway','afribapay');
CREATE TABLE IF NOT EXISTS bizconnectpay_webhook_events (
  event_id VARCHAR(100) NOT NULL PRIMARY KEY,
  payment_id CHAR(36) NOT NULL,
  processed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY bizconnectpay_event_payment (payment_id),
  CONSTRAINT bizconnectpay_event_payment_fk FOREIGN KEY (payment_id) REFERENCES payments(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
