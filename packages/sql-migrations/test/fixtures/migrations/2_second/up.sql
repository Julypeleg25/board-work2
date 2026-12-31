-- A question mark in the SQL is not a parameter?
CREATE TABLE sql_migrations_test.second (first_id integer REFERENCES sql_migrations_test.first);
