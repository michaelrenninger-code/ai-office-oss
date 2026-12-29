// @vitest-environment node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveLocalesContribution } from '@nocobase/i18n';
import * as ast from 'typescript/unstable/ast';
import { API, type Checker } from 'typescript/unstable/sync';
import { describe, expect, it } from 'vitest';

import enUS from '../../client/locales/en-US.ts';
import zhCN from '../../client/locales/zh-CN.ts';
import clientPlugins from '../../client/plugins.ts';

const clientDirectory = fileURLToPath(new URL('../../client', import.meta.url));
const root = path.dirname(clientDirectory);
const localeDirectory = path.join(clientDirectory, 'locales');
const localeModules = import.meta.glob<Record<string, unknown>>(
  '../../client/locales/**/*.ts',
);

/** Every addressable key of a locale, as the dot-separated path `t()` is called with. */
function translationKeys(
  resource: Record<string, unknown>,
  prefix = '',
): string[] {
  return Object.entries(resource).flatMap(([key, value]) => {
    if (!prefix && key === 'overrides') return [];
    const keyPath = prefix ? prefix + '.' + key : key;
    return value && typeof value === 'object'
      ? translationKeys(value as Record<string, unknown>, keyPath)
      : [keyPath.replace(/_(?:zero|one|two|few|many|other)$/u, '')];
  });
}

function sourceFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(entryPath);
    return /\.tsx?$/u.test(entry.name) &&
      !entryPath.includes(`${path.sep}locales${path.sep}`)
      ? [entryPath]
      : [];
  });
}

const english = new Set(translationKeys(enUS as Record<string, unknown>));
const chinese = new Set(translationKeys(zhCN as Record<string, unknown>));
/** The literal first argument of `t()`: `t('projects.title')`, but not the prefix of `t('appearance.' + mode)`. */
const calledKey = /\bt\(\s*'([^'$]+)'(?!\s*\+)/gu;
/** A key completed by concatenation, `t('appearance.' + mode)`: only its prefix is static. */
const concatenatedKey = /\bt\(\s*'([^']+)'\s*\+/gu;
/** A key a route or registry names for later translation: `navigation: { title: 'navigation.projects' }`. */
const namedKey =
  /\b(?:title|labelKey):\s*'([a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+)+)'/gu;
/** A key the code completes at runtime, such as ``t(`projects.status.${status}`)``: only its prefix is static. */
const interpolatedKey = /\bt\(\s*\x60([^\x60]*?)\x24\{/gu;
/**
 * `useTranslation('@nocobase/app-plugin-users')`: the file translates in a plugin's namespace first, as a page ejected
 * with `nocobase plugin eject` does, and falls back to the application's for a key the plugin does not have. Or a
 * plugin's exported namespace constant such as `useTranslation(IN_APP_NOTIFICATION_CLIENT_NAMESPACE)`, as the file
 * plugin's Registry copy in `extensions/nocobase-file-component-ui` does (an application change): its namespace is not
 * named, so the file is checked for its `APP_NS` keys alone.
 */
const pluginNamespace =
  /\buseTranslation\(\s*(?:'([^']+)'|[A-Z][A-Z0-9_]*NAMESPACE\b)/u;
/** `t('userManagement.phone', { ns: APP_NS })`: a key of the application's own, wherever the file translates. */
const applicationKey =
  /\bt\(\s*'([^'$]+)'\s*,\s*\{[^}]*\bns:\s*APP_NS\b[^}]*\}/gu;

/**
 * The English keys of a plugin this application registers, or `undefined` for a namespace it does not register. A key
 * the plugin has is translated by the plugin; any other key in a file translating in its namespace is the
 * application's, added to a copy of one of its pages.
 */
async function pluginKeys(
  namespace: string,
): Promise<ReadonlySet<string> | undefined> {
  const plugin = clientPlugins.plugins.find(
    (candidate) => candidate.packageName === namespace,
  );
  if (!plugin?.locales) return undefined;
  const module = await resolveLocalesContribution(plugin.locales);
  const loaders = ('default' in module ? module.default : module) as Record<
    string,
    () => Promise<Record<string, unknown>>
  >;
  const loaded = await loaders['en-US']?.();
  if (!loaded) return undefined;
  const resource = (loaded.default ?? loaded) as Record<string, unknown>;
  return new Set(translationKeys(resource));
}

interface References {
  readonly file: string;
  readonly keys: readonly string[];
  readonly prefixes: readonly string[];
  readonly localKeys: readonly LocalKey[];
}

type LocalFactory = { file: string; name: string; accessors: string[] };
type LocalKey = LocalFactory & { key: string };
const factoryPath = ({ name, accessors }: LocalFactory) =>
  [name, ...accessors].join('.');

function localFactory(call: ast.CallExpression, checker: Checker) {
  const declaration = checker
    .getResolvedSignature(call)
    ?.declaration?.resolve();
  if (!declaration) return;
  const file = declaration.getSourceFile().fileName;
  if (!file.startsWith(localeDirectory + path.sep)) return;
  const accessors: string[] = [];
  for (let node: ast.Node | undefined = declaration; node; node = node.parent) {
    if (ast.isFunctionDeclaration(node) && node.name)
      return { file, name: node.name.text, accessors };
    if (
      node.parent &&
      ast.isObjectLiteralExpression(node.parent) &&
      (ast.isPropertyAssignment(node) || ast.isMethodDeclaration(node))
    ) {
      const property = ast.isComputedPropertyName(node.name)
        ? node.name.expression
        : node.name;
      if (ast.isIdentifier(property) && ast.isComputedPropertyName(node.name))
        return;
      if (
        !ast.isIdentifier(property) &&
        !ast.isStringLiteral(property) &&
        !ast.isNumericLiteral(property)
      )
        return;
      accessors.unshift(property.text);
    }
  }
}

function readableKeys(argument: ast.Expression, checker: Checker): string[] {
  if (
    ast.isStringLiteral(argument) ||
    ast.isNoSubstitutionTemplateLiteral(argument)
  )
    return [argument.text];
  const type = checker.getTypeAtLocation(argument);
  return (type?.getTypes() ?? (type ? [type] : [])).flatMap((value) =>
    typeof value.value === 'string' ? [value.value] : [],
  );
}

/** Resolve the binding at each call, since one file can use both kinds of translator. */
function localReferences(source: ast.SourceFile, checker: Checker) {
  const calls: ast.CallExpression[] = [];
  function collect(node: ast.Node) {
    if (
      ast.isCallExpression(node) &&
      ast.isIdentifier(node.expression) &&
      node.expression.text === 't' &&
      node.arguments.length
    )
      calls.push(node);
    node.forEachChild(collect);
  }
  collect(source);
  const localKeys = new Map<string, LocalKey>();
  const positions = new Set<number>();
  for (const call of calls) {
    const factory = localFactory(call, checker);
    if (!factory) continue;
    positions.add(call.expression.getStart(source));
    for (const key of readableKeys(call.arguments[0], checker))
      localKeys.set(
        JSON.stringify([factory.file, factory.name, factory.accessors, key]),
        {
          ...factory,
          key,
        },
      );
  }
  // Preserve offsets and skip only the local call names in the application scan.
  const code = source.text.split('');
  for (const position of positions) code[position] = ' ';
  return { code: code.join(''), localKeys: [...localKeys.values()] };
}

async function localWord(
  reference: LocalKey,
  locale: string,
): Promise<unknown> {
  const file = path.relative(root, reference.file).split(path.sep).join('/');
  const load = localeModules['../../' + file];
  const factory = load && (await load())[reference.name];
  if (typeof factory !== 'function')
    throw new Error(
      'Locale factory unavailable: ' + reference.name + ' in ' + file,
    );
  let translate: unknown = factory(locale);
  let receiver: object | undefined;
  for (const accessor of reference.accessors) {
    if (
      typeof translate !== 'object' ||
      !translate ||
      !Object.hasOwn(translate, accessor)
    )
      throw new Error('Locale accessor unavailable: ' + factoryPath(reference));
    receiver = translate;
    translate = Reflect.get(receiver, accessor);
  }
  if (typeof translate !== 'function')
    throw new Error(
      'Locale binding is not callable: ' + factoryPath(reference),
    );
  return translate.call(receiver, reference.key);
}

/**
 * The keys and key prefixes one source file references. Comment lines are skipped, and the rest is scanned as one
 * text, so a `t(` call that Prettier wrapped onto several lines is still read.
 */
function scan(source: string): {
  readonly keys: Set<string>;
  readonly prefixes: Set<string>;
  readonly applicationKeys: Set<string>;
} {
  const code = source
    .split('\n')
    .filter((line) => !/^\s*(?:\/\/|\*)/u.test(line))
    .join('\n');
  const keys = new Set<string>();
  const prefixes = new Set<string>();
  for (const match of code.matchAll(calledKey)) keys.add(match[1]);
  for (const match of code.matchAll(namedKey)) keys.add(match[1]);
  for (const match of code.matchAll(interpolatedKey)) prefixes.add(match[1]);
  for (const match of code.matchAll(concatenatedKey)) prefixes.add(match[1]);
  const applicationKeys = new Set<string>();
  for (const match of code.matchAll(applicationKey))
    applicationKeys.add(match[1]);
  return { keys, prefixes, applicationKeys };
}

/**
 * The keys and key prefixes of one source file the application has to translate. In a file translating in a plugin's
 * namespace, such as a page ejected from the plugin, those are the keys asked for with `{ ns: APP_NS }`, and any other
 * key the plugin lacks, which falls back to the application's namespace; the plugin's own keys are left out. A file in
 * the namespace of a package this application does not register is checked for its `APP_NS` keys alone.
 */
async function applicationReferences(source: string): Promise<{
  readonly keys: ReadonlySet<string>;
  readonly prefixes: ReadonlySet<string>;
}> {
  const { keys, prefixes, applicationKeys } = scan(source);
  const match = pluginNamespace.exec(source);
  if (!match) return { keys, prefixes };
  const owned = match[1] === undefined ? undefined : await pluginKeys(match[1]);
  if (!owned) return { keys: applicationKeys, prefixes: new Set() };
  return {
    keys: new Set(
      [...keys].filter((key) => applicationKeys.has(key) || !owned.has(key)),
    ),
    prefixes: new Set(
      [...prefixes].filter(
        (prefix) => ![...owned].some((key) => key.startsWith(prefix)),
      ),
    ),
  };
}

async function referencedKeys(): Promise<References[]> {
  const projectFile = path.join(root, 'tsconfig.json');
  const api = new API({ cwd: root });
  const snapshot = api.updateSnapshot({ openProjects: [projectFile] });
  try {
    const project = snapshot.getProject(projectFile);
    if (!project) throw new Error('TypeScript client project unavailable');
    const references: References[] = [];
    for (const file of sourceFiles(clientDirectory)) {
      const source = project.program.getSourceFile(file);
      if (!source)
        throw new Error('TypeScript client source unavailable: ' + file);
      const { code, localKeys } = localReferences(source, project.checker);
      const found = await applicationReferences(code);
      references.push({
        file: path.relative(clientDirectory, file),
        keys: [...found.keys].sort(),
        prefixes: [...found.prefixes].sort(),
        localKeys,
      });
    }
    return references;
  } finally {
    snapshot.dispose();
    api.close();
  }
}

const references = await referencedKeys();

describe('application translations', () => {
  const missingLocal = async (
    locale: string,
    sources: readonly Pick<References, 'file' | 'localKeys'>[] = references,
  ): Promise<string[]> => {
    const failures: string[] = [];
    for (const { file, localKeys } of sources) {
      for (const reference of localKeys) {
        try {
          const value = await localWord(reference, locale);
          if (typeof value === 'string' && value.trim()) continue;
        } catch (error) {
          failures.push(
            `${factoryPath(reference)}.${reference.key} (${file}): ${String(error)}`,
          );
          continue;
        }
        failures.push(`${factoryPath(reference)}.${reference.key} (${file})`);
      }
    }
    return failures;
  };
  const missing = (written: ReadonlySet<string>): string[] =>
    references.flatMap(({ file, keys }) =>
      keys
        .filter((key) => !written.has(key))
        .map((key) => key + ' (' + file + ')'),
    );
  const missingFamilies = (written: ReadonlySet<string>): string[] =>
    references.flatMap(({ file, prefixes }) =>
      prefixes
        .filter((prefix) => ![...written].some((key) => key.startsWith(prefix)))
        .map((prefix) => prefix + '… (' + file + ')'),
    );

  it('reads the keys the application uses', () => {
    // Guards the scan itself: a regex that quietly stops matching would turn this suite into a no-op.
    expect(
      references.reduce((total, { keys }) => total + keys.length, 0),
    ).toBeGreaterThan(10);
  });

  it('reads a t() call that Prettier wrapped onto several lines', () => {
    expect([
      ...scan("t(\n  'projects.delete.title',\n  { name },\n)").keys,
    ]).toEqual(['projects.delete.title']);
  });

  it('resolves locally bound translators and reads keys from their source locale modules', async () => {
    const offer = references.find(
      ({ file }) => file === 'pages/settings/office-offer-settings.tsx',
    );
    const amount = offer?.localKeys.find(({ key }) => key === 'amount');
    expect(amount).toMatchObject({ name: 'officeOfferText', key: 'amount' });
    expect(offer?.keys).not.toContain('amount');
    await expect(localWord(amount!, 'en-US')).resolves.toBe(
      'Minimum amount in EUR',
    );
    await expect(localWord(amount!, 'zh-CN')).resolves.toBe('最低金额（欧元）');
    await expect(
      localWord({ ...amount!, key: 'missing' }, 'en-US'),
    ).rejects.toThrow();
    const contacts = references.find(
      ({ file }) => file === 'pages/profile-preview/ContactList.tsx',
    );
    expect(contacts?.localKeys).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'contactListText', key: 'edit' }),
        expect.objectContaining({
          name: 'contactListText',
          key: 'emailColumn',
        }),
      ]),
    );
  });

  it('calls the resolved locale accessor and reports a missing key at that accessor', async () => {
    const file = 'pages/profile-preview/ContactListStorage.tsx';
    const storage = references.find((entry) => entry.file === file);
    const title = storage?.localKeys.find(({ key }) => key === 'title');
    expect(title).toMatchObject({
      name: 'privateContactStorageText',
      accessors: ['label'],
      key: 'title',
    });
    if (!title) throw new Error('Storage translation binding unavailable');
    await expect(localWord(title, 'en-US')).resolves.toBe('Storage check');
    await expect(localWord(title, 'zh-CN')).resolves.toBe('存储检查');
    for (const locale of ['en-US', 'zh-CN']) {
      await expect(
        missingLocal(locale, [
          {
            file,
            localKeys: [title, { ...title, key: 'missing' }],
          },
        ]),
      ).resolves.toEqual([
        expect.stringContaining(
          `privateContactStorageText.label.missing (${file})`,
        ),
      ]);
    }
  });

  it("reads only the application's own keys in a page translating in a plugin's namespace", async () => {
    // An ejected copy of a plugin page keeps the plugin's keys and adds the application's, such as a column header.
    // `management.name` is also a key of the plugin's, but `{ ns: APP_NS }` asks for the application's.
    const copy = [
      "const { t } = useTranslation('@nocobase/app-plugin-users');",
      "t('management.users');",
      "t('userManagement.phone', { ns: APP_NS });",
      "t('management.name', { ns: APP_NS });",
      't(`management.${field}`);',
    ].join('\n');
    await expect(applicationReferences(copy)).resolves.toEqual({
      keys: new Set(['userManagement.phone', 'management.name']),
      prefixes: new Set(),
    });
  });

  it('translates every key the application uses into English', async () => {
    expect(missing(english)).toEqual([]);
    expect(await missingLocal('en-US')).toEqual([]);
  });

  it('translates every key the application uses into Chinese', async () => {
    expect(missing(chinese)).toEqual([]);
    expect(await missingLocal('zh-CN')).toEqual([]);
  });

  it('translates the key families the application completes at runtime', () => {
    expect(missingFamilies(english)).toEqual([]);
    expect(missingFamilies(chinese)).toEqual([]);
  });
});
