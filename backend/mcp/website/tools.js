const axios = require('axios');
const cheerio = require('cheerio');
const OpenAI = require('openai');

const KOZI_BASE_URL = 'https://www.kozi.rw';
const KOZI_PAGES = ['/', '/#', '/how-to-apply', '/Job-board', '/contact', '/Business', '/Resedential-Job', '/about', '/worker'];

function extractStructuredContent($) {
  const sections = [];

  $('body').find('*').each((_, el) => {
    const $el = $(el);
    const text = $el.text().trim();
    const statMatch = text.match(/^(\d+)\+?\s*$/);
    if (statMatch && text.length < 10) {
      const label = $el.next().text().trim() || $el.parent().text().replace(text, '').trim() || $el.siblings().first().text().trim();
      if (label && label.length > 2 && label.length < 50) {
        sections.push({ type: 'stat', content: `${text} ${label}` });
      }
    }
  });

  $('h1, h2, h3, h4, h5, h6').each((_, el) => {
    const $heading = $(el);
    const headingText = $heading.text().trim();
    if (!headingText || headingText.length < 3) return;
    let content = '';
    let $next = $heading.next();
    while ($next.length && !$next.is('h1, h2, h3, h4, h5, h6')) {
      const text = $next.text().trim();
      if (text) content += text + '\n';
      $next = $next.next();
    }
    if (content.trim()) {
      sections.push({ heading: headingText, content: content.trim(), type: 'text' });
    }
  });

  $('ol').each((_, el) => {
    const $list = $(el);
    const items = [];
    $list.find('li').each((idx, li) => {
      const text = $(li).text().trim();
      if (text) items.push(`Step ${idx + 1}: ${text}`);
    });
    if (items.length > 0) {
      const $prev = $list.prevAll('h1, h2, h3, h4, h5, h6').first();
      const heading = $prev.length ? $prev.text().trim() : undefined;
      sections.push({ heading, content: items.join('\n'), type: 'steps' });
    }
  });

  $('ul').each((_, el) => {
    const $list = $(el);
    const items = [];
    $list.find('li').each((_, li) => {
      const text = $(li).text().trim();
      if (text && text.length > 5) items.push(`• ${text}`);
    });
    if (items.length > 1 && items.length < 20) {
      const $prev = $list.prevAll('h1, h2, h3, h4, h5, h6').first();
      const heading = $prev.length ? $prev.text().trim() : undefined;
      sections.push({ heading, content: items.join('\n'), type: 'list' });
    }
  });

  $('[class*="accordion"], [class*="collapse"], [class*="dropdown"], details').each((_, el) => {
    const $el = $(el);
    const heading = $el.find('summary, [class*="header"], [class*="title"]').first().text().trim();
    const content = $el.find('[class*="content"], [class*="body"]').text().trim() || $el.text().replace(heading, '').trim();
    if (heading && content && content.length > 20) {
      sections.push({ heading, content, type: 'text' });
    }
  });

  $('section, [class*="section"], [class*="content-block"]').each((_, el) => {
    const $section = $(el);
    if ($section.find('h1, h2, h3').length > 2) return;
    const heading = $section.find('h1, h2, h3, h4, h5, h6').first().text().trim();
    const content = $section.text().replace(heading, '').trim();
    if (content && content.length > 50 && content.length < 2000) {
      sections.push({ heading, content, type: 'text' });
    }
  });

  return sections;
}

function formatSections(sections) {
  const formatted = [];
  const seen = new Set();
  const stats = sections.filter((s) => s.type === 'stat');
  if (stats.length > 0) {
    const statsText = stats.map((s) => s.content).join('\n');
    if (!seen.has(statsText.substring(0, 50))) {
      formatted.push('**KOZI STATISTICS:**\n' + statsText);
      seen.add(statsText.substring(0, 50));
    }
  }
  sections.filter((s) => s.type !== 'stat').forEach((section) => {
    const key = (section.heading || '') + section.content.substring(0, 50);
    if (seen.has(key)) return;
    seen.add(key);
    let formattedSection = '';
    if (section.heading) formattedSection += `**${section.heading}**\n`;
    formattedSection += section.content;
    if (section.type === 'steps') formattedSection = `[PROCESS/STEPS]\n${formattedSection}`;
    else if (section.type === 'list') formattedSection = `[LIST]\n${formattedSection}`;
    formatted.push(formattedSection);
  });
  return formatted.join('\n\n');
}

async function scrapePage(path) {
  try {
    const url = `${KOZI_BASE_URL}${path}`;
    const { data } = await axios.get(url, { timeout: 15000, headers: { 'User-Agent': 'Mozilla/5.0' } });
    const $ = cheerio.load(data);
    $('script, style, nav, header, footer, .navbar, .menu, noscript, iframe, svg').remove();
    const sections = extractStructuredContent($);
    const formattedContent = formatSections(sections);
    let finalContent = formattedContent;
    if (formattedContent.length < 100) {
      const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
      finalContent = bodyText.substring(0, 5000);
    }
    return `### Page: ${path}\n\n${finalContent}`;
  } catch (err) {
    return `### Page: ${path}\n(Scraping failed: ${err.message})`;
  }
}

function chunkText(text, maxChars = 2500) {
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    chunks.push(text.slice(start, start + maxChars));
    start += maxChars;
  }
  return chunks;
}

async function fetchKoziWebsiteContext() {
  const results = await Promise.all(KOZI_PAGES.map((path) => scrapePage(path)));
  const combined = results.join('\n\n' + '='.repeat(60) + '\n\n');
  return combined;
}

async function fetchContent(url) {
  const res = await axios.get(url, { timeout: 15000 });
  return res.data;
}

async function koziContext() {
  return await fetchKoziWebsiteContext();
}

async function answerWithWebsite(question) {
  const context = await fetchKoziWebsiteContext();
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return 'OPENAI_API_KEY not set. Cannot answer using website context.';
  const openai = new OpenAI({ apiKey });
  const prompt = `Use the KOZI website context to answer the question clearly.\n\nContext:\n${context.substring(0, 45000)}\n\nQuestion: ${question}\n\nAnswer:`;
  const completion = await openai.chat.completions.create({
    model: process.env.OPENAI_CHAT_MODEL || 'gpt-4.1-mini',
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.3,
  });
  return completion.choices[0]?.message?.content?.trim() || 'Sorry, I could not find relevant information.';
}

module.exports = { fetchContent, koziContext, answerWithWebsite };
