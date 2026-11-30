CREATE USER 'hisabpro_user'@'127.0.0.1'
IDENTIFIED BY '123456';

GRANT SELECT, INSERT, UPDATE, DELETE
ON hisabpro.*
TO 'hisabpro_user'@'127.0.0.1';