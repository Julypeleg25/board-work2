# Postgres 14 + PostGIS for the lab on arm64 hosts: postgis/postgis:14-3.4 is amd64-only and runs emulated there.
#   docker build -t herd-lab-postgis:14-arm64 loadtest/lab/postgres-native
FROM postgres:14-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-14-postgis-3 postgresql-14-postgis-3-scripts \
 && rm -rf /var/lib/apt/lists/*
