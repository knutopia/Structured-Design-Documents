import type {
  Bundle,
  SyntaxAtomDefinition,
  SyntaxBlockDefinition,
  SyntaxChoiceAlternative,
  SyntaxConfig,
  SyntaxEmitFieldValue,
  SyntaxLineClassifierClause,
  SyntaxLineKindDefinition,
  SyntaxSequenceItem,
  SyntaxStatementDefinition,
  SyntaxTokenSource,
  SyntaxTokenDeprecation,
  VocabularyToken
} from "../bundle/types.js";
import { tokenDeprecationErrors } from "../bundle/tokenDeprecations.js";

export interface ResolvedTokenSource {
  name: string;
  config: SyntaxTokenSource;
  entries: Array<Record<string, unknown>>;
  tokens: string[];
  tokenSet: Set<string>;
  tokensByFoldedValue: Map<string, string[]>;
  deprecatedTokens: Map<string, SyntaxTokenDeprecation>;
}

export interface ParserSyntaxRuntime {
  syntax: SyntaxConfig;
  tokenSources: Record<string, ResolvedTokenSource>;
  tokenSourcesByName: Map<string, ResolvedTokenSource>;
  patternsByRef: Map<string, RegExp>;
  lineKindsInPrecedenceOrder: SyntaxLineKindDefinition[];
  lineKindsByKind: Map<string, SyntaxLineKindDefinition>;
  statementsByName: Map<string, SyntaxStatementDefinition>;
  blocksByName: Map<string, SyntaxBlockDefinition>;
  atomsByName: Map<string, SyntaxAtomDefinition>;
  trailingCommentAllowedStatements: Set<string>;
  documentLeadingLineKinds: Set<string>;
  documentTrailingLineKinds: Set<string>;
}

interface CaptureDescriptor {
  repeated: boolean;
  emittedFieldNames: Set<string>;
}

type CaptureDescriptorMap = Map<string, CaptureDescriptor>;

function syntaxError(message: string): Error {
  return new Error(`Invalid parser syntax contract: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveTokenSource(bundle: Bundle, name: string, config: SyntaxTokenSource): ResolvedTokenSource {
  const vocabValue = (bundle.vocab as unknown as Record<string, unknown>)[config.key];
  if (!Array.isArray(vocabValue)) {
    throw syntaxError(`unknown token source '${name}' referenced vocab key '${config.key}'`);
  }

  const entries = vocabValue.map((entry, index) => {
    if (!isRecord(entry)) {
      throw syntaxError(`unknown token source '${name}' has non-object entry at index ${index}`);
    }

    const tokenValue = entry[config.token_field];
    if (typeof tokenValue !== "string") {
      throw syntaxError(
        `unknown token source '${name}' uses missing token field '${config.token_field}' on vocab key '${config.key}'`
      );
    }

    return entry;
  });

  const tokens = entries
    .map((entry) => entry[config.token_field])
    .filter((value): value is string => typeof value === "string");
  const tokensByFoldedValue = new Map<string, string[]>();
  const errors = tokenDeprecationErrors(config, tokens, bundle.syntax.parsing_model.case_sensitive);
  if (errors.length > 0) throw syntaxError(`token source '${name}': ${errors.join("; ")}`);
  for (const token of tokens) {
    const folded = token.toLowerCase();
    tokensByFoldedValue.set(folded, [...(tokensByFoldedValue.get(folded) ?? []), token]);
  }

  return {
    name,
    config,
    entries,
    tokens,
    tokenSet: new Set(tokens),
    tokensByFoldedValue,
    deprecatedTokens: new Map(Object.entries(config.deprecated_tokens ?? {}).map(([token, diagnostic]) => [
      bundle.syntax.parsing_model.case_sensitive ? token : token.toLowerCase(), diagnostic
    ]))
  };
}

export function syntaxTextEquals(runtime: ParserSyntaxRuntime, left: string, right: string): boolean {
  return runtime.syntax.parsing_model.case_sensitive
    ? left === right
    : left.toLowerCase() === right.toLowerCase();
}

export function syntaxTextStartsWith(
  runtime: ParserSyntaxRuntime,
  text: string,
  expected: string,
  cursor = 0
): boolean {
  const candidate = text.slice(cursor, cursor + expected.length);
  return syntaxTextEquals(runtime, candidate, expected);
}

export function resolveTokenSourceToken(
  runtime: ParserSyntaxRuntime,
  tokenSourceName: string,
  candidate: string
): string | undefined {
  const tokenSource = getTokenSource(runtime, tokenSourceName);
  if (runtime.syntax.parsing_model.case_sensitive) {
    return tokenSource.tokenSet.has(candidate) ? candidate : undefined;
  }

  const matches = tokenSource.tokensByFoldedValue.get(candidate.toLowerCase()) ?? [];
  return matches.length === 1 ? matches[0] : undefined;
}

export function findTokenSourceDeprecation(
  runtime: ParserSyntaxRuntime,
  tokenSourceName: string,
  candidate: string
): SyntaxTokenDeprecation | undefined {
  return getTokenSource(runtime, tokenSourceName).deprecatedTokens.get(
    runtime.syntax.parsing_model.case_sensitive ? candidate : candidate.toLowerCase()
  );
}

export function findTokenSourceCaseMismatch(
  runtime: ParserSyntaxRuntime,
  tokenSourceName: string,
  candidate: string
): string | undefined {
  if (!runtime.syntax.parsing_model.case_sensitive) {
    return undefined;
  }

  const tokenSource = getTokenSource(runtime, tokenSourceName);
  if (tokenSource.tokenSet.has(candidate)) {
    return undefined;
  }

  const matches = tokenSource.tokensByFoldedValue.get(candidate.toLowerCase()) ?? [];
  return matches.length === 1 ? matches[0] : undefined;
}

function buildPatterns(syntax: SyntaxConfig): Map<string, RegExp> {
  return new Map([
    ["lexical.identifier_pattern", new RegExp(syntax.lexical.identifier_pattern)],
    ["lexical.id_pattern", new RegExp(syntax.lexical.id_pattern)],
    ["lexical.version_number_pattern", new RegExp(syntax.lexical.version_number_pattern)],
    ["lexical.bare_value_pattern", new RegExp(syntax.lexical.bare_value_pattern)]
  ]);
}

function validatePatternRef(runtime: ParserSyntaxRuntime, patternRef: string, context: string): void {
  if (!runtime.patternsByRef.has(patternRef)) {
    throw syntaxError(`unknown pattern ref '${patternRef}' referenced by ${context}`);
  }
}

function validateTokenSourceRef(runtime: ParserSyntaxRuntime, tokenSourceName: string, context: string): void {
  if (!runtime.tokenSourcesByName.has(tokenSourceName)) {
    throw syntaxError(`unknown token source '${tokenSourceName}' referenced by ${context}`);
  }
}

function validateAtomRef(runtime: ParserSyntaxRuntime, atomName: string, context: string): void {
  if (atomName !== "quoted_string" && !runtime.atomsByName.has(atomName)) {
    throw syntaxError(`unknown atom '${atomName}' referenced by ${context}`);
  }
}

function validateStatementRef(runtime: ParserSyntaxRuntime, statementName: string, context: string): void {
  if (!runtime.statementsByName.has(statementName)) {
    throw syntaxError(`unknown statement '${statementName}' referenced by ${context}`);
  }
}

function validateBlockRef(runtime: ParserSyntaxRuntime, blockName: string, context: string): void {
  if (!runtime.blocksByName.has(blockName)) {
    throw syntaxError(`unknown block '${blockName}' referenced by ${context}`);
  }
}

function validateChoiceAlternative(runtime: ParserSyntaxRuntime, alternative: SyntaxChoiceAlternative, context: string): void {
  const hasAtom = typeof alternative.atom === "string";
  const hasPatternRef = typeof alternative.pattern_ref === "string";

  if (hasAtom === hasPatternRef) {
    throw syntaxError(`invalid choice alternative in ${context}`);
  }

  if (alternative.atom) {
    validateAtomRef(runtime, alternative.atom, context);
  }

  if (alternative.pattern_ref) {
    validatePatternRef(runtime, alternative.pattern_ref, context);
  }
}

function mergeCaptureDescriptor(
  captures: CaptureDescriptorMap,
  captureName: string,
  descriptor: CaptureDescriptor
): void {
  const existing = captures.get(captureName);
  if (!existing) {
    captures.set(captureName, descriptor);
    return;
  }

  captures.set(captureName, {
    repeated: existing.repeated || descriptor.repeated,
    emittedFieldNames: new Set([...existing.emittedFieldNames, ...descriptor.emittedFieldNames])
  });
}

function emittedFieldNames(emits?: { fields?: Record<string, SyntaxEmitFieldValue> }): Set<string> {
  return new Set(Object.keys(emits?.fields ?? {}));
}

function atomValueFieldNames(
  runtime: ParserSyntaxRuntime,
  atomName: string,
  cache: Map<string, Set<string>>,
  activeAtoms: Set<string>
): Set<string> {
  if (atomName === "quoted_string") {
    return new Set();
  }

  const cached = cache.get(atomName);
  if (cached) {
    return cached;
  }

  if (activeAtoms.has(atomName)) {
    throw syntaxError(`cyclic atom reference '${atomName}'`);
  }

  activeAtoms.add(atomName);
  const atom = getAtom(runtime, atomName);
  let fields = new Set<string>();

  if ("one_of" in atom) {
    for (const alternative of atom.one_of) {
      if (alternative.atom) {
        fields = new Set([...fields, ...atomValueFieldNames(runtime, alternative.atom, cache, activeAtoms)]);
      }
    }
  } else if ("sequence" in atom) {
    fields = emittedFieldNames(atom.emits);
  }

  activeAtoms.delete(atomName);
  cache.set(atomName, fields);
  return fields;
}

function choiceAlternativeFieldNames(
  runtime: ParserSyntaxRuntime,
  alternative: SyntaxChoiceAlternative,
  cache: Map<string, Set<string>>,
  activeAtoms: Set<string>
): Set<string> {
  return alternative.atom ? atomValueFieldNames(runtime, alternative.atom, cache, activeAtoms) : new Set();
}

function collectSequenceCaptureDescriptors(
  runtime: ParserSyntaxRuntime,
  sequence: SyntaxSequenceItem[],
  captures: CaptureDescriptorMap,
  atomFieldCache: Map<string, Set<string>>,
  activeAtoms: Set<string>
): void {
  for (const item of sequence) {
    if ("literal" in item || "whitespace" in item) {
      continue;
    }

    if ("optional" in item) {
      collectSequenceCaptureDescriptors(runtime, item.optional, captures, atomFieldCache, activeAtoms);
      continue;
    }

    if ("repeat" in item) {
      mergeCaptureDescriptor(captures, item.repeat.capture, {
        repeated: true,
        emittedFieldNames: atomValueFieldNames(runtime, item.repeat.atom, atomFieldCache, activeAtoms)
      });
      continue;
    }

    if ("pattern_ref" in item || "token_source" in item) {
      mergeCaptureDescriptor(captures, item.capture, {
        repeated: false,
        emittedFieldNames: new Set()
      });
      continue;
    }

    if ("atom" in item) {
      mergeCaptureDescriptor(captures, item.capture, {
        repeated: false,
        emittedFieldNames: atomValueFieldNames(runtime, item.atom, atomFieldCache, activeAtoms)
      });
      continue;
    }

    if ("one_of" in item) {
      let fields = new Set<string>();
      for (const alternative of item.one_of) {
        fields = new Set([...fields, ...choiceAlternativeFieldNames(runtime, alternative, atomFieldCache, activeAtoms)]);
      }
      mergeCaptureDescriptor(captures, item.capture, {
        repeated: false,
        emittedFieldNames: fields
      });
      continue;
    }

    if ("enclosure" in item) {
      mergeCaptureDescriptor(captures, item.capture, {
        repeated: false,
        emittedFieldNames: atomValueFieldNames(runtime, item.enclosure.inner_atom, atomFieldCache, activeAtoms)
      });
    }
  }
}

function buildSequenceCaptureDescriptors(
  runtime: ParserSyntaxRuntime,
  sequence: SyntaxSequenceItem[] | undefined,
  atomFieldCache: Map<string, Set<string>>
): CaptureDescriptorMap {
  const captures: CaptureDescriptorMap = new Map();
  if (!sequence) {
    return captures;
  }

  collectSequenceCaptureDescriptors(runtime, sequence, captures, atomFieldCache, new Set());
  return captures;
}

function validateCaptureFieldReference(
  fieldValue: string,
  captures: CaptureDescriptorMap,
  context: string
): void {
  const [captureName, ...path] = fieldValue.split(".");
  const capture = captures.get(captureName);
  if (!capture) {
    throw syntaxError(`invalid emit field reference '${fieldValue}' in ${context}`);
  }

  if (path.length === 0) {
    return;
  }

  if (capture.repeated || path.length !== 1) {
    throw syntaxError(`invalid emit field reference '${fieldValue}' in ${context}`);
  }

  const segment = path[0];
  if (segment === "raw_text" || segment === "value_kind" || capture.emittedFieldNames.has(segment)) {
    return;
  }

  throw syntaxError(`invalid emit field reference '${fieldValue}' in ${context}`);
}

function validateStatementEmitReferences(
  statementName: string,
  statement: SyntaxStatementDefinition,
  captures: CaptureDescriptorMap
): void {
  for (const [fieldName, fieldValue] of Object.entries(statement.emits?.fields ?? {})) {
    if (typeof fieldValue !== "string") {
      continue;
    }

    if (fieldValue === "after_comment_prefix" && statement.emits?.kind === "CommentLine") {
      continue;
    }

    validateCaptureFieldReference(fieldValue, captures, `statements.${statementName}.emits.fields.${fieldName}`);
  }
}

function validateAtomEmitReferences(
  atomName: string,
  atom: Extract<SyntaxAtomDefinition, { sequence: SyntaxSequenceItem[]; emits: unknown }>,
  captures: CaptureDescriptorMap
): void {
  for (const [fieldName, fieldValue] of Object.entries(atom.emits.fields ?? {})) {
    if (typeof fieldValue !== "string") {
      continue;
    }

    validateCaptureFieldReference(fieldValue, captures, `atoms.${atomName}.emits.fields.${fieldName}`);
  }
}

function validateFixedOrder(
  statementName: string,
  statement: SyntaxStatementDefinition,
  captures: CaptureDescriptorMap
): void {
  statement.fixed_order?.forEach((captureName, index) => {
    if (!captures.has(captureName)) {
      throw syntaxError(
        `unknown fixed_order capture '${captureName}' referenced by statements.${statementName}.fixed_order[${index}]`
      );
    }
  });
}

function validateBlockEmitReferences(
  runtime: ParserSyntaxRuntime,
  blockName: string,
  block: SyntaxBlockDefinition,
  statementCaptureDescriptors: Map<string, CaptureDescriptorMap>
): void {
  const headerCaptures = statementCaptureDescriptors.get(block.header_statement) ?? new Map<string, CaptureDescriptor>();

  for (const [fieldName, fieldValue] of Object.entries(block.emits.fields ?? {})) {
    if (typeof fieldValue !== "string") {
      continue;
    }

    if (fieldValue === "body_items") {
      continue;
    }

    const [scope, captureName, ...rest] = fieldValue.split(".");
    if (scope === "header" && captureName && rest.length === 0 && headerCaptures.has(captureName)) {
      continue;
    }

    throw syntaxError(`invalid block emit field reference '${fieldValue}' in blocks.${blockName}.emits.fields.${fieldName}`);
  }
}

function validateSequence(runtime: ParserSyntaxRuntime, sequence: SyntaxSequenceItem[], context: string): void {
  sequence.forEach((item, index) => {
    const itemContext = `${context}[${index}]`;

    if ("literal" in item || "whitespace" in item) {
      return;
    }

    if ("optional" in item) {
      validateSequence(runtime, item.optional, `${itemContext}.optional`);
      return;
    }

    if ("repeat" in item) {
      validateAtomRef(runtime, item.repeat.atom, `${itemContext}.repeat.atom`);
      return;
    }

    if ("pattern_ref" in item) {
      validatePatternRef(runtime, item.pattern_ref, `${itemContext}.pattern_ref`);
      return;
    }

    if ("token_source" in item) {
      validateTokenSourceRef(runtime, item.token_source, `${itemContext}.token_source`);
      return;
    }

    if ("atom" in item) {
      validateAtomRef(runtime, item.atom, `${itemContext}.atom`);
      return;
    }

    if ("one_of" in item) {
      item.one_of.forEach((alternative, alternativeIndex) =>
        validateChoiceAlternative(runtime, alternative, `${itemContext}.one_of[${alternativeIndex}]`)
      );
      return;
    }

    if ("enclosure" in item) {
      validateAtomRef(runtime, item.enclosure.inner_atom, `${itemContext}.enclosure.inner_atom`);
    }
  });
}

function validateClassifier(runtime: ParserSyntaxRuntime, classifier: SyntaxLineClassifierClause, context: string): void {
  if ("first_token_source" in classifier) {
    validateTokenSourceRef(runtime, classifier.first_token_source, `${context}.first_token_source`);
    return;
  }

  if ("next_token_source" in classifier) {
    validateTokenSourceRef(runtime, classifier.next_token_source, `${context}.next_token_source`);
    return;
  }

  if ("any_of" in classifier) {
    classifier.any_of.forEach((clause, index) => validateClassifier(runtime, clause, `${context}.any_of[${index}]`));
  }
}

function validateLineKinds(runtime: ParserSyntaxRuntime): void {
  runtime.lineKindsInPrecedenceOrder.forEach((lineKind, index) => {
    const hasStatement = typeof lineKind.statement === "string";
    const hasStatements = Array.isArray(lineKind.statements);
    const context = `line_kinds[${index}] '${lineKind.kind}'`;

    if (hasStatement === hasStatements) {
      throw syntaxError(`invalid line kind declaration for ${context}`);
    }

    validateClassifier(runtime, lineKind.classifier, `${context}.classifier`);

    if (lineKind.statement) {
      validateStatementRef(runtime, lineKind.statement, `${context}.statement`);
    }

    if (lineKind.statements) {
      lineKind.statements.forEach((statementName, statementIndex) =>
        validateStatementRef(runtime, statementName, `${context}.statements[${statementIndex}]`)
      );
    }
  });
}

function validateStatements(runtime: ParserSyntaxRuntime): void {
  const atomFieldCache = new Map<string, Set<string>>();

  for (const [statementName, statement] of runtime.statementsByName) {
    const context = `statements.${statementName}`;

    if (statement.match) {
      validateClassifier(runtime, statement.match, `${context}.match`);
    }

    validateSequence(runtime, statement.sequence ?? [], `${context}.sequence`);
    const captureDescriptors = buildSequenceCaptureDescriptors(runtime, statement.sequence, atomFieldCache);
    validateFixedOrder(statementName, statement, captureDescriptors);
    validateStatementEmitReferences(statementName, statement, captureDescriptors);
  }
}

function validateBlocks(runtime: ParserSyntaxRuntime): void {
  const atomFieldCache = new Map<string, Set<string>>();
  const statementCaptureDescriptors = new Map<string, CaptureDescriptorMap>();

  for (const [statementName, statement] of runtime.statementsByName) {
    statementCaptureDescriptors.set(
      statementName,
      buildSequenceCaptureDescriptors(runtime, statement.sequence, atomFieldCache)
    );
  }

  for (const [blockName, block] of runtime.blocksByName) {
    const context = `blocks.${blockName}`;

    validateStatementRef(runtime, block.header_statement, `${context}.header_statement`);
    validateStatementRef(runtime, block.terminator_statement, `${context}.terminator_statement`);

    block.body_item_kinds.forEach((itemKind, index) => {
      if (runtime.statementsByName.has(itemKind) || runtime.blocksByName.has(itemKind)) {
        return;
      }
      throw syntaxError(`unknown block or statement '${itemKind}' referenced by ${context}.body_item_kinds[${index}]`);
    });

    validateBlockEmitReferences(runtime, blockName, block, statementCaptureDescriptors);
  }
}

function validateAtoms(runtime: ParserSyntaxRuntime): void {
  const atomFieldCache = new Map<string, Set<string>>();

  for (const [atomName, atom] of runtime.atomsByName) {
    const context = `atoms.${atomName}`;

    if ("one_of" in atom) {
      atom.one_of.forEach((alternative, index) =>
        validateChoiceAlternative(runtime, alternative, `${context}.one_of[${index}]`)
      );
      continue;
    }

    if ("sequence" in atom) {
      validateSequence(runtime, atom.sequence, `${context}.sequence`);
      const captureDescriptors = buildSequenceCaptureDescriptors(runtime, atom.sequence, atomFieldCache);
      validateAtomEmitReferences(atomName, atom, captureDescriptors);
    }
  }
}

function validateDocumentConfig(runtime: ParserSyntaxRuntime): void {
  const { document } = runtime.syntax;

  validateStatementRef(
    runtime,
    document.version_declaration.statement_kind,
    "document.version_declaration.statement_kind"
  );

  validateBlockRef(runtime, document.top_level_block_kind, "document.top_level_block_kind");

  document.leading_lines_allowed.forEach((statementName, index) => {
    if (!runtime.statementsByName.has(statementName)) {
      throw syntaxError(
        `unknown statement '${statementName}' referenced by document.leading_lines_allowed[${index}]`
      );
    }
  });

  document.trailing_lines_allowed.forEach((statementName, index) => {
    if (!runtime.statementsByName.has(statementName)) {
      throw syntaxError(
        `unknown statement '${statementName}' referenced by document.trailing_lines_allowed[${index}]`
      );
    }
  });
}

function buildDerivedSet(values: string[]): Set<string> {
  return new Set(values);
}

export function createParserSyntaxRuntime(bundle: Bundle): ParserSyntaxRuntime {
  const syntax = bundle.syntax;
  const tokenSourceEntries = Object.entries(syntax.token_sources).map(([name, config]) => [
    name,
    resolveTokenSource(bundle, name, config)
  ] as const);

  const tokenSourcesByName = new Map(tokenSourceEntries);
  const lineKindsInPrecedenceOrder = [...syntax.line_kinds].sort((left, right) => left.precedence - right.precedence);
  const runtime: ParserSyntaxRuntime = {
    syntax,
    tokenSources: Object.fromEntries(tokenSourceEntries),
    tokenSourcesByName,
    patternsByRef: buildPatterns(syntax),
    lineKindsInPrecedenceOrder,
    lineKindsByKind: new Map(lineKindsInPrecedenceOrder.map((lineKind) => [lineKind.kind, lineKind])),
    statementsByName: new Map(Object.entries(syntax.statements)),
    blocksByName: new Map(Object.entries(syntax.blocks)),
    atomsByName: new Map(Object.entries(syntax.atoms)),
    trailingCommentAllowedStatements: buildDerivedSet(syntax.lexical.trailing_comments_allowed),
    documentLeadingLineKinds: buildDerivedSet(syntax.document.leading_lines_allowed),
    documentTrailingLineKinds: buildDerivedSet(syntax.document.trailing_lines_allowed)
  };

  validateLineKinds(runtime);
  validateStatements(runtime);
  validateBlocks(runtime);
  validateAtoms(runtime);
  validateDocumentConfig(runtime);

  return runtime;
}

export function getTokenSource(runtime: ParserSyntaxRuntime, name: string): ResolvedTokenSource {
  const tokenSource = runtime.tokenSourcesByName.get(name);
  if (!tokenSource) {
    throw syntaxError(`unknown token source '${name}'`);
  }
  return tokenSource;
}

export function getPattern(runtime: ParserSyntaxRuntime, patternRef: string): RegExp {
  const pattern = runtime.patternsByRef.get(patternRef);
  if (!pattern) {
    throw syntaxError(`unknown pattern ref '${patternRef}'`);
  }
  return pattern;
}

export function getStatement(runtime: ParserSyntaxRuntime, statementName: string): SyntaxStatementDefinition {
  const statement = runtime.statementsByName.get(statementName);
  if (!statement) {
    throw syntaxError(`unknown statement '${statementName}'`);
  }
  return statement;
}

export function getBlock(runtime: ParserSyntaxRuntime, blockName: string): SyntaxBlockDefinition {
  const block = runtime.blocksByName.get(blockName);
  if (!block) {
    throw syntaxError(`unknown block '${blockName}'`);
  }
  return block;
}

export function getAtom(runtime: ParserSyntaxRuntime, atomName: string): SyntaxAtomDefinition {
  const atom = runtime.atomsByName.get(atomName);
  if (!atom) {
    throw syntaxError(`unknown atom '${atomName}'`);
  }
  return atom;
}

/** Returns the character rejected by a guard-text atom, if any. */
export function guardTextIssue(text: string, atom: SyntaxAtomDefinition): string | undefined {
  if (!("accepts_any_character_except" in atom)) return undefined;
  return atom.accepts_any_character_except.find((character) => text.includes(character))
    ?? (!atom.line_breaks_allowed && /[\r\n]/.test(text) ? "line break" : undefined);
}
