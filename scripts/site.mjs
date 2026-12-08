#!/usr/bin/env node
// Zero-dependency site tooling.
//   node scripts/site.mjs sync    rewrite shared header/footer in every page from partials/
//   node scripts/site.mjs check   verify layout sync, links, SEO tags, JSON-LD, sitemap and required pages
//   node scripts/site.mjs stamp   set every "last updated" date on the site to today (pre-commit hook)
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(ROOT, 'site');
const ORIGIN = 'https://mehrion.github.io';

// Pages Google Play expects a developer to be able to link to.
const REQUIRED_PAGES = [
    'index.html', 'privacy-policy.html', 'terms-of-service.html',
    'delete-account.html', 'child-safety.html', 'contact.html', 'about.html', 'apps.html', '404.html',
    'calculator.html', 'notes.html', 'checklist.html', 'magnifier.html', 'recorder.html',
];
const REQUIRED_FILES = ['robots.txt', 'sitemap.xml', 'llms.txt', 'llms-full.txt', 'favicon.svg', 'favicon.ico', 'apple-touch-icon.png'];
const NOT_IN_SITEMAP = ['404.html'];
// Pages that must stay general: they never mention one specific product (add each new product's name).
const GENERAL_PAGES = ['about.html', 'privacy-policy.html', 'terms-of-service.html', 'delete-account.html', 'child-safety.html'];
// Names that are ordinary words (notes, checklist, magnifier) are matched with their "ivory" prefix.
const PRODUCT_NAMES = ['calculator', 'ivory notes', 'ivory checklist', 'ivory magnifier', 'ivory voice recorder'];
// Wording that must not appear in visible text.
const TECHNICAL_TERMS = [/\b\d+\s?(?:dp|sp)\b/i, /kotlin/i, /jetpack/i, /manifest/i, /package id/i, /internet permission/i, /\bAPI\b/, /open font license/i, /decimal arithmetic/i, /\bWCAG\b/, /TalkBack/i, /\bGradle\b/i];
// The contact address may appear in exactly one place (owner rule).
const EMAIL = 'mehrionlabs@gmail.com';
const EMAIL_PAGE = 'contact.html';
// Who the apps are for is a quiet message (owner rule): never in a title, meta description, social text or h1.
const AUDIENCE_WORDS = /\b(?:seniors?|older adults?|elderly|ADHD|deaf|hard[- ]of[- ]hearing|blind|low[- ]vision|disabled|disabilit\w*|detox)\b/i;
// No medical, therapy or treatment claims anywhere visible (Play policy; Ivory rules.md, Positioning).
const MEDICAL_CLAIMS = /\b(?:cures?|cured|therapy|therapeutic|treatment|heals?|healing|clinically|symptoms?)\b/i;
// Crawlers that must stay explicitly allowed in robots.txt.
const CRAWLERS = ['Googlebot', 'Bingbot', 'Applebot', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'PerplexityBot', 'Google-Extended', 'Applebot-Extended', 'CCBot'];

const read = (p) => readFileSync(p, 'utf8');

function walk(dir) {
    return readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        return statSync(p).isDirectory() ? walk(p) : [p];
    });
}

const pages = () => walk(SITE).filter((f) =>
    f.endsWith('.html') && !read(f).startsWith('google-site-verification: '));
const urlPath = (file) => '/' + relative(SITE, file).replaceAll('\\', '/');
// Public URL path, never ending in .html or a slash (owner rule): / for the home page, /apps for
// apps.html and /calculator for calculator.html (GitHub Pages serves name.html at /name). App pages are
// single files, not folders: a folder page would only be reachable at /name/ with a trailing slash.
const publicPath = (file) => urlPath(file).replace(/index\.html$/, '').replace(/\.html$/, '');
// File behind a public URL path, or null: tries the exact file, then .html, then /index.html.
function fileForUrl(rel) {
    const base = join(SITE, rel);
    const options = rel === '' || rel.endsWith('/') ? [join(base, 'index.html')] : [base, `${base}.html`, join(base, 'index.html')];
    return options.find((f) => existsSync(f) && statSync(f).isFile()) ?? null;
}

function render(partialName, pagePath) {
    const html = read(join(ROOT, 'partials', `${partialName}.html`)).trimEnd();
    // Mark the link pointing at the current page.
    return html.replace(/<a ([^>]*?)href="([^"]+)"([^>]*?) data-nav>/g, (m, a, href, b) => {
        const current = href === pagePath || href === pagePath.replace(/index\.html$/, '').replace(/\.html$/, '');
        return `<a ${a}href="${href}"${b}${current ? ' aria-current="page"' : ''}>`;
    });
}

function applyLayout(file) {
    const original = read(file);
    let out = original;
    for (const name of ['header', 'footer']) {
        const re = new RegExp(`(<!-- layout:${name}:start -->)[\\s\\S]*?(<!-- layout:${name}:end -->)`);
        if (!re.test(out)) continue;
        out = out.replace(re, (_, s, e) => `${s}\n${render(name, urlPath(file))}\n${e}`);
    }
    return { original, out };
}

function sync() {
    const paths = process.argv.includes('--paths');
    const changed = [];
    for (const file of pages()) {
        const { original, out } = applyLayout(file);
        if (original !== out) {
            writeFileSync(file, out);
            changed.push(relative(ROOT, file));
            if (!paths) console.log('updated', urlPath(file));
        }
    }
    if (paths) console.log(changed.join('\n'));
    else console.log(`sync done (${changed.length} file(s) updated)`);
}

function check() {
    const errors = [];
    const files = pages();

    for (const req of REQUIRED_PAGES) {
        if (!existsSync(join(SITE, req))) errors.push(`missing required page: ${req}`);
    }
    for (const req of REQUIRED_FILES) {
        if (!existsSync(join(SITE, req))) errors.push(`missing required file: ${req}`);
    }

    // Owner rule: clean URLs. A public page is /apps, never /apps.html (the 404 page is only ever served, never linked).
    for (const file of walk(SITE)) {
        if (!/\.(html|txt|xml)$/.test(file) || read(file).startsWith('google-site-verification: ')) continue;
        for (const m of read(file).matchAll(/(?:https:\/\/mehrion\.github\.io)?\/[A-Za-z0-9_\/-]*[A-Za-z0-9_-]\.html\b/g)) {
            if (!/\/404\.html$/.test(m[0])) errors.push(`${urlPath(file)}: URL ${m[0]} ends in .html: use the clean URL without it`);
        }
        // Owner rule: no trailing slash either (/calculator, never /calculator/). Folders under /assets/ are not pages.
        for (const m of read(file).matchAll(/(?:href="|https:\/\/mehrion\.github\.io)(\/[A-Za-z0-9_\/-]*[A-Za-z0-9_-])\/(?=["#<\s):])/g)) {
            if (!m[1].startsWith('/assets/')) errors.push(`${urlPath(file)}: URL ${m[0]}/ ends in a slash: use ${m[1]} without it`);
        }
    }

    for (const file of walk(SITE)) {
        if (/\.(html|txt|xml)$/.test(file) && urlPath(file) !== `/${EMAIL_PAGE}` && read(file).includes(EMAIL)) {
            errors.push(`${urlPath(file)}: contains the contact email, which may appear only on /${EMAIL_PAGE}`);
        }
    }

    for (const file of files) {
        const p = urlPath(file);
        const { original, out } = applyLayout(file);
        const html = original;
        if (original !== out) errors.push(`${p}: header/footer out of sync (run: node scripts/site.mjs sync)`);
        for (const name of ['header', 'footer']) {
            if (!html.includes(`<!-- layout:${name}:start -->`)) errors.push(`${p}: missing layout:${name} markers`);
        }
        if (!/<title>[^<]+<\/title>/.test(html)) errors.push(`${p}: missing <title>`);
        if (!/<meta name="description" content="[^"]+">/.test(html)) errors.push(`${p}: missing meta description`);
        if (!/<h1[ >]/.test(html)) errors.push(`${p}: missing <h1>`);
        if (!/<html lang="/.test(html)) errors.push(`${p}: missing html lang`);

        // Search and AI-crawler basics. The 404 page is noindex and has none of these.
        if (!NOT_IN_SITEMAP.includes(p.slice(1))) {
            const canonical = `${ORIGIN}${publicPath(file)}`;
            if (!html.includes(`<link rel="canonical" href="${canonical}">`)) errors.push(`${p}: canonical must be ${canonical}`);
            if (!html.includes(`<meta property="og:url" content="${canonical}">`)) errors.push(`${p}: og:url must be ${canonical}`);
            for (const tag of ['og:title', 'og:description', 'og:image', 'twitter:card', 'keywords', 'robots']) {
                if (!new RegExp(`<meta (?:property|name)="${tag}" content="[^"]+">`).test(html)) errors.push(`${p}: missing ${tag} meta tag`);
            }
            const title = /<title>([^<]+)<\/title>/.exec(html)?.[1] ?? '';
            if (title.length > 70) errors.push(`${p}: title is ${title.length} characters (keep it at 70 or fewer)`);
            const desc = /<meta name="description" content="([^"]+)">/.exec(html)?.[1] ?? '';
            if (desc.length > 170) errors.push(`${p}: meta description is ${desc.length} characters (keep it at 170 or fewer)`);
            if (!html.includes('application/ld+json')) errors.push(`${p}: missing JSON-LD structured data`);

            // Audience words stay out of the places people and search results read first.
            const quiet = [title, desc, ...[...html.matchAll(/<meta (?:property|name)="(?:og|twitter):[a-z:]+" content="([^"]+)">/g)].map((m) => m[1]),
                ...[...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''))];
            for (const text of quiet) {
                const hit = AUDIENCE_WORDS.exec(text);
                if (hit) errors.push(`${p}: audience wording ("${hit[0]}") in a title, meta description, social tag or h1; keep it in keywords, JSON-LD, FAQ, llms files and quiet body copy`);
            }
            if (/<meta name="robots" content="[^"]*noindex/i.test(html)) errors.push(`${p}: indexable page is marked noindex`);
        }
        for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
            try { JSON.parse(m[1]); } catch (e) { errors.push(`${p}: invalid JSON-LD (${e.message})`); }
        }
        for (const m of html.matchAll(/content="https:\/\/mehrion\.github\.io(\/assets\/[^"]+)"/g)) {
            if (!existsSync(join(SITE, m[1]))) errors.push(`${p}: social image not found ${m[1]}`);
        }

        // Marketing site: visible text is never technical (technical detail belongs in meta tags, JSON-LD and llms files).
        const visible = (/<body[\s\S]*<\/body>/.exec(html)?.[0] ?? '').replace(/<script[\s\S]*?<\/script>/g, '');
        for (const re of TECHNICAL_TERMS) {
            const hit = re.exec(visible);
            if (hit) errors.push(`${p}: technical wording in visible text ("${hit[0]}"); keep it in meta/JSON-LD/llms files`);
        }
        const medical = MEDICAL_CLAIMS.exec(visible.replace(/<[^>]+>/g, ' '));
        if (medical) errors.push(`${p}: possible medical or treatment claim in visible text ("${medical[0]}"); the apps make no such claims`);

        // General pages talk about Ivory as a whole, never about one product.
        if (GENERAL_PAGES.includes(p.slice(1))) {
            for (const name of PRODUCT_NAMES) {
                if (new RegExp(name, 'i').test(html)) errors.push(`${p}: mentions a specific product (${name}); general pages must not`);
            }
        }

        // Product page structure (owner rules): phone + tablet gallery, 6 feature boxes, no policies section.
        if (html.includes('class="app-hero"')) {
            const galleries = [...html.matchAll(/<h3 class="gallery-title">([^<]+)<\/h3>/g)].map((m) => m[1]);
            if (galleries.join('|') !== 'On a phone|On a tablet') errors.push(`${p}: gallery must be exactly "On a phone" and "On a tablet" (found: ${galleries.join(', ') || 'none'})`);
            const features = /What it does\.[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
            const boxes = (features.match(/<div class="card">/g) || []).length;
            if (boxes !== 6) errors.push(`${p}: "What it does." must have exactly 6 boxes (found ${boxes})`);
            if (/Policies &amp; support/.test(html)) errors.push(`${p}: product pages must not have a "Policies & support." section`);
            // The tablet gallery holds the 7-inch pictures first, then the 10-inch ones (alphabetical: tablet-NN, tablet10-NN).
            const tabletSection = /<h3 class="gallery-title">On a tablet<\/h3>([\s\S]*?)<\/section>/.exec(html)?.[1] ?? '';
            const tabletFiles = [...tabletSection.matchAll(/<img src="[^"]*\/(tablet[^"/]+\.webp)"/g)].map((m) => m[1]);
            if (tabletFiles.join('|') !== [...tabletFiles].sort().join('|')) errors.push(`${p}: tablet pictures must be in alphabetical order (7-inch first, then 10-inch); found ${tabletFiles.join(', ')}`);
            // Owner rule: no visible text after images (no captions under screenshots).
            if (/<figcaption/.test(html)) errors.push(`${p}: no visible text after images: remove <figcaption>`);
        }

        // Internal link / asset targets must exist.
        for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
            const ref = m[1];
            if (/^(https?:|mailto:|tel:|#|data:)/.test(ref)) continue;
            const clean = ref.split('#')[0].split('?')[0];
            if (!clean) continue;
            const abs = clean.startsWith('/') ? clean : '/' + relative(SITE, resolve(dirname(file), clean)).replaceAll('\\', '/') + (clean.endsWith('/') ? '/' : '');
            if (!fileForUrl(abs.slice(1))) errors.push(`${p}: broken reference ${ref}`);
        }
    }

    const sitemapFile = join(SITE, 'sitemap.xml');
    if (existsSync(sitemapFile)) {
        const sitemap = read(sitemapFile);
        for (const file of files) {
            const p = urlPath(file);
            if (NOT_IN_SITEMAP.includes(p.slice(1))) continue;
            const loc = `${ORIGIN}${publicPath(file)}`;
            if (!sitemap.includes(`<loc>${loc}</loc>`)) errors.push(`sitemap.xml: missing ${loc}`);
        }
    } else {
        errors.push('missing sitemap.xml');
    }

    // Crawlability: robots.txt, sitemap and llms.txt must lead crawlers to real, indexable pages.
    const robotsFile = join(SITE, 'robots.txt');
    if (existsSync(robotsFile)) {
        const robots = read(robotsFile);
        if (!robots.includes(`Sitemap: ${ORIGIN}/sitemap.xml`)) errors.push(`robots.txt: must declare "Sitemap: ${ORIGIN}/sitemap.xml"`);
        if (/^\s*Disallow:\s*\S/im.test(robots)) errors.push('robots.txt: the site is fully public; remove every Disallow rule');
        for (const bot of CRAWLERS) {
            if (!new RegExp(`User-agent:\\s*${bot}\\s*\\n\\s*Allow:\\s*/`, 'i').test(robots)) errors.push(`robots.txt: ${bot} must be explicitly allowed`);
        }
    }
    if (existsSync(sitemapFile)) {
        for (const m of read(sitemapFile).matchAll(/<loc>([^<]+)<\/loc>/g)) {
            if (!m[1].startsWith(ORIGIN)) { errors.push(`sitemap.xml: ${m[1]} is not on ${ORIGIN}`); continue; }
            if (!fileForUrl(m[1].slice(ORIGIN.length + 1))) errors.push(`sitemap.xml: ${m[1]} does not exist`);
        }
    }
    const llms = existsSync(join(SITE, 'llms.txt')) ? read(join(SITE, 'llms.txt')) : '';
    if (!/^# \S/.test(llms) || !/^> \S/m.test(llms)) errors.push('llms.txt: must start with a "# Title" line and a "> summary" line');
    for (const name of ['llms.txt', 'llms-full.txt']) {
        const text = existsSync(join(SITE, name)) ? read(join(SITE, name)) : '';
        for (const m of text.matchAll(/\]\((https:\/\/mehrion\.github\.io[^)#\s]*)/g)) {
            if (!fileForUrl(m[1].slice(ORIGIN.length + 1))) errors.push(`${name}: link ${m[1]} does not exist`);
        }
    }

    if (errors.length) {
        console.error(errors.map((e) => ` - ${e}`).join('\n'));
        console.error(`\ncheck failed: ${errors.length} problem(s)`);
        process.exit(1);
    }
    console.log(`check passed (${files.length} pages)`);
}

// Sets every "last updated" date on the site to today: the visible "Last updated" lines,
// JSON-LD dateModified, sitemap lastmod and llms-full.txt. Run by the pre-commit hook.
function stamp() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const iso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const human = `${now.getDate()} ${now.toLocaleString('en-US', { month: 'long' })} ${now.getFullYear()}`;
    const targets = [...pages(), join(SITE, 'sitemap.xml'), join(SITE, 'llms-full.txt')].filter(existsSync);
    const changed = [];
    for (const file of targets) {
        const original = read(file);
        const out = original
            .replace(/(Last updated: )\d{1,2} [A-Za-z]+ \d{4}/g, `$1${human}`)
            .replace(/("dateModified": ")\d{4}-\d{2}-\d{2}/g, `$1${iso}`)
            .replace(/(<lastmod>)\d{4}-\d{2}-\d{2}/g, `$1${iso}`)
            .replace(/^(Last updated: )\d{4}-\d{2}-\d{2}/gm, `$1${iso}`);
        if (out !== original) {
            writeFileSync(file, out);
            changed.push(relative(ROOT, file));
        }
    }
    if (process.argv.includes('--paths')) console.log(changed.join('\n'));
    else console.log(`stamp done (${changed.length} file(s) set to ${iso})`);
}

const cmd = process.argv[2];
if (cmd === 'sync') sync();
else if (cmd === 'check') check();
else if (cmd === 'stamp') stamp();
else {
    console.error('usage: node scripts/site.mjs <sync|check|stamp>');
    process.exit(2);
}
