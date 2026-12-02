// Versioned, dependency-free business catalog checks shared with source CI.
import fs from 'node:fs';
import path from 'node:path';

// Contract 3 is vendor-neutral: tools describe one AI toolchain plus any
// product-specific toolchain sections, and models refer to the toolchain by
// version, so a product on any platform fits without new fields. Vendor facts
// that the site does not render stay in vendor_details.
export const catalogContractVersion = 3;
const sha256 = /^[a-f0-9]{64}$/;
const commit = /^[a-f0-9]{40}$/;
const ordinaryVersion = /^V(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
// Product ids follow the developer registry (registry/products/<id>.json).
const productId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const sectionId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const docsRoute = /^\/docs\/[a-z0-9/-]+\/$/;
function need(value, location, message) { if (!value) throw Error(`${location}: ${message}`); }
function text(value, location) { need(typeof value === 'string' && value.trim(), location, 'non-empty string required'); }
function url(value, location) {
  let parsed;
  try { parsed = new URL(value); } catch { /* reported below */ }
  need(parsed?.protocol === 'https:' && !parsed.username && !parsed.password, location, 'HTTPS URL required');
}
function strings(value, location, {empty = false} = {}) {
  need(Array.isArray(value) && (empty || value.length), location, 'array of unique strings required');
  for (const item of value) text(item, location);
  need(new Set(value).size === value.length, location, 'duplicate value');
}
function images(value, location) {
  strings(value, location);
  need(value.every(v => ordinaryVersion.test(v)), location, 'image versions must look like V1.2.3');
}
function object(value, location, message) { need(value && typeof value === 'object' && !Array.isArray(value), location, message); }
// Vendor-specific facts (for example an SoC SDK baseline) kept for traceability; never rendered.
function vendorDetails(value, location) {
  if (value === undefined) return;
  object(value, location, 'object of vendor-specific details required');
  for (const [key, item] of Object.entries(value)) need(/^[a-z0-9_]+$/.test(key) && item !== null && item !== '', `${location}.${key}`, 'snake_case key with a value required');
}
export function catalogFile(root, relative) {
  need(typeof relative === 'string' && relative && !relative.includes('\\') && !path.isAbsolute(relative) &&
    relative.split('/').every(part => part && part !== '..' && part !== '.'), relative, 'unsafe repository path');
  const file = path.join(root, relative);
  need(fs.existsSync(file) && fs.lstatSync(file).isFile() &&
    fs.realpathSync(file).startsWith(fs.realpathSync(root) + path.sep), relative, 'regular repository file required');
  return file;
}
const json = (root, name) => JSON.parse(fs.readFileSync(catalogFile(root, name), 'utf8'));
function evidence(value, location) {
  need(value && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value.repository) && commit.test(value.commit), location, 'pinned evidence repository and commit required');
  text(value.path, `${location}.path`); text(value.scope, `${location}.scope`);
}

/** toolchain/versions.json, schema_version 2: {product, source, ai_toolchain, toolchains[]}. */
export function checkTools(root) {
  const data = json(root, 'toolchain/versions.json'), where = 'tools/toolchain/versions.json';
  need(data.schema_version === 2, where, 'unsupported schema: catalog contract 3 reads schema_version 2');
  need(productId.test(data.product ?? ''), `${where}.product`, 'product id required');
  text(data.source, `${where}.source`);
  if (data.policy !== undefined) text(data.policy, `${where}.policy`);
  const ai = data.ai_toolchain, at = `${where}.ai_toolchain`;
  object(ai, at, 'AI toolchain required');
  for (const key of ['name', 'vendor', 'version']) text(ai[key], `${at}.${key}`);
  url(ai.repository, `${at}.repository`);
  need(commit.test(ai.commit ?? ''), `${at}.commit`, 'pinned 40-character commit required');
  object(ai.compiler, `${at}.compiler`, 'compiler required');
  text(ai.compiler.name, `${at}.compiler.name`); text(ai.compiler.release, `${at}.compiler.release`);
  url(ai.compiler.url, `${at}.compiler.url`);
  need(sha256.test(ai.compiler.sha256 ?? ''), `${at}.compiler.sha256`, 'SHA-256 of the compiler download required');
  if (ai.compiler.commit !== undefined) need(commit.test(ai.compiler.commit), `${at}.compiler.commit`, '40-character commit required');
  object(ai.runtime, `${at}.runtime`, 'host runtime required');
  text(ai.runtime.name, `${at}.runtime.name`); text(ai.runtime.version, `${at}.runtime.version`);
  if (ai.runtime.url !== undefined) url(ai.runtime.url, `${at}.runtime.url`);
  object(ai.host, `${at}.host`, 'host requirements required');
  text(ai.host.architecture, `${at}.host.architecture`); text(ai.host.python, `${at}.host.python`);
  if (ai.host.setup !== undefined) catalogFile(root, `toolchain/${ai.host.setup}`);
  images(ai.images, `${at}.images`);
  need(Array.isArray(ai.references ?? []), `${at}.references`, 'list of references required');
  for (const ref of ai.references ?? []) { text(ref?.label, `${at}.references.label`); url(ref.url, `${at}.references.url`); }
  if (ai.note !== undefined) text(ai.note, `${at}.note`);
  vendorDetails(ai.vendor_details, `${at}.vendor_details`);
  need(Array.isArray(data.toolchains), `${where}.toolchains`, 'list of toolchain sections required (may be empty)');
  const ids = new Set();
  for (const item of data.toolchains) {
    const tw = `${where}.toolchains/${item?.id}`;
    need(sectionId.test(item?.id ?? '') && !ids.has(item.id), tw, 'unique lower-case section id required'); ids.add(item.id);
    text(item.title, `${tw}.title`);
    need(['documented', 'unverified'].includes(item.verification), tw, 'verification must be documented or unverified');
    need(Array.isArray(item.components), `${tw}.components`, 'components list required');
    if (item.verification === 'unverified') {
      need(item.components.length === 0, tw, 'an unverified toolchain must not advertise installers');
      text(item.note, `${tw}.note`);
      continue;
    }
    images(item.images, `${tw}.images`);
    object(item.host, `${tw}.host`, 'documented host required');
    text(item.host.os, `${tw}.host.os`); text(item.host.architecture, `${tw}.host.architecture`);
    evidence(item.evidence, `${tw}.evidence`);
    if (item.guide !== undefined) {
      text(item.guide?.label, `${tw}.guide.label`);
      need(docsRoute.test(item.guide.route ?? ''), `${tw}.guide.route`, 'documentation route required');
    }
    need(item.components.length, tw, 'a documented toolchain lists its installers');
    const names = new Set();
    for (const component of item.components) {
      for (const key of ['name', 'version', 'file']) text(component?.[key], `${tw}.components.${key}`);
      need(!names.has(component.name), tw, `duplicate component ${component.name}`); names.add(component.name);
      url(component.url, `${tw}.components.url`);
      need(sha256.test(component.sha256 ?? '') && Number.isSafeInteger(component.bytes) && component.bytes > 0, tw, 'installer hash and size required');
    }
  }
  return data;
}

/** models.json schema_version 3 and compat/compat.json schema_version 2. */
export function checkModels(root) {
  const catalog = json(root, 'models.json'), compat = json(root, 'compat/compat.json');
  need(catalog.schema_version === 3 && Array.isArray(catalog.models) && catalog.models.length, 'models/models.json', 'unsupported or empty model catalog: catalog contract 3 reads schema_version 3');
  need(compat.schema_version === 2 && Array.isArray(compat.baselines) && compat.baselines.length, 'models/compat/compat.json', 'unsupported or empty compatibility catalog: catalog contract 3 reads schema_version 2');
  text(compat.source, 'models/compat/compat.json.source');
  const baselines = new Set();
  for (const baseline of compat.baselines) {
    const bw = `models/compat/compat.json/${baseline?.board}/${baseline?.image}`;
    need(productId.test(baseline?.board ?? '') && ordinaryVersion.test(baseline.image ?? '') && !baselines.has(`${baseline.board}/${baseline.image}`), bw, 'unique board id and image version required');
    baselines.add(`${baseline.board}/${baseline.image}`);
    text(baseline.toolchain_version, `${bw}.toolchain_version`); text(baseline.runtime_version, `${bw}.runtime_version`);
    object(baseline.host_toolchain, `${bw}.host_toolchain`, 'host toolchain required');
    text(baseline.host_toolchain.version, `${bw}.host_toolchain.version`);
    need(commit.test(baseline.host_toolchain.commit ?? ''), `${bw}.host_toolchain.commit`, 'pinned 40-character commit required');
    vendorDetails(baseline.vendor_details, `${bw}.vendor_details`);
  }
  const seen = new Set();
  for (const model of catalog.models) {
    const where = `models/models.json/${model.id}`;
    need(typeof model.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(model.id) && !seen.has(model.id), where, 'unique safe model id required');
    seen.add(model.id);
    for (const key of ['task', 'runtime', 'input', 'toolchain_version']) text(model[key], `${where}.${key}`);
    strings(model.boards, `${where}.boards`); strings(model.images, `${where}.images`);
    need(['inventory', 'tutorial', 'audited-latency'].includes(model.verification), where, 'unknown verification state');
    catalogFile(root, `models/${model.id}/README.md`);
    for (const section of ['source', 'upstream_artifact']) {
      const ref = model[section];
      if (!ref && section === 'upstream_artifact') continue;
      need(ref, `${where}.${section}`, 'source reference required');
      url(ref.url, `${where}.${section}.url`);
      need(fs.readFileSync(catalogFile(root, ref.link), 'utf8').trim() === ref.url, where, `${ref.link} differs from catalog URL`);
      if (section === 'source') need(sha256.test(ref.sha256), where, 'source model SHA-256 required');
    }
    need(model.artifact?.status === 'pending-hosting' && model.artifact.download_url === null, where, 'only pending-hosting artifacts are supported by this contract');
    if (model.artifact.model_sha256 !== undefined) need(sha256.test(model.artifact.model_sha256), `${where}.artifact.model_sha256`, 'SHA-256 of the compiled model required');
    if (model.verification === 'audited-latency') {
      need(model.latency?.record, where, 'audited latency needs a raw record');
      const record = json(root, model.latency.record);
      // A compiled bundle holds a model derived from the source model, so a record
      // is checked against the published artifact when its checksum is known.
      need(record.model === model.id && record.model_sha256 === (model.artifact.model_sha256 ?? model.source.sha256) &&
        Array.isArray(record.samples_ms) && record.samples_ms.length === record.runs &&
        record.samples_ms.every(x => Number.isFinite(x) && x >= 0), where, 'latency record does not match model or sample count');
      need(Number.isFinite(record.mean_ms) && Math.abs(record.mean_ms - record.samples_ms.reduce((a,b) => a+b, 0) / record.runs) < 0.000001, where, 'latency mean differs from raw samples');
      for (const key of ['mean_ms', 'median_ms', 'p95_ms']) need(Number.isFinite(model.latency[key]) && Math.abs(model.latency[key] - record[key]) <= 0.000500001, where, `catalog ${key} differs from raw record rounded to three decimals`);
      need(model.latency.runs === record.runs && model.latency.warmup === record.warmup, where, 'catalog sampling parameters differ from raw record');
    } else need(model.latency === null, where, 'latency requires audited-latency evidence');
    for (const board of model.boards) for (const image of model.images) {
      need(compat.baselines.some(b => b.board === board && b.image === image && b.toolchain_version === model.toolchain_version), where, `no matching compatibility baseline for ${board}/${image}/${model.toolchain_version}`);
    }
  }
  return {catalog, compat};
}

export function checkExamples(root) {
  const data = json(root, 'examples.json');
  need(data.schema_version === 1 && Array.isArray(data.examples) && data.examples.length, 'examples/examples.json', 'unsupported or empty examples catalog');
  const seen = new Set();
  for (const item of data.examples) {
    const where = `examples/examples.json/${item.id}`;
    need(typeof item.id === 'string' && /^[a-z0-9-]+$/.test(item.id) && !seen.has(item.id), where, 'unique example id required'); seen.add(item.id);
    for (const key of ['title', 'category', 'notes']) text(item[key], `${where}.${key}`);
    need(item.verification === 'source-available', where, 'unknown verification state');
    need(typeof item.path === 'string' && item.readme === `${item.path}/README.md`, where, 'README must belong to the example directory');
    catalogFile(root, item.readme);
    strings(item.entrypoints, `${where}.entrypoints`);
    for (const file of item.entrypoints) {
      need(file.startsWith(`${item.path}/`) && !file.endsWith('.md'), where, 'entrypoint must be code in the example directory');
      catalogFile(root, file);
    }
    strings(item.boards, `${where}.boards`); strings(item.images, `${where}.images`); strings(item.models, `${where}.models`, {empty:true});
    need(/^\/docs\/[a-z0-9/-]+\/$/.test(item.documentation), where, 'documentation route required');
    if (item.toolchain) {
      // Names a documented section of the product's tools catalog (toolchains[].id).
      need(sectionId.test(item.toolchain.id ?? '') && Array.isArray(item.toolchain.components) && item.toolchain.components.length, where, 'invalid toolchain dependency');
      const names = new Set();
      for (const part of item.toolchain.components) {
        text(part.name, `${where}.toolchain.name`); text(part.version, `${where}.toolchain.version`);
        need(!names.has(part.name) && sha256.test(part.sha256 ?? ''), where, 'duplicate or unpinned toolchain component'); names.add(part.name);
      }
    }
  }
  return data;
}

// Each business repository routes product-specific catalogs through products.json:
// products/<dir>/ holds one board's tools, models or examples. Products are never
// assumed to share files; a planned product has only a README until it is active.
// developer passes its registry as {products: {<id>: <catalog directory>}}; source
// CI, which has no registry, checks the products/<id without dashes> convention.
export function checkProducts(root, kind, {products} = {}) {
  const check = {tools: checkTools, models: checkModels, examples: checkExamples}[kind];
  need(check, 'products.json', 'unsupported repository kind');
  const index = json(root, 'products.json'), where = 'products.json';
  need(index.schema_version === 1 && Array.isArray(index.products) && index.products.length, where, 'unsupported or empty product index');
  const seen = new Set(), result = {};
  for (const item of index.products) {
    const known = products ? Object.hasOwn(products, item.id) : productId.test(item.id ?? '');
    need(typeof item.id === 'string' && known && !seen.has(item.id), `${where}/${item.id}`, 'unique known product id required'); seen.add(item.id);
    need(item.path === (products ? products[item.id] : `products/${item.id.replaceAll('-', '')}`), `${where}/${item.id}`,
      products ? 'product directory differs from the developer registry' : 'product directory must be products/<board without dash>');
    need(['active', 'planned'].includes(item.status), `${where}/${item.id}`, 'status must be active or planned');
    catalogFile(root, `${item.path}/README.md`);
    if (item.status === 'planned') continue;
    const productRoot = path.join(root, item.path);
    const data = check(productRoot);
    const boards = kind === 'tools' ? [data.product]
      : kind === 'models' ? data.catalog.models.flatMap(m => m.boards) : data.examples.flatMap(e => e.boards);
    need(boards.every(board => board === item.id), `${item.path}`, `catalog entries must belong to ${item.id}`);
    result[item.id] = {path: item.path, data};
  }
  need(Object.keys(result).length, where, 'at least one active product required');
  return result;
}

// Cross-repository compatibility is checked by developer against this exact set.
export function checkCatalogCombination({tools, models, compat, examples, board}, docsRoot) {
  const ai = tools.ai_toolchain;
  for (const baseline of compat.baselines.filter(b => b.board === board.board && b.image === board.version)) {
    need(ai.images.includes(baseline.image) && baseline.toolchain_version === ai.version &&
      baseline.host_toolchain?.commit === ai.commit && baseline.runtime_version === ai.runtime.version,
    'composition/tools+models', `toolchain mismatch for ${baseline.board}/${baseline.image}`);
  }
  need(compat.baselines.some(b => b.board === board.board && b.image === board.version), `composition/${board.board}+models`, 'selected image has no model compatibility baseline');
  const byId = new Map(models.models.map(m => [m.id, m]));
  for (const item of examples.examples) {
    if (item.toolchain) {
      const selected = tools.toolchains.find(section => section.id === item.toolchain.id);
      need(selected?.verification === 'documented' && item.boards.every(b => b === tools.product) && item.images.every(v => selected.images.includes(v)) &&
        item.toolchain.components.length === selected.components.length && item.toolchain.components.every(required => selected.components.some(part => part.name === required.name && part.version === required.version && part.sha256 === required.sha256)),
        `composition/examples/${item.id}`, `toolchain ${item.toolchain.id} differs from the example requirement`);
    }
    for (const id of item.models) {
      const model = byId.get(id);
      need(model && item.boards.every(b => model.boards.includes(b)) && item.images.every(v => model.images.includes(v)),
        `composition/examples/${item.id}`, `missing or incompatible model ${id}`);
    }
    const relative = item.documentation.replace(/^\/docs\//, '').replace(/\/$/, '');
    const candidates = [`docs/${relative}.mdx`, `docs/${relative}.md`, `docs/${relative}/index.mdx`];
    need(candidates.some(file => fs.existsSync(path.join(docsRoot, file))), `composition/examples/${item.id}`, `missing documentation ${item.documentation}`);
  }
}
