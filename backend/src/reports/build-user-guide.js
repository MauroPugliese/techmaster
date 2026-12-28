// =============================================================================
// reports/build-user-guide.js — docs/USER_GUIDE.md as PDF and Word in the company template
// -----------------------------------------------------------------------------
// Usage: npm run build:guide [-- output-folder]
// =============================================================================

const fs = require('fs');
const path = require('path');
const { markdownSections } = require('./markdown');
const { renderPdf } = require('./render/pdf');
const { renderDocx } = require('./render/docx');

const DOCS = path.resolve(__dirname, '../../../docs');

const main = async () => {
  const target = process.argv[2] ? path.resolve(process.argv[2]) : DOCS;
  const report = {
    title: 'SMaRT User Guide',
    subtitle: 'How to use every page of the platform',
    preparedBy: '',
    date: new Date(),
    cover: true,
    sheets: [],
    sections: markdownSections(fs.readFileSync(path.join(DOCS, 'USER_GUIDE.md'), 'utf8'), { title: 'SMaRT User Guide' })
      .map((section) => ({ ...section, blocks: section.blocks.map((block, i) => (block.type === 'heading' ? { ...block, id: `${section.id}-${i}` } : block)) }))
  };
  const layout = await renderPdf(report);
  fs.writeFileSync(path.join(target, 'USER_GUIDE.pdf'), layout.buffer);
  fs.writeFileSync(path.join(target, 'USER_GUIDE.docx'), await renderDocx(report, layout));
  console.log(`User guide written to ${target} (${layout.pages} pages)`);
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
