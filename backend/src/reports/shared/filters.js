// =============================================================================
// reports/shared/filters.js — Filters offered in the report dialog
// -----------------------------------------------------------------------------
// The names are the same as the query parameters of the pages, so a page can open a report
// with the filters the user already chose.
// =============================================================================

const { Op } = require('sequelize');
const { Simulator, User } = require('../../models');
const { LABELS, personName } = require('../format');
const { loadDevices } = require('./testing-data');

const optionsOf = (labels) => Object.entries(labels).map(([value, label]) => ({ value, label }));

/** The dialog calls an empty choice "All", or `none` when the filter has one. */
const select = (key, label, options) => ({ key, label, type: 'select', options });

/** A filter on a stored code, with the names of LABELS. */
const codes = (key, label, group) => select(key, label, optionsOf(LABELS[group]));

const search = (key = 'search', label = 'Text') => ({ key, label, type: 'search' });

/** A filter the dialog shows only when the page that opened the report uses it. */
const extra = (filter) => ({ ...filter, extra: true });

const deviceKind = () => select('station_kind', 'Device type', optionsOf(LABELS.stations));

const devices = async ({ withOther = false } = {}) => {
  const rows = withOther ? await Simulator.findAll({ order: [['bay_code', 'ASC']] }) : await loadDevices();
  return select('simulator_id', 'Device', rows.map((d) => ({ value: String(d.id), label: d.bay_code })));
};

const people = async (key, label, extra = []) => {
  const users = await User.findAll({
    where: { is_active: true, id: { [Op.gt]: 0 } }, attributes: ['id', 'first_name', 'last_name', 'username'],
    order: [['first_name', 'ASC'], ['last_name', 'ASC']]
  });
  return select(key, label, [...extra, ...users.map((u) => ({ value: String(u.id), label: personName(u, u.username) }))]);
};

const departments = async () => {
  const rows = await User.findAll({ attributes: ['department'], group: ['department'], raw: true });
  const names = rows.map((r) => String(r.department || '').trim()).filter(Boolean).sort();
  return select('department', 'Department', names.map((n) => ({ value: n, label: n })));
};

/**
 * Values of the request that match the filters of a report. Anything else is ignored: it
 * would otherwise give an empty report without saying why.
 */
const readFilters = (filters, query) => {
  const values = {};
  const texts = [];
  for (const filter of filters) {
    const raw = String(query[filter.key] ?? '').trim();
    if (!raw) continue;
    if (filter.type === 'search') {
      values[filter.key] = raw.slice(0, 100);
      texts.push(`${filter.label}: "${values[filter.key]}"`);
      continue;
    }
    const option = filter.options.find((o) => o.value.toLowerCase() === raw.toLowerCase());
    if (!option) continue;
    values[filter.key] = option.value;
    texts.push(`${filter.label}: ${option.label}`);
  }
  return { values, text: texts.join('; ') };
};

/** `LIKE` pattern with the wildcards of the user's text taken literally. */
const like = (text) => ({ [Op.like]: `%${String(text).replace(/[\\%_]/g, '\\$&')}%` });

module.exports = { select, codes, search, extra, deviceKind, devices, people, departments, readFilters, like };
