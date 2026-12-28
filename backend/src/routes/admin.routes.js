// =============================================================================
// routes/admin.routes.js — Admin Panel API (pure JavaScript)
// =============================================================================
const router  = require('express').Router();
const bcrypt  = require('bcryptjs');
const { Op }  = require('sequelize');
const {
  sequelize, User, Role, RefreshToken, AuditLog,
  OperationType, ShiftType,
  AssetCategory, WikiCategory,
} = require('../models');
const {
  validatePasswordStrength,
  guardSelfOrLastAdminAction,
  buildAuditLogWhere,
  formatDbTableRow,
} = require('../services/admin-helpers.service');
const {
  sanitizeShiftTypePayload,
  isStandardLeaveType,
  ensureStandardLeaveTypes,
} = require('../services/shift-schedule.service');
const { sanitizeCategoryPayload, slugify } = require('../services/wiki-payload.service');
const { disconnectUserSockets } = require('../config/socket');

const CUSTOMIZABLE_TABLES = new Set([
  'maintenance_records',
  'planned_maintenance_tasks',
  'planned_maintenance_task_instances',
  'assets',
  'inventory_items',
  'stock_movements',
  'tasks',
  'shifts',
  'wiki_articles',
  'warehouse_locations',
  'item_categories'
]);

const SYSTEM_COLUMN_DENYLIST = new Set(['id', 'created_at', 'updated_at', 'deleted_at']);
const SAFE_IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

let customizationPrefsInitPromise = null;
let sectionPrefsInitPromise = null;
let sectionRolePrefsInitPromise = null;
let sectionAccessInitPromise = null;

const UI_SECTION_CATALOG = {
  simulators: {
    table: ['code', 'name', 'bay_code', 'station_kind', 'scheduling_mode', 'aircraft_type', 'qualification_level', 'certificate_expiry', 'status'],
    form: ['code', 'name', 'bay_code', 'station_kind', 'scheduling_mode', 'schedule_config', 'daily_available_hours', 'platform_category', 'aircraft_type', 'manufacturer', 'authority', 'qualification_level', 'certificate_code', 'certificate_expiry', 'visual_system', 'motion_system', 'airac_cycle', 'status', 'limitations_mel']
  },
  maintenance: {
    table: ['title', 'simulator', 'asset', 'part_number', 'broken_serial_number', 'new_serial_number', 'type', 'status', 'priority', 'scheduled_date', 'technician', 'cost'],
    form: ['title', 'simulator_id', 'subsystem_code', 'severity', 'asset_id', 'part_number', 'broken_serial_number', 'new_serial_number', 'type', 'priority', 'status', 'scheduled_date', 'downtime_hours', 'labor_cost', 'cost', 'next_scheduled', 'parts_used', 'description', 'findings']
  },
  warehouse: {
    table: ['sku', 'part_number', 'name', 'category', 'location', 'quantity', 'stock_status', 'reorder_point', 'unit_cost', 'supplier'],
    form: ['category_id', 'location_id', 'sku', 'part_number', 'name', 'unit', 'quantity', 'min_stock', 'reorder_point', 'max_stock', 'unit_cost', 'supplier', 'description']
  },
  wiki: {
    table: ['title', 'category', 'status', 'author', 'views', 'updated_at'],
    form: ['status', 'title', 'category_id', 'tags', 'excerpt', 'content']
  },
  shifts: {
    table: ['employee', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'summary'],
    form: ['user_id', 'entry_kind', 'shift_type_id', 'custom_hours', 'date', 'supervisor_id', 'overtime_hours', 'adjustment_reason', 'status', 'notes']
  },
  tasks: {
    table: ['kanban'],
    form: ['title', 'interval_type', 'priority', 'status', 'estimated_hours', 'due_date', 'parent_id', 'description', 'tags']
  },
  planned_maintenance: {
    table: ['system', 'subsystem', 'task', 'start_date', 'repeat_type', 'every_n', 'repeat_until', 'status'],
    form: ['system', 'subsystem', 'task', 'operationDateStart', 'operationDateEnd', 'repeatTaskType', 'repeatTaskNumber', 'recurrenceEndDate', 'reference', 'reportTemplate', 'status', 'optional']
  },
  dashboard: {
    table: ['item', 'sku', 'current_stock', 'reorder_point', 'status'],
    form: []
  },
  analytics: {
    table: ['type', 'count', 'avg_downtime', 'total_cost', 'completion_rate'],
    form: []
  }
};

const NAV_SECTION_CATALOG = {
  dashboard: {
    path: '/dashboard',
    label: 'Dashboard',
    group: 'Overview',
    icon: 'dashboard'
  },
  simulators: {
    path: '/simulators',
    label: 'Test Environment',
    group: 'Test Lab',
    icon: 'devices'
  },
  operations: {
    path: '/operations',
    label: 'Test Schedule',
    group: 'Test Lab',
    icon: 'calendar_month'
  },
  maintenance: {
    path: '/maintenance',
    label: 'Maintenance',
    group: 'Maintenance & Stock',
    icon: 'build_circle'
  },
  warehouse: {
    path: '/warehouse',
    label: 'Warehouse',
    group: 'Maintenance & Stock',
    icon: 'inventory_2'
  },
  shifts: {
    path: '/shifts',
    label: 'Shifts',
    group: 'Test Lab',
    icon: 'schedule'
  },
  analytics: {
    path: '/analytics',
    label: 'Analytics & Reports',
    group: 'Intelligence',
    icon: 'insights'
  },
  tasks: {
    path: '/tasks',
    label: 'Task Manager',
    group: 'Intelligence',
    icon: 'task_alt'
  },
  wiki: {
    path: '/wiki',
    label: 'Wiki & Docs',
    group: 'Knowledge',
    icon: 'menu_book'
  },
  admin: {
    path: '/admin',
    label: 'Admin Settings',
    group: 'Administration',
    icon: 'admin_panel_settings'
  }
};

function validateIdentifier(name, kind) {
  if (!name || typeof name !== 'string' || !SAFE_IDENTIFIER.test(name)) {
    const err = new Error('Invalid ' + kind + ' name');
    err.status = 400;
    throw err;
  }
  return name;
}

function assertCustomizableTable(tableName) {
  validateIdentifier(tableName, 'table');
  if (!CUSTOMIZABLE_TABLES.has(tableName)) {
    const err = new Error('This table is not customizable from Admin Settings');
    err.status = 403;
    throw err;
  }
}

function buildColumnTypeSql(type, length) {
  const t = String(type || '').trim().toUpperCase();
  const len = length === undefined || length === null || length === '' ? null : Number(length);
  const lengthTypes = new Set(['VARCHAR', 'CHAR', 'DECIMAL']);
  const plainTypes = new Set(['TEXT', 'LONGTEXT', 'INT', 'BIGINT', 'FLOAT', 'DOUBLE', 'DATE', 'DATETIME', 'TIMESTAMP', 'BOOLEAN', 'JSON']);

  if (lengthTypes.has(t)) {
    if (!Number.isInteger(len) || len <= 0) {
      const err = new Error('Length must be a positive integer for type ' + t);
      err.status = 400;
      throw err;
    }
    if (t === 'DECIMAL') {
      if (len > 38) {
        const err = new Error('DECIMAL precision cannot exceed 38');
        err.status = 400;
        throw err;
      }
      return 'DECIMAL(' + len + ',2)';
    }
    const maxLen = t === 'CHAR' ? 255 : 2000;
    if (len > maxLen) {
      const err = new Error(t + ' length cannot exceed ' + maxLen);
      err.status = 400;
      throw err;
    }
    return t + '(' + len + ')';
  }

  if (!plainTypes.has(t)) {
    const err = new Error('Unsupported column type');
    err.status = 400;
    throw err;
  }

  return t;
}

function buildDefaultSql(defaultValue) {
  if (defaultValue === undefined || defaultValue === null || defaultValue === '') {
    return 'DEFAULT NULL';
  }

  const raw = String(defaultValue).trim();
  const upper = raw.toUpperCase();

  if (upper === 'CURRENT_TIMESTAMP') {
    return 'DEFAULT CURRENT_TIMESTAMP';
  }

  // Use Sequelize dialect-aware escaping to prevent backslash/quote SQL breakout
  return 'DEFAULT ' + sequelize.escape(raw);
}

function isCoreModelColumn(tableName, columnName) {
  for (const model of Object.values(sequelize.models)) {
    if (model.getTableName() === tableName) {
      if (model.rawAttributes && Object.prototype.hasOwnProperty.call(model.rawAttributes, columnName)) {
        return true;
      }
    }
  }
  return false;
}

function pickUserPayload(body = {}, { isCreate = false } = {}) {
  const allowed = ['username', 'email', 'first_name', 'last_name', 'department', 'job_title', 'phone', 'role_id', 'is_active', 'avatar_url'];
  const out = {};
  for (const key of allowed) {
    if (body[key] !== undefined) {
      if (!isCreate && key === 'username') continue; // username is immutable on update
      out[key] = typeof body[key] === 'string' ? body[key].trim() : body[key];
    }
  }
  if (out.email) out.email = String(out.email).toLowerCase();
  if (out.role_id !== undefined && out.role_id !== null && out.role_id !== '') {
    out.role_id = Number(out.role_id);
  }
  if (out.is_active !== undefined) {
    out.is_active = Boolean(out.is_active);
  }
  return out;
}

async function ensureCustomizationPrefsTable() {
  if (!customizationPrefsInitPromise) {
    customizationPrefsInitPromise = sequelize.query(`
      CREATE TABLE IF NOT EXISTS ui_table_column_preferences (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        table_name VARCHAR(100) NOT NULL,
        column_name VARCHAR(100) NOT NULL,
        label VARCHAR(150) NULL,
        is_visible BOOLEAN NOT NULL DEFAULT TRUE,
        display_order INT NOT NULL DEFAULT 0,
        width VARCHAR(20) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_table_column_pref (table_name, column_name)
      ) ENGINE=InnoDB;
    `).catch((err) => {
      customizationPrefsInitPromise = null;
      throw err;
    });
  }
  await customizationPrefsInitPromise;
}

async function ensureSectionPrefsTable() {
  if (!sectionPrefsInitPromise) {
    sectionPrefsInitPromise = sequelize.query(`
      CREATE TABLE IF NOT EXISTS ui_section_field_preferences (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        section_key VARCHAR(60) NOT NULL,
        scope ENUM('table', 'form') NOT NULL,
        field_key VARCHAR(100) NOT NULL,
        label VARCHAR(150) NULL,
        is_visible BOOLEAN NOT NULL DEFAULT TRUE,
        display_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_section_scope_field (section_key, scope, field_key)
      ) ENGINE=InnoDB;
    `).catch((err) => {
      sectionPrefsInitPromise = null;
      throw err;
    });
  }
  await sectionPrefsInitPromise;
}

async function ensureSectionRolePrefsTable() {
  if (!sectionRolePrefsInitPromise) {
    sectionRolePrefsInitPromise = sequelize.query(`
      CREATE TABLE IF NOT EXISTS ui_section_field_role_preferences (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        section_key VARCHAR(60) NOT NULL,
        scope ENUM('table', 'form') NOT NULL,
        role_name VARCHAR(60) NOT NULL,
        field_key VARCHAR(100) NOT NULL,
        label VARCHAR(150) NULL,
        is_visible BOOLEAN NOT NULL DEFAULT TRUE,
        display_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_section_scope_role_field (section_key, scope, role_name, field_key)
      ) ENGINE=InnoDB;
    `).catch((err) => {
      sectionRolePrefsInitPromise = null;
      throw err;
    });
  }
  await sectionRolePrefsInitPromise;
}

async function ensureSectionAccessPrefsTable() {
  if (!sectionAccessInitPromise) {
    sectionAccessInitPromise = sequelize.query(`
      CREATE TABLE IF NOT EXISTS ui_section_access_preferences (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        section_key VARCHAR(60) NOT NULL,
        subject_type ENUM('global', 'role', 'user') NOT NULL DEFAULT 'global',
        subject_key VARCHAR(120) NOT NULL,
        is_visible BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_section_subject_pref (section_key, subject_type, subject_key)
      ) ENGINE=InnoDB;
    `).catch((err) => {
      sectionAccessInitPromise = null;
      throw err;
    });
  }
  await sectionAccessInitPromise;
}

function normalizeScope(scope) {
  const s = String(scope || '').toLowerCase();
  if (s !== 'table' && s !== 'form') {
    const err = new Error('Scope must be "table" or "form"');
    err.status = 400;
    throw err;
  }
  return s;
}

function assertCatalogSection(sectionKey) {
  const key = String(sectionKey || '').trim().toLowerCase();
  if (!UI_SECTION_CATALOG[key]) {
    const err = new Error('Unknown section key');
    err.status = 404;
    throw err;
  }
  return key;
}

function normalizeRoleName(roleName) {
  if (roleName === undefined || roleName === null || String(roleName).trim() === '') {
    return 'ALL';
  }
  const normalized = String(roleName).trim().toLowerCase();
  if (normalized === 'all') return 'ALL';
  validateIdentifier(normalized, 'role');
  return normalized;
}

function normalizePositiveInt(value, kind) {
  const normalized = Number(value);
  if (!Number.isInteger(normalized) || normalized <= 0) {
    const err = new Error('Invalid ' + kind);
    err.status = 400;
    throw err;
  }
  return normalized;
}

function assertNavSection(sectionKey) {
  const key = String(sectionKey || '').trim().toLowerCase();
  if (!NAV_SECTION_CATALOG[key]) {
    const err = new Error('Unknown navigation section');
    err.status = 404;
    throw err;
  }
  return key;
}

function normalizeAccessTargetType(targetType) {
  const normalized = String(targetType || 'global').trim().toLowerCase();
  if (!['global', 'role', 'user'].includes(normalized)) {
    const err = new Error('Target must be "global", "role", or "user"');
    err.status = 400;
    throw err;
  }
  return normalized;
}

async function resolveAccessTarget(targetType, roleName, userId) {
  const normalizedTarget = normalizeAccessTargetType(targetType);

  if (normalizedTarget === 'global') {
    return {
      target_type: 'global',
      role_name: 'ALL',
      user_id: null,
      subject_type: 'global',
      subject_key: 'ALL'
    };
  }

  if (normalizedTarget === 'role') {
    const normalizedRole = normalizeRoleName(roleName);
    if (normalizedRole === 'ALL') {
      return {
        target_type: 'global',
        role_name: 'ALL',
        user_id: null,
        subject_type: 'global',
        subject_key: 'ALL'
      };
    }

    return {
      target_type: 'role',
      role_name: normalizedRole,
      user_id: null,
      subject_type: 'role',
      subject_key: normalizedRole
    };
  }

  const normalizedUserId = normalizePositiveInt(userId, 'user id');
  const user = await User.findByPk(normalizedUserId, {
    attributes: ['id'],
    include: [{ model: Role, as: 'role', attributes: ['name'] }]
  });

  if (!user) {
    const err = new Error('User not found');
    err.status = 404;
    throw err;
  }

  return {
    target_type: 'user',
    role_name: String(user.role?.name || '').trim().toLowerCase() || 'ALL',
    user_id: user.id,
    subject_type: 'user',
    subject_key: String(user.id)
  };
}

function buildEffectiveScopeRows(defaultKeys, globalRows, roleRows) {
  const globalMap = new Map(globalRows.map(r => [r.field_key, r]));
  const roleMap = new Map(roleRows.map(r => [r.field_key, r]));
  const allKeys = [...new Set([...(defaultKeys || []), ...globalMap.keys(), ...roleMap.keys()])];

  return allKeys.map((fieldKey, idx) => {
    const rolePref = roleMap.get(fieldKey);
    const globalPref = globalMap.get(fieldKey);
    const chosen = rolePref || globalPref || null;
    return {
      field_key: fieldKey,
      label: chosen ? chosen.label : null,
      is_visible: chosen ? chosen.is_visible : 1,
      display_order: chosen ? Number(chosen.display_order) : idx + 1,
      source: rolePref ? 'role' : (globalPref ? 'global' : 'default')
    };
  }).sort((a, b) => Number(a.display_order) - Number(b.display_order));
}

function buildEffectiveSectionAccessRows(globalRows, roleRows, userRows) {
  const globalMap = new Map(globalRows.map(r => [r.section_key, r]));
  const roleMap = new Map(roleRows.map(r => [r.section_key, r]));
  const userMap = new Map(userRows.map(r => [r.section_key, r]));

  return Object.entries(NAV_SECTION_CATALOG).map(([sectionKey, meta]) => {
    const userPref = userMap.get(sectionKey);
    const rolePref = roleMap.get(sectionKey);
    const globalPref = globalMap.get(sectionKey);
    const chosen = userPref || rolePref || globalPref || null;

    return {
      section_key: sectionKey,
      path: meta.path,
      label: meta.label,
      group: meta.group,
      icon: meta.icon,
      is_visible: chosen ? chosen.is_visible : 1,
      source: userPref ? 'user' : (rolePref ? 'role' : (globalPref ? 'global' : 'default'))
    };
  });
}

async function getColumnMetadata(tableName) {
  const [columns] = await sequelize.query(
    `SELECT
      c.COLUMN_NAME as column_name,
      c.COLUMN_TYPE as column_type,
      c.DATA_TYPE as data_type,
      c.IS_NULLABLE as is_nullable,
      c.COLUMN_DEFAULT as column_default,
      c.COLUMN_KEY as column_key,
      c.EXTRA as extra,
      c.ORDINAL_POSITION as ordinal_position,
      CASE WHEN c.COLUMN_NAME IN ('id','created_at','updated_at','deleted_at') THEN 1 ELSE 0 END as is_system,
      CASE
        WHEN c.COLUMN_KEY = 'PRI' OR c.EXTRA LIKE '%auto_increment%' OR c.COLUMN_NAME IN ('id','created_at','updated_at','deleted_at') THEN 1
        ELSE 0
      END as is_protected
    FROM INFORMATION_SCHEMA.COLUMNS c
    WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = ?
    ORDER BY c.ORDINAL_POSITION ASC`,
    { replacements: [tableName] }
  );

  return columns;
}

async function getActiveAdminCount() {
  return User.count({
    where: { is_active: true },
    include: [{ model: Role, as: 'role', where: { name: 'admin' }, required: true }]
  });
}

async function fetchGroupedUsageMap(sql) {
  try {
    const [rows] = await sequelize.query(sql);
    return new Map(rows.map(r => [Number(r.ref_id), Number(r.used_count) || 0]));
  } catch {
    return new Map();
  }
}

// =============================================================================
// SYSTEM OVERVIEW
// =============================================================================
router.get('/system', async (req, res, next) => {
  try {
    const t0 = Date.now();
    const [[dbRow]] = await sequelize.query('SELECT VERSION() as version');
    const dbLatencyMs = Date.now() - t0;

    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const [
      userCount, activeUsers, inactiveUsers, neverLoggedInUsers,
      testDeviceCount, maintCount,
      itemCount, shiftCount,
      taskCount, articleCount,
      audit24h, error24h,
      opTypeCount, shiftTypeCount, assetCatCount, wikiCatCount,
    ] = await Promise.all([
      User.count(),
      User.count({ where: { is_active: true } }),
      User.count({ where: { is_active: false } }),
      User.count({ where: { last_login: null } }),
      sequelize.models.Simulator.count({ where: { station_kind: { [Op.ne]: 'FFS_BAY' } } }).catch(() => 0),
      sequelize.models.MaintenanceRecord.count(),
      sequelize.models.InventoryItem.count({ where: { is_active: true } }),
      sequelize.models.Shift.count(),
      sequelize.models.Task.count(),
      sequelize.models.WikiArticle.count({ where: { status: 'PUBLISHED' } }),
      AuditLog.count({ where: { created_at: { [Op.gte]: since24h } } }).catch(() => 0),
      AuditLog.count({ where: { created_at: { [Op.gte]: since24h }, status: { [Op.gte]: 400 } } }).catch(() => 0),
      OperationType.count(),
      ShiftType.count(),
      AssetCategory.count(),
      WikiCategory.count(),
    ]);

    const [[itemCatRows], [locationRows], tableStatsRows, recentLogins, recentAudit, roleBreakdown] = await Promise.all([
      sequelize.query('SELECT COUNT(*) as c FROM item_categories').catch(() => [[{ c: 0 }]]),
      sequelize.query('SELECT COUNT(*) as c FROM warehouse_locations').catch(() => [[{ c: 0 }]]),
      sequelize.query(
        `SELECT
           TABLE_NAME as table_name,
           COALESCE(TABLE_ROWS, 0) as table_rows,
           (COALESCE(DATA_LENGTH, 0) + COALESCE(INDEX_LENGTH, 0)) as size_bytes
         FROM INFORMATION_SCHEMA.TABLES
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
         ORDER BY size_bytes DESC`
      ).catch(() => [[]]),
      User.findAll({
        where: { last_login: { [Op.ne]: null } },
        attributes: ['id', 'first_name', 'last_name', 'username', 'last_login'],
        include: [{ model: Role, as: 'role', attributes: ['name'] }],
        order: [['last_login', 'DESC']],
        limit: 5,
      }).catch(() => []),
      AuditLog.findAll({
        attributes: ['id', 'user_id', 'username', 'method', 'path', 'action', 'status', 'ip', 'created_at'],
        order: [['created_at', 'DESC']],
        limit: 6,
      }).catch(() => []),
      User.findAll({
        attributes: [
          'role_id',
          [sequelize.fn('COUNT', sequelize.col('User.id')), 'count']
        ],
        include: [{ model: Role, as: 'role', attributes: ['name'] }],
        group: ['role_id', 'role.id'],
        raw: false,
      }),
    ]);

    const allTables = (tableStatsRows[0] || []).map(formatDbTableRow);
    const totalSizeMb = Number(allTables.reduce((sum, t) => sum + t.size_mb, 0).toFixed(2));
    const mem = process.memoryUsage();

    res.json({
      success: true,
      data: {
        db_version:   dbRow ? dbRow.version : 'unknown',
        uptime:       process.uptime(),
        node_version: process.version,
        health: {
          db_status: 'ok',
          db_latency_ms: dbLatencyMs,
          platform: process.platform,
          pid: process.pid,
          memory: {
            rss_mb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
            heap_used_mb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
            heap_total_mb: Number((mem.heapTotal / (1024 * 1024)).toFixed(1)),
          }
        },
        storage: {
          total_size_mb: totalSizeMb,
          table_count: allTables.length,
          top_tables: allTables.slice(0, 8),
        },
        counts: {
          users: userCount, active_users: activeUsers,
          test_devices: testDeviceCount, maintenance: maintCount,
          inventory_items: itemCount, shifts: shiftCount,
          tasks: taskCount, wiki_articles: articleCount,
        },
        catalog_counts: {
          operation_types: opTypeCount,
          shift_types: shiftTypeCount,
          asset_categories: assetCatCount,
          item_categories: Number(itemCatRows[0]?.c) || 0,
          wiki_categories: wikiCatCount,
          warehouse_locations: Number(locationRows[0]?.c) || 0,
        },
        security_summary: {
          inactive_users: inactiveUsers,
          never_logged_in_users: neverLoggedInUsers,
          audit_events_24h: audit24h,
          error_events_24h: error24h,
          recent_logins: recentLogins.map(u => ({
            id: u.id,
            first_name: u.first_name,
            last_name: u.last_name,
            username: u.username,
            role_name: u.role?.name || 'unknown',
            last_login: u.last_login,
          })),
          recent_audit: recentAudit,
        },
        role_breakdown: roleBreakdown.map(r => ({
          role:  r.role ? r.role.name : 'unknown',
          count: parseInt(r.get('count')),
        })),
      }
    });
  } catch (err) { next(err); }
});

// =============================================================================
// AUDIT LOGS
// =============================================================================
router.get('/audit-logs', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 25));
    const where = buildAuditLogWhere(req.query, Op);
    const { status_group, ...whereWithoutStatus } = req.query;
    const summaryWhere = buildAuditLogWhere(whereWithoutStatus, Op);

    const [
      { count, rows },
      summaryTotal,
      okCount,
      warn4xx,
      err5xx,
      authFailures,
    ] = await Promise.all([
      AuditLog.findAndCountAll({
        where,
        include: [{
          model: User,
          as: 'user',
          attributes: ['id', 'first_name', 'last_name', 'username'],
          required: false,
        }],
        order: [['created_at', 'DESC'], ['id', 'DESC']],
        limit,
        offset: (page - 1) * limit,
      }),
      AuditLog.count({ where: summaryWhere }),
      AuditLog.count({ where: Object.assign({}, summaryWhere, { status: { [Op.between]: [200, 399] } }) }),
      AuditLog.count({ where: Object.assign({}, summaryWhere, { status: { [Op.between]: [400, 499] } }) }),
      AuditLog.count({ where: Object.assign({}, summaryWhere, { status: { [Op.gte]: 500 } }) }),
      AuditLog.count({ where: Object.assign({}, summaryWhere, { status: { [Op.in]: [401, 403] } }) }),
    ]);

    res.json({
      success: true,
      data: {
        items: rows,
        total: count,
        page,
        limit,
        summary: {
          total: summaryTotal,
          ok_count: okCount,
          warn_4xx: warn4xx,
          err_5xx: err5xx,
          auth_failures: authFailures,
        }
      }
    });
  } catch (err) { next(err); }
});

// =============================================================================
// ROLES — read + usage stats
// =============================================================================
router.get('/roles', async (req, res, next) => {
  try {
    await ensureSectionAccessPrefsTable();
    const [roles, userStats, sectionStats] = await Promise.all([
      Role.findAll({ order: [['id', 'ASC']] }),
      sequelize.query(
        `SELECT role_id,
                COUNT(*) as user_count,
                SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) as active_user_count
         FROM users
         GROUP BY role_id`
      ).catch(() => [[]]),
      sequelize.query(
        `SELECT subject_key as role_name, COUNT(*) as override_count
         FROM ui_section_access_preferences
         WHERE subject_type = 'role'
         GROUP BY subject_key`
      ).catch(() => [[]]),
    ]);

    const userMap = new Map((userStats[0] || []).map(r => [Number(r.role_id), r]));
    const overrideMap = new Map((sectionStats[0] || []).map(r => [String(r.role_name).toLowerCase(), Number(r.override_count) || 0]));

    const enriched = roles.map(r => {
      const stats = userMap.get(Number(r.id));
      const plain = r.get({ plain: true });
      return Object.assign({}, plain, {
        user_count: Number(stats?.user_count) || 0,
        active_user_count: Number(stats?.active_user_count) || 0,
        section_overrides_count: overrideMap.get(String(plain.name || '').toLowerCase()) || 0,
      });
    });

    res.json({ success: true, data: enriched });
  } catch (err) { next(err); }
});

// =============================================================================
// USERS
// =============================================================================
router.get('/users', async (req, res, next) => {
  try {
    const {
      search,
      role_id,
      role,
      status,
      department,
      sort_by = 'name',
      sort_dir = 'ASC',
      page = 1,
      limit = 50,
    } = req.query;

    const where = {};
    if (search && String(search).trim()) {
      const term = '%' + String(search).trim() + '%';
      where[Op.or] = [
        { first_name: { [Op.like]: term } },
        { last_name:  { [Op.like]: term } },
        { email:      { [Op.like]: term } },
        { username:   { [Op.like]: term } },
        { department: { [Op.like]: term } },
      ];
    }

    if (role_id !== undefined && role_id !== null && String(role_id).trim() !== '') {
      const parsedRoleId = Number(role_id);
      if (Number.isInteger(parsedRoleId) && parsedRoleId > 0) {
        where.role_id = parsedRoleId;
      }
    }

    if (status === 'active') where.is_active = true;
    else if (status === 'inactive') where.is_active = false;

    if (department && String(department).trim()) {
      where.department = String(department).trim();
    }

    const roleInclude = { model: Role, as: 'role' };
    if (role && String(role).trim()) {
      roleInclude.where = { name: String(role).trim().toLowerCase() };
      roleInclude.required = true;
    }

    const dir = String(sort_dir).toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
    let order = [['first_name', dir], ['last_name', dir]];
    if (sort_by === 'last_login') order = [['last_login', dir]];
    else if (sort_by === 'created_at') order = [['created_at', dir]];

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(500, Math.max(1, Number(limit) || 50));

    const [{ count, rows }, [deptRows]] = await Promise.all([
      User.findAndCountAll({
        where,
        attributes: { exclude: ['password_hash'] },
        include: [roleInclude],
        order,
        limit: limitNum,
        offset: (pageNum - 1) * limitNum,
      }),
      sequelize.query(
        `SELECT DISTINCT department FROM users WHERE department IS NOT NULL AND TRIM(department) <> '' ORDER BY department ASC`
      ).catch(() => [[]]),
    ]);

    res.json({
      success: true,
      data: {
        items: rows,
        total: count,
        departments: (deptRows || []).map(d => d.department),
      }
    });
  } catch (err) { next(err); }
});

router.patch('/users/bulk', async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const { user_ids, action, role_id, department } = req.body || {};
    const ids = Array.isArray(user_ids)
      ? [...new Set(user_ids.map(Number).filter(id => Number.isInteger(id) && id > 0))]
      : [];

    if (!ids.length) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Select at least one user' });
    }
    if (!['activate', 'deactivate', 'set_role', 'set_department'].includes(action)) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Unsupported bulk action' });
    }

    let nextRole = null;
    if (action === 'set_role') {
      nextRole = await Role.findByPk(role_id, { transaction });
      if (!nextRole) {
        await transaction.rollback();
        return res.status(400).json({ success: false, message: 'Valid target role is required' });
      }
    }

    const users = await User.findAll({
      where: { id: { [Op.in]: ids } },
      include: [{ model: Role, as: 'role' }],
      transaction,
      lock: transaction.LOCK.UPDATE
    });

    const activeAdmins = await User.findAll({
      where: { is_active: true },
      include: [{ model: Role, as: 'role', where: { name: 'admin' }, required: true }],
      attributes: ['id'],
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    let activeAdminCount = activeAdmins.length;
    let updatedCount = 0;
    const skippedReasons = [];
    const deactivatedIds = [];

    for (const targetUser of users) {
      const isCurrentActiveAdmin = targetUser.role?.name === 'admin' && Boolean(targetUser.is_active);

      if (action === 'deactivate' && targetUser.is_active) {
        const guard = guardSelfOrLastAdminAction({
          actorId: req.user?.id,
          targetUser,
          action: 'deactivate',
          activeAdminCount,
        });
        if (!guard.allowed) {
          skippedReasons.push(`${targetUser.username}: ${guard.message}`);
          continue;
        }
        await targetUser.update({ is_active: false }, { transaction });
        deactivatedIds.push(targetUser.id);
        if (isCurrentActiveAdmin) activeAdminCount -= 1;
        updatedCount += 1;
      } else if (action === 'activate') {
        if (!targetUser.is_active) {
          await targetUser.update({ is_active: true }, { transaction });
          if (targetUser.role?.name === 'admin') activeAdminCount += 1;
        }
        updatedCount += 1;
      } else if (action === 'set_role') {
        const guard = guardSelfOrLastAdminAction({
          actorId: req.user?.id,
          targetUser,
          action: 'change_role',
          nextRoleName: nextRole.name,
          activeAdminCount,
        });
        if (!guard.allowed) {
          skippedReasons.push(`${targetUser.username}: ${guard.message}`);
          continue;
        }
        await targetUser.update({ role_id: nextRole.id }, { transaction });
        if (isCurrentActiveAdmin && nextRole.name !== 'admin') activeAdminCount -= 1;
        else if (!isCurrentActiveAdmin && targetUser.is_active && nextRole.name === 'admin') activeAdminCount += 1;
        updatedCount += 1;
      } else if (action === 'set_department') {
        await targetUser.update({ department: department ? String(department).trim() : null }, { transaction });
        updatedCount += 1;
      }
    }

    if (deactivatedIds.length) {
      await RefreshToken.update(
        { is_revoked: true },
        { where: { user_id: { [Op.in]: deactivatedIds }, is_revoked: false }, transaction }
      );
    }

    await transaction.commit();
    deactivatedIds.forEach((uid) => disconnectUserSockets(uid));

    res.json({
      success: true,
      data: {
        updated_count: updatedCount,
        skipped_count: skippedReasons.length,
        skipped_reasons: skippedReasons,
      }
    });
  } catch (err) {
    await transaction.rollback().catch(() => {});
    next(err);
  }
});

router.get('/users/:id/summary', async (req, res, next) => {
  try {
    const user = await User.findByPk(req.params.id, {
      attributes: { exclude: ['password_hash'] },
      include: [{ model: Role, as: 'role' }],
    });
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    await ensureSectionAccessPrefsTable();

    const [
      operationsCount,
      maintenanceCount,
      tasksCount,
      shiftsCount,
      wikiArticlesCount,
      [overrideRows],
      recentAudit,
    ] = await Promise.all([
      sequelize.models.Operation.count({ where: { created_by: user.id } }),
      sequelize.models.MaintenanceRecord.count({ where: { performed_by: user.id } }),
      sequelize.models.Task.count({ where: { assigned_to: user.id } }),
      sequelize.models.Shift.count({ where: { user_id: user.id } }),
      sequelize.models.WikiArticle.count({ where: { author_id: user.id } }),
      sequelize.query(
        `SELECT COUNT(*) as c
         FROM ui_section_access_preferences
         WHERE subject_type = 'user' AND subject_key = ?`,
        { replacements: [String(user.id)] }
      ).catch(() => [[{ c: 0 }]]),
      AuditLog.findAll({
        where: { user_id: user.id },
        attributes: ['id', 'action', 'method', 'path', 'status', 'ip', 'created_at'],
        order: [['created_at', 'DESC']],
        limit: 5,
      }).catch(() => []),
    ]);

    res.json({
      success: true,
      data: {
        user,
        counts: {
          operations: operationsCount,
          maintenance: maintenanceCount,
          tasks: tasksCount,
          shifts: shiftsCount,
          wiki_articles: wikiArticlesCount,
          section_overrides: Number(overrideRows[0]?.c) || 0,
        },
        recent_audit: recentAudit,
      }
    });
  } catch (err) { next(err); }
});

router.post('/users', async (req, res, next) => {
  try {
    const { password } = req.body;
    const pwdCheck = validatePasswordStrength(password);
    if (!pwdCheck.valid) {
      return res.status(400).json({ success: false, message: pwdCheck.message });
    }
    const payload = pickUserPayload(req.body, { isCreate: true });
    if (!payload.username || !payload.email || !payload.role_id) {
      return res.status(400).json({ success: false, message: 'Username, email, and role_id are required.' });
    }
    payload.password_hash = await bcrypt.hash(password, 12);
    const user = await User.create(payload);
    const created = await User.findByPk(user.id, {
      attributes: { exclude: ['password_hash'] },
      include: [{ model: Role, as: 'role' }],
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

router.put('/users/:id', async (req, res, next) => {
  try {
    const user = await User.findByPk(req.params.id, {
      include: [{ model: Role, as: 'role' }],
    });
    if (!user) return res.status(404).json({ success: false, message: 'Not found' });

    const updates = pickUserPayload(req.body, { isCreate: false });
    let revokeSessions = false;
    if (req.body?.password) {
      const pwdCheck = validatePasswordStrength(req.body.password);
      if (!pwdCheck.valid) {
        return res.status(400).json({ success: false, message: pwdCheck.message });
      }
      updates.password_hash = await bcrypt.hash(req.body.password, 12);
      updates.must_change_password = false;
      revokeSessions = true;
    }

    const changingRole = updates.role_id !== undefined && Number(updates.role_id) !== Number(user.role_id);
    const deactivating = updates.is_active === false && Boolean(user.is_active);
    if (deactivating) revokeSessions = true;
    if (changingRole || deactivating) {
      const activeAdminCount = await getActiveAdminCount();
      if (deactivating) {
        const guard = guardSelfOrLastAdminAction({
          actorId: req.user?.id,
          targetUser: user,
          action: 'deactivate',
          activeAdminCount,
        });
        if (!guard.allowed) {
          return res.status(guard.status).json({ success: false, message: guard.message });
        }
      }
      if (changingRole) {
        const nextRole = await Role.findByPk(updates.role_id);
        if (!nextRole) {
          return res.status(400).json({ success: false, message: 'Invalid role selected' });
        }
        const guard = guardSelfOrLastAdminAction({
          actorId: req.user?.id,
          targetUser: user,
          action: 'change_role',
          nextRoleName: nextRole.name,
          activeAdminCount,
        });
        if (!guard.allowed) {
          return res.status(guard.status).json({ success: false, message: guard.message });
        }
      }
    }

    await user.update(updates);
    if (revokeSessions) {
      await RefreshToken.update(
        { is_revoked: true },
        { where: { user_id: user.id, is_revoked: false } }
      );
      disconnectUserSockets(user.id);
    }
    const updated = await User.findByPk(user.id, {
      attributes: { exclude: ['password_hash'] },
      include: [{ model: Role, as: 'role' }],
    });
    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

router.delete('/users/:id', async (req, res, next) => {
  try {
    const user = await User.findByPk(req.params.id, {
      include: [{ model: Role, as: 'role' }],
    });
    if (!user) return res.status(404).json({ success: false, message: 'Not found' });
    const activeAdminCount = await getActiveAdminCount();
    const guard = guardSelfOrLastAdminAction({
      actorId: req.user?.id,
      targetUser: user,
      action: 'delete',
      activeAdminCount,
    });
    if (!guard.allowed) {
      return res.status(guard.status).json({ success: false, message: guard.message });
    }
    try {
      await User.destroy({ where: { id: req.params.id } });
    } catch (delErr) {
      if (delErr?.name === 'SequelizeForeignKeyConstraintError' || delErr?.parent?.errno === 1451) {
        return res.status(409).json({
          success: false,
          message: 'Cannot delete user because historical operational records reference this account. Deactivate the user instead.'
        });
      }
      throw delErr;
    }
    res.json({ success: true });
  } catch (err) { next(err); }
});

router.patch('/users/:id/toggle', async (req, res, next) => {
  try {
    const user = await User.findByPk(req.params.id, {
      include: [{ model: Role, as: 'role' }],
    });
    if (!user) return res.status(404).json({ success: false, message: 'Not found' });
    if (user.is_active) {
      const activeAdminCount = await getActiveAdminCount();
      const guard = guardSelfOrLastAdminAction({
        actorId: req.user?.id,
        targetUser: user,
        action: 'deactivate',
        activeAdminCount,
      });
      if (!guard.allowed) {
        return res.status(guard.status).json({ success: false, message: guard.message });
      }
    }
    const nextActive = !user.is_active;
    await user.update({ is_active: nextActive });
    if (!nextActive) {
      await RefreshToken.update(
        { is_revoked: true },
        { where: { user_id: user.id, is_revoked: false } }
      );
      disconnectUserSockets(user.id);
    }
    res.json({ success: true, data: { is_active: user.is_active } });
  } catch (err) { next(err); }
});

router.patch('/users/:id/reset-password', async (req, res, next) => {
  try {
    const { new_password } = req.body;
    const pwdCheck = validatePasswordStrength(new_password);
    if (!pwdCheck.valid) {
      return res.status(400).json({ success: false, message: pwdCheck.message });
    }
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'Not found' });
    await user.update({ password_hash: await bcrypt.hash(new_password, 12), must_change_password: false });
    await RefreshToken.update(
      { is_revoked: true },
      { where: { user_id: user.id, is_revoked: false } }
    );
    disconnectUserSockets(user.id);
    res.json({ success: true, message: 'Password reset successfully' });
  } catch (err) { next(err); }
});

// =============================================================================
// OPERATION TYPES
// =============================================================================
router.get('/operation-types', async (req, res, next) => {
  try {
    const [types, usageMap] = await Promise.all([
      OperationType.findAll({ order: [['name', 'ASC']] }),
      fetchGroupedUsageMap('SELECT type_id as ref_id, COUNT(*) as used_count FROM operations GROUP BY type_id'),
    ]);
    const data = types.map(t => Object.assign({}, t.get({ plain: true }), {
      used_count: usageMap.get(Number(t.id)) || 0,
    }));
    res.json({ success: true, data });
  } catch (err) { next(err); }
});

router.post('/operation-types', async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim().slice(0, 100);
    if (!name) return res.status(400).json({ success: false, message: 'Name is required.' });
    const color = /^#[0-9A-Fa-f]{6}$/.test(String(req.body?.color || '')) ? req.body.color : '#1565C0';
    const icon = req.body?.icon ? String(req.body.icon).trim().slice(0, 50) : null;
    const description = req.body?.description ? String(req.body.description).trim().slice(0, 1000) : null;
    const t = await OperationType.create({ name, color, icon, description });
    res.status(201).json({ success: true, data: t });
  } catch (err) { next(err); }
});

router.put('/operation-types/:id', async (req, res, next) => {
  try {
    const t = await OperationType.findByPk(req.params.id);
    if (!t) return res.status(404).json({ success: false, message: 'Not found' });
    const updates = {};
    if (req.body?.name !== undefined) updates.name = String(req.body.name).trim().slice(0, 100);
    if (req.body?.color !== undefined && /^#[0-9A-Fa-f]{6}$/.test(String(req.body.color))) updates.color = req.body.color;
    if (req.body?.icon !== undefined) updates.icon = req.body.icon ? String(req.body.icon).trim().slice(0, 50) : null;
    if (req.body?.description !== undefined) updates.description = req.body.description ? String(req.body.description).trim().slice(0, 1000) : null;
    await t.update(updates);
    res.json({ success: true, data: t });
  } catch (err) { next(err); }
});

router.delete('/operation-types/:id', async (req, res, next) => {
  try {
    const used = await sequelize.models.Operation.count({ where: { type_id: req.params.id } });
    if (used > 0) {
      return res.status(409).json({ success: false, message: 'Cannot delete: used by ' + used + ' operations' });
    }
    await OperationType.destroy({ where: { id: req.params.id } });
    res.json({ success: true });
  } catch (err) { next(err); }
});

// =============================================================================
// SHIFT TYPES
// =============================================================================
router.get('/shift-types', async (req, res, next) => {
  try {
    await ensureStandardLeaveTypes(ShiftType);
    const [types, usageMap] = await Promise.all([
      ShiftType.findAll({ order: [['category', 'ASC'], ['name', 'ASC']] }),
      fetchGroupedUsageMap('SELECT shift_type_id as ref_id, COUNT(*) as used_count FROM shifts WHERE deleted_at IS NULL GROUP BY shift_type_id'),
    ]);
    const data = types.map(t => Object.assign({}, t.get({ plain: true }), {
      used_count: usageMap.get(Number(t.id)) || 0,
      is_standard: isStandardLeaveType(t),
    }));
    res.json({ success: true, data });
  } catch (err) { next(err); }
});

router.post('/shift-types', async (req, res, next) => {
  try {
    const { data: sanitized, error } = sanitizeShiftTypePayload(req.body, { isCreate: true });
    if (error) return res.status(400).json({ success: false, message: error });
    const t = await ShiftType.create(sanitized);
    res.status(201).json({ success: true, data: t });
  } catch (err) { next(err); }
});

router.put('/shift-types/:id', async (req, res, next) => {
  try {
    const t = await ShiftType.findByPk(req.params.id);
    if (!t) return res.status(404).json({ success: false, message: 'Not found' });
    const isStandard = isStandardLeaveType(t);
    const bodyForUpdate = isStandard
      ? Object.assign({}, req.body, { code: t.code, category: 'LEAVE' })
      : req.body;
    const { data: sanitized, error } = sanitizeShiftTypePayload(bodyForUpdate, { existing: t });
    if (error) return res.status(400).json({ success: false, message: error });
    await t.update(sanitized);
    res.json({
      success: true,
      data: Object.assign({}, t.get({ plain: true }), { is_standard: isStandardLeaveType(t) }),
    });
  } catch (err) { next(err); }
});

router.delete('/shift-types/:id', async (req, res, next) => {
  try {
    const t = await ShiftType.findByPk(req.params.id);
    if (!t) return res.status(404).json({ success: false, message: 'Not found' });
    if (isStandardLeaveType(t)) {
      return res.status(400).json({ success: false, message: `Cannot delete standard leave type "${t.name}"` });
    }
    const used = await sequelize.models.Shift.count({ where: { shift_type_id: req.params.id }, paranoid: false });
    if (used > 0) {
      return res.status(409).json({ success: false, message: 'Cannot delete: used by ' + used + ' shifts' });
    }
    await t.destroy();
    res.json({ success: true });
  } catch (err) { next(err); }
});

// =============================================================================
// ASSET CATEGORIES
// =============================================================================
router.get('/asset-categories', async (req, res, next) => {
  try {
    const [cats, usageMap] = await Promise.all([
      AssetCategory.findAll({ order: [['name', 'ASC']] }),
      fetchGroupedUsageMap('SELECT category_id as ref_id, COUNT(*) as used_count FROM assets GROUP BY category_id'),
    ]);
    const data = cats.map(c => Object.assign({}, c.get({ plain: true }), {
      used_count: usageMap.get(Number(c.id)) || 0,
    }));
    res.json({ success: true, data });
  } catch (err) { next(err); }
});

router.post('/asset-categories', async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim().slice(0, 100);
    if (!name) return res.status(400).json({ success: false, message: 'Category name is required.' });
    const rawType = String(req.body?.type || 'HARDWARE').trim().toUpperCase();
    const type = ['HARDWARE', 'SOFTWARE', 'NETWORK', 'OTHER'].includes(rawType) ? rawType : 'OTHER';
    const description = req.body?.description ? String(req.body.description).trim().slice(0, 1000) : null;
    const c = await AssetCategory.create({ name, type, description });
    res.status(201).json({ success: true, data: c });
  } catch (err) { next(err); }
});

router.put('/asset-categories/:id', async (req, res, next) => {
  try {
    const c = await AssetCategory.findByPk(req.params.id);
    if (!c) return res.status(404).json({ success: false, message: 'Not found' });
    const updates = {};
    if (req.body?.name !== undefined) updates.name = String(req.body.name).trim().slice(0, 100);
    if (req.body?.type !== undefined) {
      const rawType = String(req.body.type).trim().toUpperCase();
      if (['HARDWARE', 'SOFTWARE', 'NETWORK', 'OTHER'].includes(rawType)) updates.type = rawType;
    }
    if (req.body?.description !== undefined) updates.description = req.body.description ? String(req.body.description).trim().slice(0, 1000) : null;
    await c.update(updates);
    res.json({ success: true, data: c });
  } catch (err) { next(err); }
});

router.delete('/asset-categories/:id', async (req, res, next) => {
  try {
    const used = await sequelize.models.Asset.count({ where: { category_id: req.params.id } });
    if (used > 0) {
      return res.status(409).json({ success: false, message: 'Cannot delete: used by ' + used + ' assets' });
    }
    await AssetCategory.destroy({ where: { id: req.params.id } });
    res.json({ success: true });
  } catch (err) { next(err); }
});

// =============================================================================
// ITEM CATEGORIES
// =============================================================================
router.get('/item-categories', async (req, res, next) => {
  try {
    const [[rows], usageMap] = await Promise.all([
      sequelize.query('SELECT * FROM item_categories ORDER BY name ASC'),
      fetchGroupedUsageMap('SELECT category_id as ref_id, COUNT(*) as used_count FROM inventory_items WHERE deleted_at IS NULL GROUP BY category_id'),
    ]);
    const data = rows.map(r => Object.assign({}, r, {
      used_count: usageMap.get(Number(r.id)) || 0,
    }));
    res.json({ success: true, data });
  } catch (err) { next(err); }
});

router.post('/item-categories', async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim().slice(0, 100);
    if (!name) return res.status(400).json({ success: false, message: 'Item category name is required.' });
    const description = req.body?.description ? String(req.body.description).trim().slice(0, 500) : null;
    const color = /^#[0-9A-Fa-f]{6}$/.test(String(req.body?.color || '')) ? String(req.body.color).trim() : '#1565C0';
    const [result] = await sequelize.query(
      'INSERT INTO item_categories (name, description, color) VALUES (?, ?, ?)',
      { replacements: [name, description, color] }
    );
    const [rows] = await sequelize.query(
      'SELECT * FROM item_categories WHERE id = ?',
      { replacements: [result] }
    );
    res.status(201).json({ success: true, data: rows[0] });
  } catch (err) { next(err); }
});

router.put('/item-categories/:id', async (req, res, next) => {
  try {
    const [existingRows] = await sequelize.query(
      'SELECT * FROM item_categories WHERE id = ?',
      { replacements: [req.params.id] }
    );
    if (!existingRows.length) {
      return res.status(404).json({ success: false, message: 'Item category not found' });
    }
    const current = existingRows[0];
    const name = req.body?.name !== undefined ? String(req.body.name || '').trim().slice(0, 100) : current.name;
    if (!name) return res.status(400).json({ success: false, message: 'Item category name is required.' });
    const description = req.body?.description !== undefined
      ? (req.body.description ? String(req.body.description).trim().slice(0, 500) : null)
      : current.description;
    const color = req.body?.color !== undefined && /^#[0-9A-Fa-f]{6}$/.test(String(req.body.color))
      ? String(req.body.color).trim()
      : (current.color || '#1565C0');
    await sequelize.query(
      'UPDATE item_categories SET name = ?, description = ?, color = ? WHERE id = ?',
      { replacements: [name, description, color, req.params.id] }
    );
    const [rows] = await sequelize.query(
      'SELECT * FROM item_categories WHERE id = ?',
      { replacements: [req.params.id] }
    );
    res.json({ success: true, data: rows[0] });
  } catch (err) { next(err); }
});

router.delete('/item-categories/:id', async (req, res, next) => {
  try {
    const [used] = await sequelize.query(
      'SELECT COUNT(*) as c FROM inventory_items WHERE category_id = ?',
      { replacements: [req.params.id] }
    );
    if (used[0].c > 0) {
      return res.status(409).json({ success: false, message: 'Cannot delete: used by ' + used[0].c + ' items' });
    }
    await sequelize.query(
      'DELETE FROM item_categories WHERE id = ?',
      { replacements: [req.params.id] }
    );
    res.json({ success: true });
  } catch (err) { next(err); }
});

// =============================================================================
// WIKI CATEGORIES
// =============================================================================
router.get('/wiki-categories', async (req, res, next) => {
  try {
    const [cats, usageMap] = await Promise.all([
      WikiCategory.findAll({ order: [['sort_order', 'ASC'], ['name', 'ASC']] }),
      fetchGroupedUsageMap('SELECT category_id as ref_id, COUNT(*) as used_count FROM wiki_articles GROUP BY category_id'),
    ]);
    const data = cats.map(c => Object.assign({}, c.get({ plain: true }), {
      used_count: usageMap.get(Number(c.id)) || 0,
    }));
    res.json({ success: true, data });
  } catch (err) { next(err); }
});

router.post('/wiki-categories', async (req, res, next) => {
  try {
    const { error, data } = sanitizeCategoryPayload(req.body, { isCreate: true });
    if (error) return res.status(400).json({ success: false, message: error });
    const baseSlug = slugify(data.name) || 'category';
    let slug = baseSlug;
    let suffix = 1;
    while (await WikiCategory.findOne({ where: { slug } })) {
      slug = `${baseSlug.slice(0, 140)}-${suffix++}`;
    }
    const c = await WikiCategory.create({ ...data, slug });
    res.status(201).json({ success: true, data: c });
  } catch (err) { next(err); }
});

router.put('/wiki-categories/:id', async (req, res, next) => {
  try {
    const c = await WikiCategory.findByPk(req.params.id);
    if (!c) return res.status(404).json({ success: false, message: 'Not found' });
    const { error, data } = sanitizeCategoryPayload(req.body, { isCreate: false, categoryId: c.id });
    if (error) return res.status(400).json({ success: false, message: error });
    const updates = { ...data };
    if (updates.name) {
      const baseSlug = slugify(updates.name) || 'category';
      let slug = baseSlug;
      let suffix = 1;
      while (await WikiCategory.findOne({ where: { slug, id: { [Op.ne]: c.id } } })) {
        slug = `${baseSlug.slice(0, 140)}-${suffix++}`;
      }
      updates.slug = slug;
    }
    await c.update(updates);
    res.json({ success: true, data: c });
  } catch (err) { next(err); }
});

router.delete('/wiki-categories/:id', async (req, res, next) => {
  try {
    const [usedArticles, childCategories] = await Promise.all([
      sequelize.models.WikiArticle.count({ where: { category_id: req.params.id } }),
      WikiCategory.count({ where: { parent_id: req.params.id } })
    ]);
    if (usedArticles > 0) {
      return res.status(409).json({ success: false, message: 'Cannot delete: used by ' + usedArticles + ' articles' });
    }
    if (childCategories > 0) {
      return res.status(409).json({ success: false, message: 'Cannot delete: has ' + childCategories + ' subcategories' });
    }
    await WikiCategory.destroy({ where: { id: req.params.id } });
    res.json({ success: true });
  } catch (err) { next(err); }
});

// =============================================================================
// WAREHOUSE LOCATIONS
// =============================================================================
router.get('/warehouse-locations', async (req, res, next) => {
  try {
    const [[rows], usageMap] = await Promise.all([
      sequelize.query('SELECT * FROM warehouse_locations ORDER BY name ASC'),
      fetchGroupedUsageMap('SELECT location_id as ref_id, COUNT(*) as used_count FROM inventory_items WHERE deleted_at IS NULL GROUP BY location_id'),
    ]);
    const data = rows.map(r => Object.assign({}, r, {
      used_count: usageMap.get(Number(r.id)) || 0,
    }));
    res.json({ success: true, data });
  } catch (err) { next(err); }
});

router.post('/warehouse-locations', async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim().slice(0, 100);
    const code = String(req.body?.code || '').trim().toUpperCase().slice(0, 30);
    if (!name || !code) {
      return res.status(400).json({ success: false, message: 'Location name and code are required.' });
    }
    const description = req.body?.description ? String(req.body.description).trim().slice(0, 500) : null;
    const [result] = await sequelize.query(
      'INSERT INTO warehouse_locations (name, code, description, is_active) VALUES (?, ?, ?, 1)',
      { replacements: [name, code, description] }
    );
    const [rows] = await sequelize.query(
      'SELECT * FROM warehouse_locations WHERE id = ?',
      { replacements: [result] }
    );
    res.status(201).json({ success: true, data: rows[0] });
  } catch (err) { next(err); }
});

router.put('/warehouse-locations/:id', async (req, res, next) => {
  try {
    const [existingRows] = await sequelize.query(
      'SELECT * FROM warehouse_locations WHERE id = ?',
      { replacements: [req.params.id] }
    );
    if (!existingRows.length) {
      return res.status(404).json({ success: false, message: 'Location not found' });
    }
    const current = existingRows[0];
    const name = req.body?.name !== undefined ? String(req.body.name || '').trim().slice(0, 100) : current.name;
    const code = req.body?.code !== undefined ? String(req.body.code || '').trim().toUpperCase().slice(0, 30) : current.code;
    if (!name || !code) {
      return res.status(400).json({ success: false, message: 'Location name and code are required.' });
    }
    const description = req.body?.description !== undefined
      ? (req.body.description ? String(req.body.description).trim().slice(0, 500) : null)
      : current.description;
    const isActive = req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : current.is_active;
    await sequelize.query(
      'UPDATE warehouse_locations SET name=?, code=?, description=?, is_active=? WHERE id=?',
      { replacements: [name, code, description, isActive, req.params.id] }
    );
    const [rows] = await sequelize.query(
      'SELECT * FROM warehouse_locations WHERE id = ?',
      { replacements: [req.params.id] }
    );
    res.json({ success: true, data: rows[0] });
  } catch (err) { next(err); }
});

router.patch('/warehouse-locations/:id/toggle', async (req, res, next) => {
  try {
    const [existing] = await sequelize.query(
      'SELECT id, is_active FROM warehouse_locations WHERE id = ?',
      { replacements: [req.params.id] }
    );
    if (!existing.length) {
      return res.status(404).json({ success: false, message: 'Location not found' });
    }
    const nextActive = existing[0].is_active ? 0 : 1;
    await sequelize.query(
      'UPDATE warehouse_locations SET is_active = ? WHERE id = ?',
      { replacements: [nextActive, req.params.id] }
    );
    res.json({ success: true, data: { is_active: Boolean(nextActive) } });
  } catch (err) { next(err); }
});

router.delete('/warehouse-locations/:id', async (req, res, next) => {
  try {
    const [used] = await sequelize.query(
      'SELECT COUNT(*) as c FROM inventory_items WHERE location_id = ?',
      { replacements: [req.params.id] }
    );
    if (used[0].c > 0) {
      return res.status(409).json({ success: false, message: 'Cannot delete: used by ' + used[0].c + ' items' });
    }
    await sequelize.query(
      'DELETE FROM warehouse_locations WHERE id = ?',
      { replacements: [req.params.id] }
    );
    res.json({ success: true });
  } catch (err) { next(err); }
});

// =============================================================================
// TABLE CUSTOMIZATION
// =============================================================================
router.get('/schema/tables', async (req, res, next) => {
  try {
    const [rows] = await sequelize.query(
      `SELECT TABLE_NAME as table_name
       FROM INFORMATION_SCHEMA.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
       ORDER BY TABLE_NAME ASC`
    );

    const data = rows
      .filter(r => CUSTOMIZABLE_TABLES.has(r.table_name))
      .map(r => ({ table_name: r.table_name }));

    res.json({ success: true, data });
  } catch (err) { next(err); }
});

router.get('/schema/tables/:table/columns', async (req, res, next) => {
  try {
    const tableName = req.params.table;
    assertCustomizableTable(tableName);

    await ensureCustomizationPrefsTable();
    const columns = await getColumnMetadata(tableName);

    const [prefs] = await sequelize.query(
      `SELECT column_name, label, is_visible, display_order, width
       FROM ui_table_column_preferences
       WHERE table_name = ?`,
      { replacements: [tableName] }
    );

    const prefMap = new Map(prefs.map(p => [p.column_name, p]));

    const data = columns.map(col => {
      const pref = prefMap.get(col.column_name);
      return Object.assign({}, col, {
        label: pref ? pref.label : null,
        is_visible: pref ? !!pref.is_visible : true,
        display_order: pref ? Number(pref.display_order) : Number(col.ordinal_position),
        width: pref ? pref.width : null,
      });
    });

    res.json({ success: true, data });
  } catch (err) { next(err); }
});

router.post('/schema/tables/:table/columns', async (req, res, next) => {
  try {
    const tableName = req.params.table;
    assertCustomizableTable(tableName);

    const name = validateIdentifier(req.body.name, 'column');
    const after = req.body.after ? validateIdentifier(req.body.after, 'after column') : null;
    const nullable = req.body.nullable !== false;
    const columnTypeSql = buildColumnTypeSql(req.body.type, req.body.length);
    const nullSql = nullable ? 'NULL' : 'NOT NULL';
    const defaultSql = buildDefaultSql(req.body.defaultValue);
    const afterSql = after ? ' AFTER `' + after + '`' : '';

    await sequelize.query(
      `ALTER TABLE \`${tableName}\` ADD COLUMN \`${name}\` ${columnTypeSql} ${nullSql} ${defaultSql}${afterSql}`
    );

    await ensureCustomizationPrefsTable();
    await sequelize.query(
      `INSERT INTO ui_table_column_preferences (table_name, column_name, label, is_visible, display_order)
       VALUES (?, ?, ?, 1, 999)
       ON DUPLICATE KEY UPDATE label = VALUES(label), is_visible = VALUES(is_visible)`,
      { replacements: [tableName, name, req.body.label || null] }
    );

    const columns = await getColumnMetadata(tableName);
    res.status(201).json({ success: true, data: columns.find(c => c.column_name === name) || null });
  } catch (err) { next(err); }
});

router.patch('/schema/tables/:table/columns/:column', async (req, res, next) => {
  try {
    const tableName = req.params.table;
    assertCustomizableTable(tableName);

    const currentColumn = validateIdentifier(req.params.column, 'column');
    const newName = req.body.newName ? validateIdentifier(req.body.newName, 'new column') : currentColumn;

    if (SYSTEM_COLUMN_DENYLIST.has(currentColumn) || isCoreModelColumn(tableName, currentColumn)) {
      return res.status(400).json({ success: false, message: 'Core system columns cannot be modified.' });
    }

    const [existingRows] = await sequelize.query(
      `SELECT COLUMN_NAME, COLUMN_KEY, EXTRA
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      { replacements: [tableName, currentColumn] }
    );

    if (!existingRows.length) {
      return res.status(404).json({ success: false, message: 'Column not found' });
    }

    const existing = existingRows[0];
    if (existing.COLUMN_KEY === 'PRI' || String(existing.EXTRA || '').includes('auto_increment')) {
      return res.status(400).json({ success: false, message: 'Primary key columns cannot be modified' });
    }

    const columnTypeSql = buildColumnTypeSql(req.body.type, req.body.length);
    const nullable = req.body.nullable !== false;
    const nullSql = nullable ? 'NULL' : 'NOT NULL';
    const defaultSql = buildDefaultSql(req.body.defaultValue);

    await sequelize.query(
      `ALTER TABLE \`${tableName}\` CHANGE COLUMN \`${currentColumn}\` \`${newName}\` ${columnTypeSql} ${nullSql} ${defaultSql}`
    );

    await ensureCustomizationPrefsTable();
    if (newName !== currentColumn) {
      await sequelize.query(
        `UPDATE ui_table_column_preferences
         SET column_name = ?
         WHERE table_name = ? AND column_name = ?`,
        { replacements: [newName, tableName, currentColumn] }
      );
    }

    if (req.body.label !== undefined) {
      await sequelize.query(
        `INSERT INTO ui_table_column_preferences (table_name, column_name, label, is_visible, display_order)
         VALUES (?, ?, ?, 1, 999)
         ON DUPLICATE KEY UPDATE label = VALUES(label)`,
        { replacements: [tableName, newName, req.body.label || null] }
      );
    }

    const columns = await getColumnMetadata(tableName);
    res.json({ success: true, data: columns.find(c => c.column_name === newName) || null });
  } catch (err) { next(err); }
});

router.delete('/schema/tables/:table/columns/:column', async (req, res, next) => {
  try {
    const tableName = req.params.table;
    assertCustomizableTable(tableName);
    const column = validateIdentifier(req.params.column, 'column');

    if (SYSTEM_COLUMN_DENYLIST.has(column) || isCoreModelColumn(tableName, column)) {
      return res.status(400).json({ success: false, message: 'Core system columns cannot be deleted.' });
    }

    const [existingRows] = await sequelize.query(
      `SELECT COLUMN_NAME, COLUMN_KEY, EXTRA
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      { replacements: [tableName, column] }
    );

    if (!existingRows.length) {
      return res.status(404).json({ success: false, message: 'Column not found' });
    }

    const existing = existingRows[0];
    if (existing.COLUMN_KEY === 'PRI' || String(existing.EXTRA || '').includes('auto_increment')) {
      return res.status(400).json({ success: false, message: 'Primary key columns cannot be deleted' });
    }

    await sequelize.query(`ALTER TABLE \`${tableName}\` DROP COLUMN \`${column}\``);

    await ensureCustomizationPrefsTable();
    await sequelize.query(
      `DELETE FROM ui_table_column_preferences WHERE table_name = ? AND column_name = ?`,
      { replacements: [tableName, column] }
    );

    res.json({ success: true });
  } catch (err) { next(err); }
});

router.put('/schema/tables/:table/preferences', async (req, res, next) => {
  try {
    const tableName = req.params.table;
    assertCustomizableTable(tableName);

    const columns = Array.isArray(req.body.columns) ? req.body.columns : [];
    await ensureCustomizationPrefsTable();

    for (const c of columns) {
      const colName = validateIdentifier(c.column_name, 'column');
      const order = Number.isFinite(Number(c.display_order)) ? Number(c.display_order) : 0;
      await sequelize.query(
        `INSERT INTO ui_table_column_preferences
          (table_name, column_name, label, is_visible, display_order, width)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
          label = VALUES(label),
          is_visible = VALUES(is_visible),
          display_order = VALUES(display_order),
          width = VALUES(width)`,
        {
          replacements: [
            tableName,
            colName,
            c.label || null,
            c.is_visible === false ? 0 : 1,
            order,
            c.width || null,
          ]
        }
      );
    }

    const [prefs] = await sequelize.query(
      `SELECT column_name, label, is_visible, display_order, width
       FROM ui_table_column_preferences
       WHERE table_name = ?
       ORDER BY display_order ASC, column_name ASC`,
      { replacements: [tableName] }
    );

    res.json({ success: true, data: prefs });
  } catch (err) { next(err); }
});

router.get('/ui-sections/catalog', async (req, res, next) => {
  try {
    res.json({ success: true, data: UI_SECTION_CATALOG });
  } catch (err) { next(err); }
});

router.get('/ui-navigation/catalog', async (req, res, next) => {
  try {
    res.json({ success: true, data: NAV_SECTION_CATALOG });
  } catch (err) { next(err); }
});

router.get('/ui-navigation/access', async (req, res, next) => {
  try {
    await ensureSectionAccessPrefsTable();

    const target = await resolveAccessTarget(req.query.target, req.query.role, req.query.user_id);

    const [globalRows] = await sequelize.query(
      `SELECT section_key, is_visible
       FROM ui_section_access_preferences
       WHERE subject_type = 'global' AND subject_key = 'ALL'`,
      { replacements: [] }
    );

    let roleRows = [];
    if (target.role_name && target.role_name !== 'ALL') {
      const [rows] = await sequelize.query(
        `SELECT section_key, is_visible
         FROM ui_section_access_preferences
         WHERE subject_type = 'role' AND subject_key = ?`,
        { replacements: [target.role_name] }
      );
      roleRows = rows;
    }

    let userRows = [];
    if (target.user_id) {
      const [rows] = await sequelize.query(
        `SELECT section_key, is_visible
         FROM ui_section_access_preferences
         WHERE subject_type = 'user' AND subject_key = ?`,
        { replacements: [String(target.user_id)] }
      );
      userRows = rows;
    }

    res.json({
      success: true,
      data: {
        target_type: target.target_type,
        role_name: target.role_name,
        user_id: target.user_id,
        sections: buildEffectiveSectionAccessRows(globalRows, roleRows, userRows)
      }
    });
  } catch (err) { next(err); }
});

router.put('/ui-navigation/access', async (req, res, next) => {
  try {
    await ensureSectionAccessPrefsTable();

    const target = await resolveAccessTarget(req.body.target || req.query.target, req.body.role_name || req.query.role, req.body.user_id || req.query.user_id);
    const sections = Array.isArray(req.body.sections) ? req.body.sections : [];

    for (const section of sections) {
      const sectionKey = assertNavSection(section.section_key);
      await sequelize.query(
        `INSERT INTO ui_section_access_preferences
          (section_key, subject_type, subject_key, is_visible)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           is_visible = VALUES(is_visible)`,
        {
          replacements: [
            sectionKey,
            target.subject_type,
            target.subject_key,
            section.is_visible === false ? 0 : 1
          ]
        }
      );
    }

    const [rows] = await sequelize.query(
      `SELECT section_key, is_visible
       FROM ui_section_access_preferences
       WHERE subject_type = ? AND subject_key = ?
       ORDER BY section_key ASC`,
      { replacements: [target.subject_type, target.subject_key] }
    );

    res.json({
      success: true,
      data: rows,
      target_type: target.target_type,
      role_name: target.role_name,
      user_id: target.user_id
    });
  } catch (err) { next(err); }
});

router.delete('/ui-navigation/access', async (req, res, next) => {
  try {
    await ensureSectionAccessPrefsTable();

    const target = await resolveAccessTarget(req.query.target, req.query.role, req.query.user_id);
    const sectionKey = req.query.section_key ? assertNavSection(req.query.section_key) : null;

    if (sectionKey) {
      await sequelize.query(
        `DELETE FROM ui_section_access_preferences
         WHERE subject_type = ? AND subject_key = ? AND section_key = ?`,
        { replacements: [target.subject_type, target.subject_key, sectionKey] }
      );
    } else {
      await sequelize.query(
        `DELETE FROM ui_section_access_preferences
         WHERE subject_type = ? AND subject_key = ?`,
        { replacements: [target.subject_type, target.subject_key] }
      );
    }

    res.json({ success: true, section_key: sectionKey || null });
  } catch (err) { next(err); }
});

router.get('/ui-sections/:section/preferences', async (req, res, next) => {
  try {
    const sectionKey = assertCatalogSection(req.params.section);
    const roleName = normalizeRoleName(req.query.role);
    await ensureSectionPrefsTable();
    await ensureSectionRolePrefsTable();

    const [globalRows] = await sequelize.query(
      `SELECT section_key, scope, field_key, label, is_visible, display_order
       FROM ui_section_field_preferences
       WHERE section_key = ?
       ORDER BY scope ASC, display_order ASC, field_key ASC`,
      { replacements: [sectionKey] }
    );

    let roleRows = [];
    if (roleName !== 'ALL') {
      const [rows] = await sequelize.query(
        `SELECT section_key, scope, field_key, label, is_visible, display_order
         FROM ui_section_field_role_preferences
         WHERE section_key = ? AND role_name = ?
         ORDER BY scope ASC, display_order ASC, field_key ASC`,
        { replacements: [sectionKey, roleName] }
      );
      roleRows = rows;
    }

    const tableRows = buildEffectiveScopeRows(
      UI_SECTION_CATALOG[sectionKey].table,
      globalRows.filter(r => r.scope === 'table'),
      roleRows.filter(r => r.scope === 'table')
    );
    const formRows = buildEffectiveScopeRows(
      UI_SECTION_CATALOG[sectionKey].form,
      globalRows.filter(r => r.scope === 'form'),
      roleRows.filter(r => r.scope === 'form')
    );

    res.json({
      success: true,
      data: {
        section_key: sectionKey,
        role_name: roleName,
        table: tableRows,
        form: formRows,
        defaults: UI_SECTION_CATALOG[sectionKey]
      }
    });
  } catch (err) { next(err); }
});

router.put('/ui-sections/:section/preferences', async (req, res, next) => {
  try {
    const sectionKey = assertCatalogSection(req.params.section);
    const scope = normalizeScope(req.body.scope);
    const fields = Array.isArray(req.body.fields) ? req.body.fields : [];
    const roleName = normalizeRoleName(req.body.role_name || req.query.role);

    await ensureSectionPrefsTable();
    await ensureSectionRolePrefsTable();

    const targetTable = roleName === 'ALL' ? 'ui_section_field_preferences' : 'ui_section_field_role_preferences';

    for (const [index, field] of fields.entries()) {
      const fieldKey = validateIdentifier(field.field_key, 'field');
      const order = Number.isFinite(Number(field.display_order)) ? Number(field.display_order) : index + 1;
      if (targetTable === 'ui_section_field_preferences') {
        await sequelize.query(
          `INSERT INTO ui_section_field_preferences
            (section_key, scope, field_key, label, is_visible, display_order)
           VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             label = VALUES(label),
             is_visible = VALUES(is_visible),
             display_order = VALUES(display_order)`,
          {
            replacements: [
              sectionKey,
              scope,
              fieldKey,
              field.label || null,
              field.is_visible === false ? 0 : 1,
              order
            ]
          }
        );
      } else {
        await sequelize.query(
          `INSERT INTO ui_section_field_role_preferences
            (section_key, scope, role_name, field_key, label, is_visible, display_order)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             label = VALUES(label),
             is_visible = VALUES(is_visible),
             display_order = VALUES(display_order)`,
          {
            replacements: [
              sectionKey,
              scope,
              roleName,
              fieldKey,
              field.label || null,
              field.is_visible === false ? 0 : 1,
              order
            ]
          }
        );
      }
    }

    let rows;
    if (targetTable === 'ui_section_field_preferences') {
      [rows] = await sequelize.query(
        `SELECT section_key, scope, field_key, label, is_visible, display_order
         FROM ui_section_field_preferences
         WHERE section_key = ? AND scope = ?
         ORDER BY display_order ASC, field_key ASC`,
        { replacements: [sectionKey, scope] }
      );
    } else {
      [rows] = await sequelize.query(
        `SELECT section_key, scope, role_name, field_key, label, is_visible, display_order
         FROM ui_section_field_role_preferences
         WHERE section_key = ? AND scope = ? AND role_name = ?
         ORDER BY display_order ASC, field_key ASC`,
        { replacements: [sectionKey, scope, roleName] }
      );
    }

    res.json({ success: true, data: rows, role_name: roleName });
  } catch (err) { next(err); }
});

router.delete('/ui-sections/:section/preferences', async (req, res, next) => {
  try {
    const sectionKey = assertCatalogSection(req.params.section);
    const scope = normalizeScope(req.query.scope);
    const roleName = normalizeRoleName(req.query.role);

    await ensureSectionPrefsTable();
    await ensureSectionRolePrefsTable();

    if (roleName === 'ALL') {
      await sequelize.query(
        `DELETE FROM ui_section_field_preferences WHERE section_key = ? AND scope = ?`,
        { replacements: [sectionKey, scope] }
      );
    } else {
      await sequelize.query(
        `DELETE FROM ui_section_field_role_preferences WHERE section_key = ? AND scope = ? AND role_name = ?`,
        { replacements: [sectionKey, scope, roleName] }
      );
    }

    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
