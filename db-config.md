Database configuration
Setting	Original value
PostgreSQL version	14.7
work_mem	4 MB
shared_buffers	4 GB
effective_cache_size	12 GB
effective_io_concurrency	200
random_page_cost	1.1
jit	ON
max_connections	1,000
statement_timeout	0 (disabled)
lock_timeout	0 (disabled)
track_io_timing	OFF
track_wal_io_timing	OFF
pg_stat_statements.track	all
pg_stat_statements extension	Not installed in this database