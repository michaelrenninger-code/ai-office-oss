import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const groupSizes = [21, 20, 17, 13, 13, 11, 11, 10, 11];
const historic = {
  'ak/AK-09': 'W7',
  'area/E01': 'W5',
  'area/E02': 'W6',
  'area/E03': 'W3',
  'area/E04': 'W3',
  'area/E07': 'W2',
  'area/E08': 'W1/W4',
  'area/E09': 'W1/W7',
  'gap/accounts': 'W3',
  'gap/crm': 'W2',
  'gap/provider': 'W6',
  'rule/AI': 'W6',
  'rule/Auth': 'W1',
  'rule/Catalog': 'W2',
  'rule/Instruction': 'W6',
  'rule/Intent': 'W6',
  'rule/Knowledge': 'W6',
  'rule/Provider': 'W6',
  'rule/Schema': 'W2',
  'rule/Security': 'W7',
  'rule/Service': 'W3',
  'rule/TestChange': 'W2.3/W6.2',
  'rule/Versions': 'W5',
};
const historyGroup = 'Historical cross-checks';
const inventory = new Map(
  Object.keys(historic).map((id) => [id, historyGroup]),
);
for (const [index, count] of groupSizes.entries()) {
  const section = 'E0' + (index + 1);
  for (let position = 1; position <= count; position++) {
    inventory.set(section + '-' + String(position).padStart(2, '0'), section);
  }
}

const external = [
  'ABNAHMEMATRIX-AI-OFFICE.md',
  'PRUEFREGISTER-AI-OFFICE.md',
  'UMSETZUNGSPROMPT-AI-OFFICE.md',
];
const externalLinks = external.map((name) => '../../../' + name);
const registerPath = 'docs/ai-office/PHASE-A-EVIDENCE.md';
const root = realpathSync(fileURLToPath(new URL('..', import.meta.url)));

const idRow = /^\|\s*(?:E\d{2}-\d{2}|(?:ak|area|gap|rule)\/[^\s|]+)\s*\|/;

function columns(line) {
  return line
    .trim()
    .slice(1, -1)
    .split('|')
    .map((value) => value.trim());
}

function hyperlinks(text) {
  return Array.from(
    text.matchAll(/\[[^\]\n]+\]\((<[^<>\n]+>|[^\s)]+)\)/g),
    (match) => match[1].replace(/^<|>$/g, ''),
  );
}

function collect(map, id, cells, label, errors) {
  if (map.has(id)) errors.push(label + ' duplicates ' + id);
  map.set(id, cells);
}

function checkInventory(rows, label, errors) {
  for (const id of inventory.keys()) {
    if (!rows.has(id)) errors.push(label + ' is missing ' + id);
  }
  for (const id of rows.keys()) {
    if (!inventory.has(id))
      errors.push(label + ' includes an unknown ID ' + id);
  }
}

function reviewSources(sources, errors) {
  for (const [name, text] of Object.entries(sources)) {
    const rows = new Map();
    for (const line of text.split(/\r?\n/)) {
      if (!idRow.test(line)) continue;
      const cells = columns(line);
      collect(rows, cells[0], cells, name, errors);
    }
    checkInventory(rows, name, errors);
    for (const [id, expected] of Object.entries(historic)) {
      const row = rows.get(id);
      if (!row) continue;
      const matrix = name === external[0];
      // The old register uses W0 for this row. The acceptance matrix supersedes it.
      const sourceExpected =
        id === 'rule/TestChange' && !matrix ? 'W0' : expected;
      const work = (matrix ? row[1] : row[2])?.replace(/\s/g, '');
      if (work !== sourceExpected)
        errors.push(name + ' work package mismatch for ' + id);
    }
  }
}

export function auditRegister(markdown, { sources, inspectLink }) {
  const errors = [];
  const rows = new Map();
  let section = '';
  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      section = /^## (E\d{2}) · /.exec(line)?.[1] ?? line.slice(3).trim();
      continue;
    }
    if (
      !/^\|.*\|\s*$/.test(line) ||
      (!/^E\d{2}$/.test(section) &&
        section !== historyGroup &&
        !idRow.test(line))
    )
      continue;
    const cells = columns(line);
    const [id, position, grade, evidence, gap, check] = cells;
    if (id === 'ID' || /^[-:]+$/.test(id)) continue;
    collect(rows, id, cells, 'Register', errors);
    if (inventory.get(id) !== section)
      errors.push(id + ' occurs in the wrong section');
    if (cells.length !== 6 || !position || !gap || !check || !evidence)
      errors.push(id + ' must have six nonempty columns');
    if (!['D', 'I', 'C'].includes(grade))
      errors.push(id + ' has an unsupported evidence grade');
    if (
      !hyperlinks(evidence ?? '').some((url) =>
        /^\.\.\/\.\.\/(?:client|server|database|scripts|tests)\//.test(url),
      )
    )
      errors.push(id + ' has no linked consumer or test in its evidence cell');
    if (historic[id] && position !== historic[id])
      errors.push(id + ' has the wrong work package');
  }
  checkInventory(rows, 'Register', errors);
  if (sources) reviewSources(sources, errors);
  const links = new Set(hyperlinks(markdown));
  for (const expected of externalLinks) {
    if (!links.has(expected)) errors.push('Missing source link ' + expected);
  }
  for (const url of links) {
    const failure = inspectLink(url);
    if (failure) errors.push(url + ' ' + failure);
  }
  return {
    positions: [...rows.keys()].filter((id) => /^E\d{2}-\d{2}$/.test(id))
      .length,
    historical: [...rows.keys()].filter(
      (id) => inventory.get(id) === historyGroup,
    ).length,
    links: links.size,
    errors,
  };
}

function repoPath(absolute) {
  const rel = relative(root, absolute);
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel))
    return null;
  return rel.split(sep).join('/');
}

export function inspectLinks(snapshot, repositoryOnly, revision) {
  return (url) => {
    if (externalLinks.includes(url)) {
      if (repositoryOnly) return;
      return statSync(resolve(root, 'docs/ai-office', url), {
        throwIfNoEntry: false,
      })?.isFile()
        ? undefined
        : 'is missing';
    }
    if (/^(?:[a-z][a-z\d+.-]*:|\/|\\)/i.test(url))
      return 'must be a relative repository link';
    const [file, fragment, extra] = url.split('#');
    if (!file || extra !== undefined) return 'has an invalid path or fragment';
    try {
      const path = resolve(root, 'docs/ai-office', decodeURIComponent(file));
      const tracked = repoPath(path);
      if (!tracked) return 'escapes the repository';
      if (revision === undefined) {
        if (!repoPath(realpathSync(path))) return 'escapes the repository';
        if (!statSync(path).isFile()) return 'is not a file';
      }
      if (!snapshot.has(tracked)) return 'is absent from the reviewed revision';
      if (fragment !== undefined) {
        const match = /^L([1-9]\d*)$/.exec(fragment);
        if (!match) return 'has an invalid line reference';
        const text =
          revision === undefined
            ? readFileSync(path, 'utf8')
            : execFileSync('git', ['show', `${revision}:${tracked}`], {
                cwd: root,
                encoding: 'utf8',
              });
        if (Number(match[1]) > text.trimEnd().split(/\r?\n/).length)
          return 'has an invalid line reference';
      }
    } catch (error) {
      return error.code === 'ENOENT'
        ? 'is missing'
        : 'could not be read as a repository file';
    }
  };
}

function main(args) {
  const repositoryOnly = args.length === 1 && args[0] === '--repository-only';
  if (args.length && !repositoryOnly)
    throw Error('Usage: node scripts/office-evidence.mjs [--repository-only]');
  const markdown = readFileSync(resolve(root, registerPath), 'utf8');
  const revisions = [
    ...markdown.matchAll(/^Reviewed source: `([a-f0-9]{40})`$/gm),
  ];
  if (revisions.length !== 1)
    throw Error('Expected exactly one full reviewed Git revision');
  const revision = revisions[0][1];
  const snapshot = new Set(
    execFileSync('git', ['ls-tree', '-r', '-z', revision], {
      cwd: root,
      encoding: 'utf8',
    })
      .split('\0')
      .flatMap((entry) => {
        // Only regular files in the reviewed tree, excluding symbolic links.
        const file = /^100(?:644|755) blob [a-f0-9]+\t([\s\S]+)$/.exec(entry);
        return file ? [file[1]] : [];
      }),
  );
  const sources = repositoryOnly
    ? undefined
    : Object.fromEntries(
        external
          .slice(0, 2)
          .map((name) => [
            name,
            readFileSync(resolve(root, '..', name), 'utf8'),
          ]),
      );
  const result = auditRegister(markdown, {
    sources,
    inspectLink: inspectLinks(snapshot, repositoryOnly, revision),
  });
  console.log(
    JSON.stringify({
      revision,
      sourceComparison: repositoryOnly ? 'skipped' : 'checked',
      ...result,
    }),
  );
  process.exitCode = Number(result.errors.length > 0);
}

if (import.meta.main) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
