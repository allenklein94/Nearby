// Template text the app itself supplies to the signed-out guest pages (20270447): experience-night titles and stop labels.
// The migration's allow-lists (private.public_guest_template_titles / _labels) are generated from these sets and must stay
// equal to them (guard src/qa/publicGuestText.test.js). Anything else a guest page prints must have passed screening.
import * as templates from '../constants/experienceTemplates';

function collect() {
  const titles = new Set();
  const labels = new Set();
  for (const group of Object.values(templates)) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue;
    for (const tpl of Object.values(group)) {
      if (tpl && typeof tpl.title === 'string') titles.add(tpl.title.replace(/^✨\s*/, ''));
      ((tpl && tpl.components) || []).forEach((c) => { if (c && c.label) labels.add(c.label); });
    }
  }
  return { titles: [...titles].sort(), labels: [...labels].sort() };
}

export const GUEST_PAGE_TEMPLATES = Object.freeze(collect());

export function isTemplateNightTitle(title) {
  return GUEST_PAGE_TEMPLATES.titles.includes(title);
}
