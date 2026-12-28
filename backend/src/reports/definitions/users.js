// The accounts of the platform: who can do what, and which accounts to check.

const { Op } = require('sequelize');
const doc = require('../document');
const { fmtDate, humanize, personName, plural } = require('../format');
const { Role, User } = require('../../models');
const filters = require('../shared/filters');
const s = require('../shared/sections');

/** Accounts not used for this long should be closed or confirmed. */
const UNUSED_DAYS = 90;

module.exports = {
  id: 'users',
  title: 'User Accounts Report',
  description: 'Accounts by role and department, and accounts to check.',
  group: 'Administration',
  sections: ['admin'],
  roles: ['admin', 'manager'],
  filters: async () => [
    filters.select('role', 'Role', (await Role.findAll({ order: [['id', 'ASC']] })).map((r) => ({ value: r.name, label: humanize(r.name) }))),
    filters.select('status', 'Status', [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Not active' }]),
    await filters.departments(),
    filters.search()
  ],

  async build(ctx) {
    const { filters: f } = ctx;
    const where = {};
    if (f.status) where.is_active = f.status === 'active';
    if (f.department) where.department = f.department;
    if (f.search) where[Op.or] = ['username', 'email', 'first_name', 'last_name', 'department', 'job_title'].map((key) => ({ [key]: filters.like(f.search) }));
    const [users, roles] = await Promise.all([
      User.findAll({
        where, attributes: { exclude: ['password_hash'] },
        include: [{ model: Role, as: 'role', attributes: ['id', 'name'], ...(f.role ? { where: { name: f.role } } : {}), required: Boolean(f.role) }],
        order: [['first_name', 'ASC'], ['last_name', 'ASC']]
      }),
      Role.findAll({ order: [['id', 'ASC']] })
    ]);
    const rows = users.map((u) => {
      const days = u.last_login ? Math.floor((ctx.now - new Date(u.last_login)) / 86400000) : null;
      return {
        name: personName(u, u.username), username: u.username, email: u.email, phone: u.phone || '', role: humanize(u.role?.name), roleName: u.role?.name, department: u.department || '', job: u.job_title || '',
        active: Boolean(u.is_active), status: u.is_active ? 'Active' : 'Not active', last: u.last_login, days, created: u.created_at, mustChange: Boolean(u.must_change_password),
        certifications: Array.isArray(u.certifications) ? u.certifications.join(', ') : ''
      };
    });
    const active = rows.filter((r) => r.active);
    const never = active.filter((r) => !r.last);
    const unused = active.filter((r) => r.days !== null && r.days >= UNUSED_DAYS);
    const temporary = active.filter((r) => r.mustChange);
    const admins = active.filter((r) => r.roleName === 'admin');
    const group = (key, names) => names.map((name) => {
      const list = rows.filter((r) => (r[key] || 'Not specified') === name);
      return { name, total: list.length, active: list.filter((r) => r.active).length, people: list.filter((r) => r.active).map((r) => r.name).join(', ') };
    }).filter((g) => g.total);
    const groupColumns = (name) => [{ key: 'name', label: name }, { key: 'total', label: 'Accounts', type: 'number' }, { key: 'active', label: 'Active', type: 'number' }, { key: 'people', label: 'People' }];
    const checks = [
      ...never.map((r) => ({ ...r, reason: 'Never signed in' })), ...unused.map((r) => ({ ...r, reason: `Not used for ${r.days} days` })), ...temporary.map((r) => ({ ...r, reason: 'Still has a temporary password' }))
    ].sort((a, b) => a.name.localeCompare(b.name));

    return {
      sections: [
        s.summary([
          [doc.bold(plural(active.length, 'active account')), ` of ${rows.length}, ${plural(admins.length, 'administrator')} among them.`]
        ], [
          admins.length === 1 && !Object.keys(f).length && { text: 'Only one administrator: if this person is away, nobody can manage the platform', level: 'Medium', section: 'roles' },
          unused.length && { text: `${plural(unused.length, 'account has', 'accounts have')} not been used for ${UNUSED_DAYS} days`, level: 'Medium', section: 'checks' },
          never.length && { text: `${plural(never.length, 'account has', 'accounts have')} never been used`, level: 'Low', section: 'checks' },
          temporary.length && { text: `${plural(temporary.length, 'account still has', 'accounts still have')} a temporary password`, level: 'Low', section: 'checks' }
        ]),
        s.scope(ctx, {
          covers: `This report covers ${plural(rows.length, 'account')} of the platform.`,
          rules: [`An account should be checked when nobody has signed in for ${UNUSED_DAYS} days, or ever.`, 'An account that is not active cannot sign in, but its past activity is kept.']
        }),
        s.section('roles', 'Accounts by role', [doc.table(groupColumns('Role'), group('role', roles.map((r) => humanize(r.name))), { compact: false, empty: 'No accounts.' })]),
        s.section('departments', 'Accounts by department', [doc.table(groupColumns('Department'), group('department', [...new Set(rows.map((r) => r.department || 'Not specified'))].sort()), { compact: false, empty: 'No accounts.' })]),
        s.section('checks', 'Accounts to check', [
          doc.table([
            { key: 'name', label: 'Person' }, { key: 'role', label: 'Role' }, { key: 'reason', label: 'Why' }, { key: 'last', label: 'Last access', type: 'date' }, { key: 'created', label: 'Created', type: 'date' }
          ], checks, { empty: 'Every active account is in use.' })
        ]),
        s.appendix('All accounts', [
          { key: 'name', label: 'Person' }, { key: 'username', label: 'Username' }, { key: 'role', label: 'Role' }, { key: 'department', label: 'Department' }, { key: 'status', label: 'Status' }, { key: 'access', label: 'Last access' }
        ], rows.map((r) => ({ ...r, access: r.last ? fmtDate(r.last) : 'Never' })), { empty: 'No accounts.' })
      ],
      sheets: [{ name: 'Accounts', columns: [
        { key: 'name', label: 'Person' }, { key: 'username', label: 'Username' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }, { key: 'role', label: 'Role' }, { key: 'department', label: 'Department' }, { key: 'job', label: 'Job title' },
        { key: 'status', label: 'Status' }, { key: 'last', label: 'Last access', type: 'datetime' }, { key: 'created', label: 'Created', type: 'datetime' }, { key: 'certifications', label: 'Qualifications' }
      ], rows }]
    };
  }
};
