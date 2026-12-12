#!/usr/bin/env bash

set -euo pipefail

psql --username "$POSTGRES_USER" --dbname postgres \
    --set ON_ERROR_STOP=1 <<'SQL'
\getenv app_password POSTGRES_APP_PASSWORD
CREATE ROLE interlude LOGIN PASSWORD :'app_password';
CREATE DATABASE interlude OWNER interlude;
SQL