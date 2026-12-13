import mysql from 'mysql2/promise';

export const schemaGeneration = '002-audit.sql';
export const config = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  database: process.env.DB_NAME || 'hisabpro',
  user: process.env.DB_USER || 'hisabpro_user',
  password: process.env.DB_PASSWORD,
  dateStrings: true,
  timezone: 'Z',
  supportBigNumbers: true,
  bigNumberStrings: true,
  connectTimeout: 5000,
};

export const pool = mysql.createPool({ ...config, connectionLimit: 8 });
pool.on('connection', connection => {
  connection.query("SET time_zone = '+00:00'", error => {
    if (error) connection.destroy();
  });
});
export const json = value => typeof value === 'string' ? JSON.parse(value) : value;

export class BusinessError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export async function transaction(pool, callback) {
  const connection = await pool.getConnection();
  try {
    await connection.query("SET time_zone = '+00:00'");
    await connection.beginTransaction();
    const result = await callback(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
