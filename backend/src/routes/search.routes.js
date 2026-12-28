const router = require('express').Router();
const { Op, col, fn, where } = require('sequelize');
const {
  Simulator,
  SimulatorDailyLog,
  SimulatorDailyShift,
  SimulatorShiftEntry,
  Shift,
  MaintenanceRecord,
  Asset,
  InventoryItem,
  Task,
  WikiArticle,
  Notification
} = require('../models');
const {
  MIN_QUERY_LENGTH,
  normalizeSearchQuery,
  escapeLikePattern,
  normalizeNavBadges,
  buildSearchGroups
} = require('../services/search-helpers.service');
const { getTasksForDate } = require('../services/planned-recurrence.service');
const { getHiddenSectionKeysForUser } = require('../middleware/section-access.middleware');
const { buildTaskVisibilityWhere } = require('../services/task-payload.service');

const OWN_FIELDS = [
  'test_program', 'test_leader_name', 'mission_name', 'instructor_name',
  'pilot_name', 'copilot_name', 'scenario_code', 'notes'
];

/**
 * Latest test shifts matching the text. The daily sheet creates a READY row for every
 * device and shift, so those match only on what was written in them, not on the device.
 */
function findTestShifts(pattern, limit) {
  const like = { [Op.like]: pattern };
  return SimulatorShiftEntry.findAll({
    where: {
      [Op.or]: [
        ...OWN_FIELDS.map((field) => ({ [field]: like })),
        {
          usage_status: { [Op.ne]: 'READY' },
          [Op.or]: [
            { '$shift.shift_name$': like },
            { '$simulator.code$': like },
            { '$simulator.bay_code$': like },
            { '$simulator.name$': like }
          ]
        }
      ]
    },
    include: [
      {
        model: SimulatorDailyShift,
        as: 'shift',
        required: true,
        attributes: ['id', 'shift_number', 'shift_name'],
        include: [{
          model: SimulatorDailyLog,
          as: 'dailyLog',
          required: true,
          attributes: ['id', 'log_date'],
          where: { station_kind: { [Op.ne]: 'FFS_BAY' } }
        }]
      },
      { model: Simulator, as: 'simulator', required: true, attributes: ['id', 'code', 'bay_code', 'name'] }
    ],
    order: [
      [col('shift.dailyLog.log_date'), 'DESC'],
      [col('shift.shift_number'), 'DESC'],
      ['id', 'ASC']
    ],
    subQuery: false,
    limit
  });
}

// GET /api/search?q=...
router.get('/', async (req, res, next) => {
  try {
    const query = normalizeSearchQuery(req.query.q);
    if (query.length < MIN_QUERY_LENGTH) {
      return res.json({
        success: true,
        data: { query, total: 0, groups: [] }
      });
    }

    const hiddenSections = await getHiddenSectionKeysForUser(req.user);
    const canSee = (key) => !hiddenSections.has(key);
    const isViewer = req.user?.role?.name === 'viewer';

    const pattern = `%${escapeLikePattern(query)}%`;
    const limit = 5;

    const taskVisibilityWhere = buildTaskVisibilityWhere(req.user);

    const [simulators, testShifts, maintenance, assets, inventory, tasks, wiki] = await Promise.all([
      canSee('simulators') ? Simulator.findAll({
        where: {
          station_kind: { [Op.ne]: 'FFS_BAY' },
          [Op.or]: [
            { code: { [Op.like]: pattern } },
            { name: { [Op.like]: pattern } },
            { bay_code: { [Op.like]: pattern } },
            { aircraft_type: { [Op.like]: pattern } },
            { serial_number: { [Op.like]: pattern } },
            { certificate_code: { [Op.like]: pattern } },
            { scheduling_mode: { [Op.like]: pattern } }
          ]
        },
        attributes: ['id', 'code', 'name', 'bay_code', 'aircraft_type', 'qualification_level', 'scheduling_mode', 'status'],
        order: [['bay_code', 'ASC']],
        limit
      }) : Promise.resolve([]),
      canSee('operations') ? findTestShifts(pattern, limit) : Promise.resolve([]),
      canSee('maintenance') ? MaintenanceRecord.findAll({
        where: {
          [Op.or]: [
            { title: { [Op.like]: pattern } },
            { description: { [Op.like]: pattern } },
            { part_number: { [Op.like]: pattern } },
            { broken_serial_number: { [Op.like]: pattern } },
            { new_serial_number: { [Op.like]: pattern } }
          ]
        },
        include: [
          { model: Asset, as: 'asset', attributes: ['id', 'name'], required: false },
          { model: Simulator, as: 'simulator', attributes: ['id', 'bay_code', 'code'], required: false }
        ],
        attributes: ['id', 'title', 'status', 'priority', 'type', 'part_number', 'broken_serial_number', 'new_serial_number'],
        order: [['updated_at', 'DESC']],
        limit
      }) : Promise.resolve([]),
      canSee('maintenance') ? Asset.findAll({
        where: {
          [Op.or]: [
            { name: { [Op.like]: pattern } },
            { serial_number: { [Op.like]: pattern } },
            { location: { [Op.like]: pattern } }
          ]
        },
        attributes: ['id', 'name', 'serial_number', 'location', 'status'],
        order: [['updated_at', 'DESC']],
        limit
      }) : Promise.resolve([]),
      canSee('warehouse') ? InventoryItem.findAll({
        where: {
          is_active: true,
          [Op.or]: [
            { name: { [Op.like]: pattern } },
            { sku: { [Op.like]: pattern } },
            { part_number: { [Op.like]: pattern } },
            { serial_number: { [Op.like]: pattern } },
            { rma_reference: { [Op.like]: pattern } }
          ]
        },
        attributes: ['id', 'name', 'sku', 'part_number', 'serial_number', 'quantity', 'unit', 'reorder_point'],
        order: [['updated_at', 'DESC']],
        limit
      }) : Promise.resolve([]),
      canSee('tasks') ? Task.findAll({
        where: {
          [Op.and]: [
            taskVisibilityWhere,
            {
              [Op.or]: [
                { title: { [Op.like]: pattern } },
                { description: { [Op.like]: pattern } }
              ]
            }
          ]
        },
        attributes: ['id', 'title', 'status', 'priority', 'interval_type'],
        order: [['updated_at', 'DESC']],
        limit
      }) : Promise.resolve([]),
      canSee('wiki') ? WikiArticle.findAll({
        where: {
          ...(isViewer ? { status: 'PUBLISHED' } : {}),
          [Op.or]: [
            { title: { [Op.like]: pattern } },
            { slug: { [Op.like]: pattern } },
            { excerpt: { [Op.like]: pattern } }
          ]
        },
        attributes: ['id', 'title', 'slug', 'excerpt', 'status'],
        order: [['updated_at', 'DESC']],
        limit
      }) : Promise.resolve([])
    ]);

    const groups = buildSearchGroups({
      simulators: simulators.map((r) => r.get({ plain: true })),
      testShifts: testShifts.map((r) => r.get({ plain: true })),
      maintenance: maintenance.map((r) => r.get({ plain: true })),
      assets: assets.map((r) => r.get({ plain: true })),
      inventory: inventory.map((r) => r.get({ plain: true })),
      tasks: tasks.map((r) => r.get({ plain: true })),
      wiki: wiki.map((r) => r.get({ plain: true }))
    });

    const total = groups.reduce((acc, g) => acc + g.items.length, 0);

    res.json({
      success: true,
      data: { query, total, groups }
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/search/nav-badges
router.get('/nav-badges', async (req, res, next) => {
  try {
    const rawDate = String(req.query.date || '').trim();
    const todayStr = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
      ? rawDate
      : new Date().toISOString().slice(0, 10);

    const hiddenSections = await getHiddenSectionKeysForUser(req.user);
    const canSee = (key) => !hiddenSections.has(key);
    const isViewer = req.user?.role?.name === 'viewer';
    const now = new Date();
    const canSeeTestEnvOrOps = canSee('simulators') || canSee('operations');
    const taskVisibilityWhere = buildTaskVisibilityWhere(req.user);

    const [
      simulators,
      todayStationLogs,
      shifts,
      maintenance,
      urgentMaintCount,
      plannedTodayTasks,
      warehouse,
      outOfStockCount,
      tasks,
      urgentTasksCount,
      wiki,
      notifications
    ] = await Promise.all([
      canSee('simulators') ? Simulator.count({
        where: {
          station_kind: { [Op.ne]: 'FFS_BAY' },
          status: { [Op.in]: ['AOG', 'DEGRADED'] }
        }
      }) : Promise.resolve(0),
      canSeeTestEnvOrOps ? SimulatorDailyLog.findAll({
        where: {
          log_date: todayStr,
          station_kind: { [Op.ne]: 'FFS_BAY' }
        },
        include: [{
          model: SimulatorDailyShift,
          as: 'shifts',
          include: [{ model: SimulatorShiftEntry, as: 'entries' }]
        }]
      }).catch(() => []) : Promise.resolve([]),
      canSee('shifts') ? Shift.count({
        where: {
          date: todayStr,
          entry_kind: { [Op.ne]: 'LEAVE' },
          status: { [Op.notIn]: ['ABSENT', 'ON_LEAVE'] }
        }
      }) : Promise.resolve(0),
      canSee('maintenance') ? MaintenanceRecord.count({
        where: { status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS'] } }
      }) : Promise.resolve(0),
      (canSee('dashboard') && canSee('maintenance')) ? MaintenanceRecord.count({
        where: {
          status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS', 'FAILED'] },
          [Op.or]: [
            { priority: { [Op.in]: ['HIGH', 'CRITICAL'] } },
            { severity: 'AOG' },
            { status: 'FAILED' },
            { status: 'SCHEDULED', scheduled_date: { [Op.lt]: now } }
          ]
        }
      }) : Promise.resolve(0),
      canSee('maintenance') ? getTasksForDate(todayStr).catch(() => []) : Promise.resolve([]),
      canSee('warehouse') ? InventoryItem.count({
        where: {
          is_active: true,
          [Op.and]: [where(col('quantity'), '<=', fn('GREATEST', fn('COALESCE', col('reorder_point'), 0), fn('COALESCE', col('min_stock'), 0)))]
        }
      }) : Promise.resolve(0),
      (canSee('dashboard') && canSee('warehouse')) ? InventoryItem.count({
        where: { is_active: true, quantity: { [Op.lte]: 0 } }
      }) : Promise.resolve(0),
      canSee('tasks') ? Task.count({
        where: {
          [Op.and]: [
            taskVisibilityWhere,
            { is_archived: false, status: { [Op.in]: ['TODO', 'IN_PROGRESS', 'REVIEW', 'OVERDUE'] } }
          ]
        }
      }) : Promise.resolve(0),
      (canSee('dashboard') && canSee('tasks')) ? Task.count({
        where: {
          [Op.and]: [
            taskVisibilityWhere,
            { is_archived: false, status: { [Op.in]: ['TODO', 'IN_PROGRESS', 'REVIEW', 'OVERDUE'] } },
            {
              [Op.or]: [
                { due_date: { [Op.lt]: now } },
                { priority: 'CRITICAL' }
              ]
            }
          ]
        }
      }) : Promise.resolve(0),
      (canSee('wiki') && !isViewer) ? WikiArticle.count({
        where: { status: { [Op.in]: ['REVIEW', 'DRAFT'] } }
      }) : Promise.resolve(0),
      Notification.count({
        where: { user_id: req.user.id, is_read: false }
      })
    ]);

    const activeDevicesSet = new Set();
    let activeShiftSessions = 0;
    for (const log of (todayStationLogs || [])) {
      for (const sh of (log.shifts || [])) {
        for (const e of (sh.entries || [])) {
          if (String(e.usage_status || '').toUpperCase() === 'IN_USE') {
            activeShiftSessions += 1;
            if (e.simulator_id) activeDevicesSet.add(Number(e.simulator_id));
          }
        }
      }
    }

    const testEnvironment = canSee('simulators') ? activeDevicesSet.size : 0;
    const operations = canSee('operations') ? activeShiftSessions : 0;
    const plannedMaintenance = (plannedTodayTasks || []).filter(
      (occ) => String(occ.status || 'TODO').toUpperCase() !== 'DONE'
    ).length;
    const dashboard = canSee('dashboard')
      ? (Number(simulators) || 0) + (Number(urgentMaintCount) || 0) + (Number(urgentTasksCount) || 0) + (Number(outOfStockCount) || 0)
      : 0;

    res.json({
      success: true,
      data: normalizeNavBadges({
        dashboard,
        simulators,
        testEnvironment,
        operations,
        shifts,
        maintenance,
        plannedMaintenance,
        warehouse,
        tasks,
        wiki,
        notifications
      })
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
