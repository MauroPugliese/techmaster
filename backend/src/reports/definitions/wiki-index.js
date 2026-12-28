// The articles of the wiki: what there is, who wrote it, and what should be checked again.

const { Op } = require('sequelize');
const doc = require('../document');
const { label, personName, plural, share, toDate } = require('../format');
const { sequelize, User, WikiArticle, WikiCategory } = require('../../models');
const filters = require('../shared/filters');
const s = require('../shared/sections');

/** An article nobody touched for a year may describe things that have changed. */
const REVIEW_DAYS = 365;

const COLUMNS = [
  { key: 'category', label: 'Category' }, { key: 'title', label: 'Article' }, { key: 'author', label: 'Author' }, { key: 'updated', label: 'Last change', type: 'date' }, { key: 'version', label: 'Version', type: 'number' }, { key: 'views', label: 'Views', type: 'number' }
];

module.exports = {
  id: 'wiki-index',
  title: 'Knowledge Base Report',
  description: 'All wiki articles by category, drafts to publish and articles to review.',
  group: 'Knowledge',
  sections: ['wiki'],
  filters: async ({ user }) => {
    const categories = await WikiCategory.findAll({ order: [['sort_order', 'ASC'], ['name', 'ASC']] });
    return [
      filters.select('category_id', 'Category', categories.map((c) => ({ value: String(c.id), label: c.name }))),
      ...(user.role?.name === 'viewer' ? [] : [filters.codes('status', 'Status', 'wikiStatus')]),
      filters.extra(filters.search('tag', 'Tag')),
      filters.search()
    ];
  },

  async build(ctx) {
    const { filters: f } = ctx;
    const isViewer = ctx.user.role?.name === 'viewer';
    const and = [];
    if (isViewer) and.push({ status: 'PUBLISHED' });
    else if (f.status) and.push({ status: f.status });
    if (f.category_id) {
      const children = await WikiCategory.findAll({ where: { parent_id: Number(f.category_id) }, attributes: ['id'], raw: true });
      and.push({ category_id: { [Op.in]: [Number(f.category_id), ...children.map((c) => c.id)] } });
    }
    // Tags are a JSON list: the quotes match a whole tag.
    if (f.tag) and.push(sequelize.where(sequelize.cast(sequelize.col('WikiArticle.tags'), 'CHAR'), filters.like(`"${f.tag}"`)));
    if (f.search) {
      and.push({ [Op.or]: [
        ...['title', 'excerpt', 'content'].map((key) => ({ [key]: filters.like(f.search) })),
        sequelize.where(sequelize.cast(sequelize.col('WikiArticle.tags'), 'CHAR'), filters.like(f.search))
      ] });
    }
    const articles = await WikiArticle.findAll({
      where: { [Op.and]: and },
      attributes: { exclude: ['content'] },
      include: [
        { model: WikiCategory, as: 'category', attributes: ['id', 'name', 'sort_order'], required: false },
        { model: User, as: 'author', attributes: ['first_name', 'last_name'], required: false },
        { model: User, as: 'lastEditor', attributes: ['first_name', 'last_name'], required: false }
      ],
      order: [['title', 'ASC']]
    });
    const rows = articles.map((a) => {
      const updated = toDate(a.updated_at || a.published_at || a.created_at);
      return {
        id: Number(a.id), title: a.title, category: a.category?.name || 'No category', order: a.category?.sort_order ?? 999, author: personName(a.author, 'Unknown'), editor: personName(a.lastEditor),
        status: label('wikiStatus', a.status), statusCode: a.status, version: a.version || 1, views: a.view_count || 0, published: a.published_at, updated,
        excerpt: a.excerpt || '', tags: Array.isArray(a.tags) ? a.tags.join(', ') : '', age: updated ? Math.floor((ctx.now - updated) / 86400000) : null
      };
    });
    const published = rows.filter((r) => r.statusCode === 'PUBLISHED');
    const waiting = rows.filter((r) => ['DRAFT', 'REVIEW'].includes(r.statusCode));
    const old = published.filter((r) => r.age >= REVIEW_DAYS);
    const categories = [...new Map([...rows].sort((a, b) => a.order - b.order || a.category.localeCompare(b.category)).map((r) => [r.category, rows.filter((x) => x.category === r.category)]))];
    const popular = [...published].sort((a, b) => b.views - a.views).slice(0, 10);
    const views = rows.reduce((t, r) => t + r.views, 0);

    return {
      sections: [
        s.summary([
          rows.length
            ? [`The wiki has `, doc.bold(plural(published.length, 'published article')), ` in ${plural(categories.length, 'category', 'categories')}. ${popular[0] ? `The most read is “${popular[0].title}”.` : ''}`]
            : 'There are no articles for the chosen filters.'
        ], [
          old.length && { text: `${plural(old.length, 'article has', 'articles have')} not been changed for over a year`, level: 'Medium', section: 'review' },
          waiting.length && { text: `${plural(waiting.length, 'article is', 'articles are')} not published yet`, level: 'Low', section: 'review' }
        ]),
        s.scope(ctx, {
          covers: `This report lists ${plural(rows.length, 'article')} of the wiki. The text of an article can be printed from its page.`,
          rules: [`An article should be reviewed when it has not been changed for ${REVIEW_DAYS} days.`]
        }),
        s.section('categories', 'Articles by category', [
          doc.table([
            { key: 'name', label: 'Category' }, { key: 'count', label: 'Articles', type: 'number' }, { key: 'views', label: 'Views', type: 'number' }, { key: 'share', label: 'Share of views', type: 'percent' }
          ], categories.map(([name, list]) => ({ name, count: list.length, views: list.reduce((t, r) => t + r.views, 0), share: share(list.reduce((t, r) => t + r.views, 0), views) })), { empty: 'No articles.' })
        ]),
        s.section('review', 'Articles to review or publish', [
          doc.table([
            { key: 'title', label: 'Article' }, { key: 'status', label: 'Status' }, { key: 'author', label: 'Author' }, { key: 'updated', label: 'Last change', type: 'date' }, { key: 'age', label: 'Days', type: 'number' }
          ], [...waiting, ...old].sort((a, b) => b.age - a.age), { empty: 'Every article is published and was changed in the last year.' })
        ]),
        popular.length ? s.section('popular', 'Most read articles', [doc.table([{ key: 'title', label: 'Article' }, { key: 'category', label: 'Category' }, { key: 'views', label: 'Views', type: 'number' }], popular)]) : null,
        s.appendix('All articles', COLUMNS, categories.flatMap(([, list]) => list).map((r) => ({ ...r, title: r.statusCode === 'PUBLISHED' ? r.title : [r.title, ` (${r.status.toLowerCase()})`] })), { empty: 'No articles.' })
      ].filter(Boolean),
      sheets: [{ name: 'Articles', columns: [
        { key: 'title', label: 'Article' }, { key: 'category', label: 'Category' }, { key: 'status', label: 'Status' }, { key: 'author', label: 'Author' }, { key: 'editor', label: 'Last changed by' },
        { key: 'updated', label: 'Last change', type: 'datetime' }, { key: 'published', label: 'Published', type: 'datetime' }, { key: 'version', label: 'Version', type: 'number' }, { key: 'views', label: 'Views', type: 'number' }, { key: 'tags', label: 'Tags' }, { key: 'excerpt', label: 'Summary' }
      ], rows }]
    };
  }
};
