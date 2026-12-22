// =============================================================================
// config/database.js — Sequelize + MySQL Connection
// =============================================================================
const { Sequelize } = require('sequelize');
const logger = require('./logger');

const sequelize = new Sequelize(
  process.env.DB_NAME     || 'smart',
  process.env.DB_USER     || 'root',
  process.env.DB_PASSWORD || '',
  {
    host:    process.env.DB_HOST    || 'localhost',
    port:    process.env.DB_PORT    || 3306,
    dialect: 'mysql',
    timezone: '+00:00',
    logging: (msg) => logger.debug(msg),
    pool: {
      max:     Number(process.env.DB_POOL_MAX) || 20,
      min:     0,
      acquire: 30000,
      idle:    10000
    },
    define: {
      underscored:   true,
      freezeTableName: false,
      timestamps:    true,
      createdAt:     'created_at',
      updatedAt:     'updated_at'
    }
  }
);

module.exports = { sequelize, Sequelize };
