// One wiki article as a company document.

const doc = require('../document');
const { fmtDate, label, personName } = require('../format');
const { User, WikiArticle, WikiCategory } = require('../../models');
const { markdownSections } = require('../markdown');
const s = require('../shared/sections');

const person = ['first_name', 'last_name'];

/** Readers see published articles only. */
const visibleTo = (user) => (user.role?.name === 'viewer' ? { status: 'PUBLISHED' } : {});

module.exports = {
  id: 'wiki-article',
  title: 'Wiki Article',
  description: 'The text of an article as a company document.',
  group: 'Knowledge',
  sections: ['wiki'],
  needsRecord: {
    label: 'Article',
    options: async (user) => (await WikiArticle.findAll({ where: visibleTo(user), attributes: ['id', 'title'], order: [['title', 'ASC']] })).map((a) => ({ value: String(a.id), label: a.title }))
  },
  formats: ['pdf', 'docx'],

  async build(ctx) {
    const article = await WikiArticle.findOne({
      where: { id: ctx.recordId, ...visibleTo(ctx.user) },
      include: [{ model: WikiCategory, as: 'category', required: false }, { model: User, as: 'author', attributes: person, required: false }, { model: User, as: 'lastEditor', attributes: person, required: false }]
    });
    if (!article) return null;
    const sections = markdownSections(article.content, { title: article.title });

    return {
      title: article.title,
      subtitle: [article.category?.name, `Version ${article.version || 1}`].filter(Boolean).join(', '),
      preparedBy: personName(article.author),
      fileName: article.title.slice(0, 80),
      sections: [
        s.section('about', 'About this document', [
          article.excerpt ? doc.text(article.excerpt) : null,
          doc.facts([
            ['Category', article.category?.name], ['Status', label('wikiStatus', article.status)],
            ['Author', personName(article.author, 'Unknown')], ['Last changed by', personName(article.lastEditor)],
            ['Published', fmtDate(article.published_at)], ['Last change', fmtDate(article.updated_at)],
            ['Version', String(article.version || 1)], ['Tags', Array.isArray(article.tags) ? article.tags.join(', ') : '']
          ])
        ]),
        ...(sections.length ? sections : [s.section('text', 'Text', [doc.text('This article has no text yet.')])])
      ]
    };
  }
};
