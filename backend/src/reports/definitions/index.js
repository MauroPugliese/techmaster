// Reports of the platform, in the order of the Reports page.
const DEFINITIONS = [
  require('./centre-status'),
  require('./performance'),
  require('./test-operations'),
  require('./daily-sheet'),
  require('./test-devices'),
  require('./device'),
  require('./qtg'),
  require('./work-orders'),
  require('./planned-maintenance'),
  ...require('./planned-forms'),
  require('./assets'),
  require('./warehouse'),
  require('./roster'),
  require('./tasks'),
  require('./wiki-index'),
  require('./wiki-article'),
  require('./users'),
  require('./audit')
];

module.exports = { DEFINITIONS };
