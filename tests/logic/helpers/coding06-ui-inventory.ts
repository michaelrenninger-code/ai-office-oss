import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import * as ast from 'typescript/unstable/ast';
import {
  API,
  SymbolFlags,
  type Checker,
  type Symbol as TypeScriptSymbol,
} from 'typescript/unstable/sync';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const clientConfig = path.join(repository, 'tsconfig.json');
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const boundedText = 120;
const hintLimit = 12;

const nativeFields = new Set(['input', 'textarea', 'select']);
const selectionRoles = new Set([
  'checkbox',
  'combobox',
  'listbox',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'radio',
  'radiogroup',
  'slider',
  'spinbutton',
  'switch',
  'tab',
]);
const bindingNames = new Set([
  'name',
  'id',
  'value',
  'defaultValue',
  'checked',
  'defaultChecked',
  'selected',
  'selectedKey',
  'selectedKeys',
  'selectedValue',
  'selection',
  'values',
  'choices',
  'options',
  'items',
  'field',
  'fields',
  'control',
  'input',
  'definition',
  'draft',
  'type',
  'role',
  'hidden',
  'disabled',
  'readOnly',
  'required',
  'multiple',
  'form',
  'list',
  'min',
  'max',
  'step',
  'maxLength',
  'accept',
  'placeholder',
  'label',
  'title',
  'change',
  'setValue',
  'contentEditable',
]);
const explicitSelection = [
  'aria-checked',
  'aria-pressed',
  'aria-selected',
  'aria-activedescendant',
];
const setters = [
  'onChange',
  'onValueChange',
  'onCheckedChange',
  'onSelect',
  'onSelectionChange',
  'onInput',
  'onCommit',
  'onSubmit',
  'change',
  'setValue',
];
const formCalls = new Set(['useForm', 'useController', 'useFieldArray']);

function relative(file: string) {
  return path.relative(repository, file).split(path.sep).join('/');
}

function isRoot(file: string) {
  return (
    /(?:^client\/pages\/profile-preview\/|^client\/pages\/settings\/(?:office-|use-office-profile\.)|^client\/components\/crm\/profile-|^client\/c-contract\.)/u.test(
      file,
    ) &&
    /\.tsx?$/u.test(file) &&
    !file.endsWith('.d.ts')
  );
}

function location(node: ast.Node) {
  const source = node.getSourceFile();
  const { line, character } = source.getLineAndCharacterOfPosition(
    node.getStart(source),
  );
  return {
    file: relative(source.fileName),
    line: line + 1,
    column: character + 1,
  };
}

type Location = ReturnType<typeof location>;
type Origin =
  | (Location & { kind: 'local' | 'dynamic'; name: string })
  | { kind: 'external' | 'unresolved'; name: string };
type Hint = {
  kind: 'literal' | 'expression' | 'callback' | 'spread' | 'empty';
  value?: string | number | boolean | null;
  text?: string;
  truncated?: true;
  references?: string[];
  calls?: { target: string; arguments: string[] }[];
  properties?: string[];
  computed?: true;
};
type Guard = Location & {
  kind: 'if' | 'conditional' | 'short-circuit' | 'switch' | 'early-return';
  branch: 'truthy' | 'falsy' | 'nullish' | 'case' | 'default';
  expression: Hint;
};
type Repetition = Location & { method: string; source: Hint };
type Site = Location & {
  path: string;
  component: string;
  tag: string;
  origin?: Origin;
  props: Record<string, Hint>;
  bindings: string[];
  guards: Guard[];
  repeat: Repetition[];
};
type Control = Site & {
  kind:
    | 'native'
    | 'selection'
    | 'component'
    | 'choice'
    | 'action-candidate'
    | 'form'
    | 'form-binding';
};
type Gap = Location & {
  path: string;
  kind:
    | 'spread'
    | 'symbol'
    | 'computed-binding'
    | 'selection-role'
    | 'scope'
    | 'parse';
  reason: string;
};
type ContractAnchor = Location & {
  symbol: string;
  kind: string;
  members: {
    name: string;
    line: number;
    optional: boolean;
    variants: number[];
  }[];
};
type Opening = ast.JsxOpeningElement | ast.JsxSelfClosingElement;
type SiteNode = Opening | ast.CallExpression;

const jsx = (node: ast.Node): node is Opening =>
  ast.isJsxOpeningElement(node) || ast.isJsxSelfClosingElement(node);
const compact = (value: string) => value.replace(/\s+/gu, ' ').trim();
function text(node: ast.Node): string {
  return compact(node.getText()).slice(0, boundedText);
}

function shortText(node: ast.Node): Pick<Hint, 'text' | 'truncated'> {
  const value = compact(node.getText());
  return {
    text: value.slice(0, boundedText),
    ...(value.length > boundedText && { truncated: true }),
  };
}

function unique<T>(
  items: readonly T[],
  key: (value: T) => string = String,
): T[] {
  return [...new Map(items.map((item) => [key(item), item])).values()].slice(
    0,
    hintLimit,
  );
}

function literal(node: ast.Node): Hint | undefined {
  if (ast.isStringLiteral(node) || ast.isNoSubstitutionTemplateLiteral(node)) {
    const value = node.text;
    return {
      kind: 'literal',
      value: value.slice(0, boundedText),
      ...(value.length > boundedText && { truncated: true }),
    };
  }
  if (ast.isNumericLiteral(node))
    return { kind: 'literal', value: Number(node.text) };
  if (
    node.kind === ast.SyntaxKind.TrueKeyword ||
    node.kind === ast.SyntaxKind.FalseKeyword
  )
    return { kind: 'literal', value: node.kind === ast.SyntaxKind.TrueKeyword };
  if (node.kind === ast.SyntaxKind.NullKeyword)
    return { kind: 'literal', value: null };
}

function hint(node: ast.Node | undefined, kind?: Hint['kind']): Hint {
  if (!node) return { kind: 'empty' };
  if (ast.isJsxExpression(node)) return hint(node.expression, kind);
  const immediate = literal(node);
  if (immediate && !kind) return immediate;
  const callback = ast.isArrowFunction(node) || ast.isFunctionExpression(node);
  const references: string[] = [];
  const calls: NonNullable<Hint['calls']> = [];
  const properties: string[] = [];
  const computed: string[] = [];
  function inspect(child: ast.Node) {
    if (
      ast.isPropertyAccessExpression(child) ||
      ast.isElementAccessExpression(child)
    ) {
      references.push(text(child));
      if (
        ast.isElementAccessExpression(child) &&
        !literal(child.argumentExpression)
      )
        computed.push(text(child));
    }
    if (ast.isCallExpression(child))
      calls.push({
        target: text(child.expression),
        arguments: child.arguments
          .slice(0, 5)
          .flatMap((argument) => (literal(argument) ? [text(argument)] : [])),
      });
    if (
      ast.isPropertyAssignment(child) ||
      ast.isShorthandPropertyAssignment(child)
    )
      properties.push(text(child.name));
    child.forEachChild(inspect);
  }
  inspect(node);
  return {
    kind: kind ?? (callback ? 'callback' : 'expression'),
    // Handlers are represented by calls, references and object keys. Their
    // implementation source is intentionally excluded from the export.
    ...(!callback && shortText(node)),
    ...(references.length && { references: unique(references) }),
    ...(calls.length && {
      calls: unique(calls, (call) => JSON.stringify(call)),
    }),
    ...(properties.length && { properties: unique(properties) }),
    ...(computed.length && { computed: true }),
  };
}

function propName(name: string) {
  return (
    bindingNames.has(name) ||
    /^aria-|^data-(?:control-|field|k$|office-|option|target)/u.test(name) ||
    /^on[A-Z]/u.test(name)
  );
}

function extractProps(node: SiteNode): Record<string, Hint> {
  if (jsx(node)) {
    return Object.fromEntries(
      node.attributes.properties.flatMap<[string, Hint]>((attribute, index) => {
        if (ast.isJsxSpreadAttribute(attribute))
          return [[`...${index}`, hint(attribute.expression, 'spread')]];
        const name = text(attribute.name);
        if (!propName(name)) return [];
        return [
          [
            name,
            attribute.initializer
              ? hint(attribute.initializer)
              : { kind: 'literal', value: true },
          ],
        ];
      }),
    );
  }
  const props = node.arguments[1];
  if (!props || props.kind === ast.SyntaxKind.NullKeyword) return {};
  if (!ast.isObjectLiteralExpression(props))
    return { '...0': hint(props, 'spread') };
  return Object.fromEntries(
    props.properties.flatMap<[string, Hint]>((property, index) => {
      if (ast.isSpreadAssignment(property))
        return [[`...${index}`, hint(property.expression, 'spread')]];
      const name = text(property.name).replace(/^['"]|['"]$/gu, '');
      if (!propName(name)) return [];
      if (ast.isPropertyAssignment(property))
        return [[name, hint(property.initializer)]];
      if (ast.isShorthandPropertyAssignment(property))
        return [[name, hint(property.name)]];
      return [[name, { kind: 'callback' }]];
    }),
  );
}

function tagOf(node: SiteNode): string {
  if (jsx(node)) return text(node.tagName);
  const arg = node.arguments[0];
  if (!arg) return 'createElement';
  return ast.isStringLiteral(arg) ? arg.text : text(arg);
}

function functionName(node: ast.Node): string | undefined {
  if (
    (ast.isFunctionDeclaration(node) ||
      ast.isFunctionExpression(node) ||
      ast.isMethodDeclaration(node)) &&
    node.name
  )
    return text(node.name);
  if (ast.isArrowFunction(node) || ast.isFunctionExpression(node)) {
    for (
      let parent = node.parent;
      parent && ast.isCallExpression(parent);
      parent = parent.parent
    ) {
      if (ast.isVariableDeclaration(parent.parent))
        return text(parent.parent.name);
    }
    if (
      ast.isVariableDeclaration(node.parent) ||
      ast.isPropertyAssignment(node.parent)
    )
      return text(node.parent.name);
  }
}

function context(
  node: SiteNode,
  tag: string,
): Pick<Site, 'path' | 'component' | 'guards' | 'repeat'> {
  const jsxParents: string[] = [];
  const guards: Guard[] = [];
  const repeat: Repetition[] = [];
  const functions: string[] = [];
  const guard = (
    condition: ast.Node,
    kind: Guard['kind'],
    branch: Guard['branch'],
  ) =>
    guards.push({
      ...location(condition),
      kind,
      branch,
      expression: hint(condition),
    });
  for (
    let child: ast.Node = node, parent = child.parent;
    parent;
    child = parent, parent = parent.parent
  ) {
    if (ast.isJsxElement(parent) && parent.openingElement !== node)
      jsxParents.push(tagOf(parent.openingElement));
    const scope = functionName(parent);
    if (scope) functions.push(scope);
    if (ast.isConditionalExpression(parent) && child !== parent.condition)
      guard(
        parent.condition,
        'conditional',
        child === parent.whenTrue ? 'truthy' : 'falsy',
      );
    if (ast.isIfStatement(parent) && child !== parent.expression)
      guard(
        parent.expression,
        'if',
        child === parent.thenStatement ? 'truthy' : 'falsy',
      );
    if (ast.isBinaryExpression(parent) && child === parent.right) {
      switch (parent.operatorToken.kind) {
        case ast.SyntaxKind.AmpersandAmpersandToken:
          guard(parent.left, 'short-circuit', 'truthy');
          break;
        case ast.SyntaxKind.BarBarToken:
          guard(parent.left, 'short-circuit', 'falsy');
          break;
        case ast.SyntaxKind.QuestionQuestionToken:
          guard(parent.left, 'short-circuit', 'nullish');
          break;
      }
    }
    if (ast.isCaseClause(parent) && child !== parent.expression)
      guard(parent.expression, 'switch', 'case');
    if (
      ast.isDefaultClause(parent) &&
      ast.isSwitchStatement(parent.parent.parent)
    )
      guard(parent.parent.parent.expression, 'switch', 'default');
    if (
      ast.isCallExpression(parent) &&
      parent.arguments.some((arg) => arg === child) &&
      ast.isPropertyAccessExpression(parent.expression)
    ) {
      const method = text(parent.expression.name);
      if (['map', 'flatMap', 'forEach', 'reduce'].includes(method))
        repeat.push({
          ...location(parent.expression),
          method,
          source: hint(parent.expression.expression),
        });
    }
    if (ast.isBlock(parent)) {
      for (const statement of parent.statements) {
        if (statement === child) break;
        if (!ast.isIfStatement(statement) || statement.elseStatement) continue;
        const body = statement.thenStatement;
        const last = ast.isBlock(body) ? body.statements.at(-1) : body;
        if (last && (ast.isReturnStatement(last) || ast.isThrowStatement(last)))
          guard(statement.expression, 'early-return', 'falsy');
      }
    }
  }
  const component =
    functions.find((name) => /^[A-Z]/u.test(name)) ??
    functions.at(-1) ??
    '(module)';
  const { line, column } = location(node);
  return {
    component,
    path: `${component}/${[...jsxParents.reverse(), tag].join('/')}@${line}:${column}`,
    guards: guards.reverse(),
    repeat: repeat.reverse(),
  };
}

function componentOrigin(
  symbol: TypeScriptSymbol | undefined,
  checker: Checker,
  tag: string,
): Origin {
  if (!symbol) return { kind: 'unresolved', name: tag };
  const actual =
    symbol.flags & SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol)
      : symbol;
  const declaration = actual.declarations[0]?.resolve();
  const name = actual.name === 'unknown' ? tag : actual.name;
  if (!declaration) return { kind: 'unresolved', name };
  const at = location(declaration);
  if (!at.file.startsWith('client/')) return { kind: 'external', name };
  const dynamic =
    ast.isBindingElement(declaration) ||
    declaration.kind === ast.SyntaxKind.Parameter ||
    declaration.kind === ast.SyntaxKind.PropertySignature ||
    (ast.isVariableDeclaration(declaration) &&
      declaration.initializer &&
      (ast.isElementAccessExpression(declaration.initializer) ||
        ast.isConditionalExpression(declaration.initializer)));
  return { ...at, kind: dynamic ? 'dynamic' : 'local', name };
}

function controlKind(
  tag: string,
  origin: Origin | undefined,
  props: Site['props'],
): Control['kind'] | undefined {
  const symbol = origin?.name ?? tag;
  if (
    nativeFields.has(tag) ||
    ('contentEditable' in props &&
      props.contentEditable.value !== false &&
      props.contentEditable.value !== 'false')
  )
    return 'native';
  if (
    tag === 'form' ||
    symbol === 'Form' ||
    symbol === 'FeedbackForm' ||
    (symbol.endsWith('Form') && 'onSubmit' in props)
  )
    return 'form';
  if (
    tag === 'option' ||
    /^(SelectItem|SelectOption|NativeSelectOption|ComboboxItem|RadioGroupItem|ToggleGroupItem|CommandItem)$/u.test(
      symbol,
    )
  )
    return 'choice';
  if (
    (typeof props.role?.value === 'string' &&
      selectionRoles.has(props.role.value)) ||
    explicitSelection.some((name) => name in props)
  )
    return 'selection';
  if (
    /^(?:Select|Combobox|RadioGroup|Checkbox|Switch|Toggle|ToggleGroup|Slider|RangeInput)$/u.test(
      symbol,
    ) ||
    /(?:Select|Picker|Radio|Checkbox|Switch|Toggle|Combobox)$/u.test(symbol)
  )
    return 'selection';
  if (/^(?:Controller|FormField)$/u.test(symbol)) return 'form-binding';
  if (
    /(?:Input|TextArea|Textarea|NumberField)$/iu.test(symbol) ||
    (origin && setters.some((name) => name in props))
  )
    return 'component';
  if (
    'onClick' in props &&
    (tag === 'button' || /Button|Choice|Item|Trigger/u.test(symbol))
  )
    return 'action-candidate';
}

function callsOf(node: ast.Node): string | undefined {
  if (!ast.isCallExpression(node)) return;
  if (ast.isIdentifier(node.expression)) return node.expression.text;
  if (ast.isPropertyAccessExpression(node.expression))
    return text(node.expression.name);
}

function membersAt(
  members: readonly ast.TypeElement[],
  variants: number[] = [],
): ContractAnchor['members'] {
  return members.flatMap((member) =>
    ast.isPropertySignatureDeclaration(member) ||
    ast.isMethodSignatureDeclaration(member)
      ? [
          {
            name: text(member.name),
            line: location(member).line,
            optional:
              member.postfixToken?.kind === ast.SyntaxKind.QuestionToken,
            variants,
          },
        ]
      : [],
  );
}

function declaredTypeMembers(
  type: ast.TypeNode,
  variants: number[] = [],
): ContractAnchor['members'] {
  if (ast.isTypeLiteralNode(type)) return membersAt(type.members, variants);
  if (ast.isParenthesizedTypeNode(type))
    return declaredTypeMembers(type.type, variants);
  if (ast.isIntersectionTypeNode(type))
    return type.types.flatMap((part) => declaredTypeMembers(part, variants));
  if (ast.isUnionTypeNode(type))
    return type.types.flatMap((part, index) =>
      declaredTypeMembers(part, [...variants, index]),
    );
  return [];
}

function declarations(source: ast.SourceFile): ContractAnchor[] {
  const file = relative(source.fileName);
  if (
    file !== 'client/c-contract.ts' &&
    file !== 'client/pages/settings/use-office-profile.ts'
  )
    return [];
  const anchors: ContractAnchor[] = [];
  for (const node of source.statements) {
    if (ast.isInterfaceDeclaration(node)) {
      anchors.push({
        ...location(node),
        symbol: node.name.text,
        kind: 'interface',
        members: membersAt(node.members),
      });
    } else if (ast.isTypeAliasDeclaration(node)) {
      anchors.push({
        ...location(node),
        symbol: node.name.text,
        kind: 'type',
        members: declaredTypeMembers(node.type),
      });
    } else if (ast.isFunctionDeclaration(node) && node.name) {
      anchors.push({
        ...location(node),
        symbol: node.name.text,
        kind: 'function',
        members: [],
      });
    }
  }
  return anchors;
}

const descriptions = {
  spread:
    'A runtime prop spread may supply or override values, callbacks and restrictions.',
  symbol:
    'The component target is external, unresolved or selected dynamically.',
  'computed-binding':
    'The property key is computed. A single bound field cannot be established statically.',
  'selection-role':
    'A click-driven action may be a choice, but no selection semantics are declared here.',
  scope:
    'Controls through runtime data, callback effects, CSS visibility and component-call boundaries require runtime checks.',
  parse: 'The compiler could not provide a complete parse for this file.',
} satisfies Record<Gap['kind'], string>;

const appendixRegistry = JSON.parse(
  readFileSync(path.join(repository, 'docs/ai-office/CODING06.json'), 'utf8'),
) as { appendix: Record<string, string[]> };

export function buildCoding06UiInventory() {
  const api = new API({ cwd: repository });
  try {
    const snapshot = api.updateSnapshot({ openProjects: [clientConfig] });
    try {
      const project = snapshot.getProject(clientConfig);
      if (!project)
        throw new Error('The TypeScript client project could not be opened');
      const { checker, program } = project;
      const roots = program
        .getSourceFileNames()
        .filter((file) => isRoot(relative(file)))
        .sort(byText);
      const rootFiles = new Set(roots.map(relative));
      const directFiles = new Set<string>();
      const files: { file: string; scope: 'root' | 'direct' }[] = [];
      const controls: Control[] = [];
      const components: Site[] = [];
      const contracts: ContractAnchor[] = [];
      const gaps: Gap[] = [];
      function scan(fileName: string, scope: 'root' | 'direct') {
        const source = program.getSourceFile(fileName);
        if (!source)
          throw new Error(
            `The TypeScript source could not be loaded: ${relative(fileName)}`,
          );
        files.push({ file: relative(fileName), scope });
        contracts.push(...declarations(source));
        const sites: SiteNode[] = [];
        function find(node: ast.Node) {
          if (jsx(node)) sites.push(node);
          else if (ast.isCallExpression(node)) {
            const callee = callsOf(node);
            if (
              (callee === 'createElement' && node.arguments.length) ||
              (callee && formCalls.has(callee))
            )
              sites.push(node);
          }
          node.forEachChild(find);
        }
        find(source);
        const targets = sites.map((node) =>
          jsx(node) ? node.tagName : node.arguments[0],
        );
        const lookup = targets.filter(
          (target): target is ast.Expression =>
            !!target && /^[A-Z]/u.test(text(target)),
        );
        const resolved = new Map(
          lookup.map((target, index) => [target, index]),
        );
        const symbols = lookup.length
          ? checker.getSymbolAtLocation(lookup)
          : [];
        for (const [index, node] of sites.entries()) {
          const call = ast.isCallExpression(node) ? callsOf(node) : undefined;
          const formBinding = call && formCalls.has(call);
          const target = targets[index];
          const tag = formBinding ? call : tagOf(node);
          const symbolIndex = target && resolved.get(target);
          const origin = /^[A-Z]/u.test(tag)
            ? componentOrigin(
                symbolIndex === undefined ? undefined : symbols[symbolIndex],
                checker,
                tag,
              )
            : undefined;
          const props =
            formBinding && ast.isCallExpression(node)
              ? Object.fromEntries(
                  node.arguments.map((argument, position) => [
                    `argument${position}`,
                    hint(argument),
                  ]),
                )
              : extractProps(node);
          const kind = formBinding
            ? 'form-binding'
            : controlKind(tag, origin, props);
          if (!kind && (!origin || origin.kind === 'external')) continue;
          const site: Site = {
            ...location(node),
            ...context(node, tag),
            tag,
            ...(origin && { origin }),
            props,
            bindings: Object.keys(props).filter(
              (name) =>
                !name.startsWith('...') &&
                ![
                  'type',
                  'role',
                  'title',
                  'label',
                  'placeholder',
                  'hidden',
                  'disabled',
                  'readOnly',
                  'required',
                ].includes(name),
            ),
          };
          const note = (kind: Gap['kind']) =>
            gaps.push({
              file: site.file,
              line: site.line,
              column: site.column,
              path: site.path,
              kind,
              reason: descriptions[kind],
            });
          if (origin?.kind === 'local' || origin?.kind === 'dynamic') {
            components.push(site);
            if (
              scope === 'root' &&
              origin.kind === 'local' &&
              !rootFiles.has(origin.file)
            )
              directFiles.add(origin.file);
          }
          if (kind) controls.push({ ...site, kind });
          if (Object.values(props).some(({ kind }) => kind === 'spread'))
            note('spread');
          if (origin && origin.kind !== 'local') note('symbol');
          if (Object.values(props).some(({ computed }) => computed))
            note('computed-binding');
          if (kind === 'action-candidate') note('selection-role');
        }
        for (const diagnostic of program.getSyntacticDiagnostics(fileName)) {
          const at = source.getLineAndCharacterOfPosition(diagnostic.pos);
          gaps.push({
            file: relative(fileName),
            line: at.line + 1,
            column: at.character + 1,
            path: '(source)',
            kind: 'parse',
            reason: descriptions.parse,
          });
        }
      }
      for (const file of roots) scan(file, 'root');
      for (const file of [...directFiles].sort(byText))
        scan(path.join(repository, file), 'direct');
      for (const site of components) {
        const origin = site.origin;
        if (
          origin?.kind === 'local' &&
          !rootFiles.has(origin.file) &&
          !directFiles.has(origin.file)
        )
          gaps.push({
            file: site.file,
            line: site.line,
            column: site.column,
            path: site.path,
            kind: 'scope',
            reason: descriptions.scope,
          });
      }
      const appendix = Object.entries(appendixRegistry.appendix)
        .filter(([id]) => /^E-[1-4]\.\d+$/u.test(id))
        .sort(([a], [b]) => byText(a, b))
        .map(([id, references]) => ({
          id,
          section: id.split('.')[0],
          references,
          status: 'unmapped' as const,
        }));
      return {
        version: 1 as const,
        files,
        controls,
        components,
        contracts,
        gaps,
        appendix,
        limits: descriptions.scope,
      };
    } finally {
      snapshot.dispose();
    }
  } finally {
    api.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.stdout.write(
    JSON.stringify(buildCoding06UiInventory(), null, 2) + '\n',
  );
}
