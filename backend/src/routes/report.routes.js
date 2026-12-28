// =============================================================================
// routes/report.routes.js — Reports: list, preview and file
// -----------------------------------------------------------------------------
//   GET /api/reports                      reports the user can open
//   GET /api/reports/:id/preview          pages (PDF), first rows of the sheets, options
//   GET /api/reports/:id/file?format=pdf  the file: pdf, docx or xlsx
//
// Both take the same options: period, from, to, date, the filters of the report, `record`
// for the reports about one record, `cover=0` and `hide=section,section`.
// Roles and visible sections are checked by the report service.
// =============================================================================

const router = require('express').Router();
const { listReports, buildReport, previewReport, renderReport } = require('../reports/report.service');

const build = (req) => buildReport(req.params.id, { user: req.user, query: req.query, recordId: req.query.record });

router.get('/', async (req, res, next) => {
  try {
    res.json({ success: true, data: await listReports(req.user) });
  } catch (err) { next(err); }
});

router.get('/:id/preview', async (req, res, next) => {
  try {
    res.json({ success: true, data: await previewReport(await build(req)) });
  } catch (err) { next(err); }
});

router.get('/:id/file', async (req, res, next) => {
  try {
    const file = await renderReport(await build(req), String(req.query.format || 'pdf').toLowerCase());
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.buffer);
  } catch (err) { next(err); }
});

module.exports = router;
