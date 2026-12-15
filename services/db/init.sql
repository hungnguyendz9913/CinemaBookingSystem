\set ON_ERROR_STOP on
\getenv core CORE_DB_PASSWORD
\getenv payment PAYMENT_DB_PASSWORD
\getenv notification NOTIFICATION_DB_PASSWORD

CREATE ROLE core_role LOGIN PASSWORD :'core';
CREATE ROLE payment_role LOGIN PASSWORD :'payment';
CREATE ROLE notification_role LOGIN PASSWORD :'notification';

CREATE DATABASE core_db OWNER core_role;
CREATE DATABASE payment_db OWNER payment_role;
CREATE DATABASE notification_db OWNER notification_role;
REVOKE ALL ON DATABASE core_db, payment_db, notification_db FROM PUBLIC;

\connect core_db
CREATE EXTENSION btree_gist;
