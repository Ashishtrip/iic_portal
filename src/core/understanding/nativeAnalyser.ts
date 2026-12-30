// Phase-2 NATIVE analyser interface built around web-tree-sitter WASM grammars.
// Parses source files statically (NEVER executes repository code!) across:
// JS/TS, Python, Java, C, C++, C#, PHP, SQL, and HTML/CSS file-level nodes.
// Includes a deterministic regex fallback when WASM grammar binaries are not bundled in the runtime.

import { ImportedGraphPayload, validateSafeRepoPath } from './importer';
import { redactSecretsInText, toSafePlainText } from './secretScanner';
import { SummaryProvider } from './summaryProviders';
import { GraphEdge, GraphNode } from '../types';

export const SUPPORTED_NATIVE_LANGUAGES = [
  'TypeScript',
  'JavaScript',
  'Python',
  'Java',
  'C',
  'C++',
  'C#',
  'PHP',
  'SQL',
  'HTML',
  'CSS',
] as const;

export interface SourceFileInput {
  path: string;
  content: string;
}

export interface TreeSitterLoader {
  isAvailable(): boolean;
  parseImportsAndSymbols(file: SourceFileInput, language: string): Promise<{
    imports: string[];
    symbols: Array<{ name: string; kind: 'CLASS' | 'FUNCTION' | 'INTERFACE' | 'TABLE' }>;
    engine: 'web-tree-sitter' | 'static-regex-fallback';
  }>;
}

function detectLanguage(path: string): string | null {
  const ext = path.split('.').pop()?.toLowerCase();
  const map: Record<string, string> = {
    ts: 'TypeScript',
    tsx: 'TypeScript',
    js: 'JavaScript',
    jsx: 'JavaScript',
    mjs: 'JavaScript',
    cjs: 'JavaScript',
    py: 'Python',
    java: 'Java',
    c: 'C',
    h: 'C',
    cpp: 'C++',
    cc: 'C++',
    hpp: 'C++',
    cs: 'C#',
    php: 'PHP',
    sql: 'SQL',
    html: 'HTML',
    htm: 'HTML',
    css: 'CSS',
    scss: 'CSS',
  };
  return ext ? map[ext] ?? null : null;
}

// Default loader: checks web-tree-sitter presence and uses deterministic static regex fallback
// when language .wasm grammar files are not pre-installed.
export class DefaultTreeSitterLoader implements TreeSitterLoader {
  isAvailable(): boolean {
    // WASM language grammar files (.wasm) are not bundled in this MVP environment.
    return false;
  }

  async parseImportsAndSymbols(
    file: SourceFileInput,
    language: string
  ): Promise<{
    imports: string[];
    symbols: Array<{ name: string; kind: 'CLASS' | 'FUNCTION' | 'INTERFACE' | 'TABLE' }>;
    engine: 'web-tree-sitter' | 'static-regex-fallback';
  }> {
    const content = file.content;
    const imports: string[] = [];
    const symbols: Array<{ name: string; kind: 'CLASS' | 'FUNCTION' | 'INTERFACE' | 'TABLE' }> = [];

    if (language === 'TypeScript' || language === 'JavaScript') {
      for (const m of content.matchAll(/(?:import|export)\s+(?:[\s\S]*?from\s+)?['"]([^'"]+)['"]/g)) {
        imports.push(m[1]);
      }
      for (const m of content.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        imports.push(m[1]);
      }
      for (const m of content.matchAll(/\bclass\s+([A-Za-z_]\w*)/g)) {
        symbols.push({ name: m[1], kind: 'CLASS' });
      }
      for (const m of content.matchAll(/\binterface\s+([A-Za-z_]\w*)/g)) {
        symbols.push({ name: m[1], kind: 'INTERFACE' });
      }
      for (const m of content.matchAll(/\bfunction\s+([A-Za-z_]\w*)/g)) {
        symbols.push({ name: m[1], kind: 'FUNCTION' });
      }
    } else if (language === 'Python') {
      for (const m of content.matchAll(/^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))/gm)) {
        imports.push(m[1] || m[2]);
      }
      for (const m of content.matchAll(/^\s*class\s+([A-Za-z_]\w*)/gm)) {
        symbols.push({ name: m[1], kind: 'CLASS' });
      }
      for (const m of content.matchAll(/^\s*def\s+([A-Za-z_]\w*)/gm)) {
        symbols.push({ name: m[1], kind: 'FUNCTION' });
      }
    } else if (language === 'Java' || language === 'C#') {
      for (const m of content.matchAll(/^\s*(?:import|using)\s+([\w.]+);/gm)) {
        imports.push(m[1]);
      }
      for (const m of content.matchAll(/\bclass\s+([A-Za-z_]\w*)/g)) {
        symbols.push({ name: m[1], kind: 'CLASS' });
      }
      for (const m of content.matchAll(/\binterface\s+([A-Za-z_]\w*)/g)) {
        symbols.push({ name: m[1], kind: 'INTERFACE' });
      }
    } else if (language === 'C' || language === 'C++') {
      for (const m of content.matchAll(/#include\s+["<]([^">]+)[">]/g)) {
        imports.push(m[1]);
      }
      for (const m of content.matchAll(/\bclass\s+([A-Za-z_]\w*)/g)) {
        symbols.push({ name: m[1], kind: 'CLASS' });
      }
    } else if (language === 'PHP') {
      for (const m of content.matchAll(/(?:require|include)(?:_once)?\s*[\s(]*['"]([^'"]+)['"]/g)) {
        imports.push(m[1]);
      }
      for (const m of content.matchAll(/\bclass\s+([A-Za-z_]\w*)/g)) {
        symbols.push({ name: m[1], kind: 'CLASS' });
      }
    } else if (language === 'SQL') {
      for (const m of content.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][\w.]*)/gi)) {
        symbols.push({ name: m[1], kind: 'TABLE' });
      }
    }
    // HTML & CSS intentionally produce file-level nodes only.

    return { imports, symbols, engine: 'static-regex-fallback' };
  }
}

export async function runNativeStaticAnalysis(params: {
  files: SourceFileInput[];
  allowedLanguages?: string[];
  maxFiles?: number;
  summaryProvider?: SummaryProvider;
  loader?: TreeSitterLoader;
}): Promise<{
  payload: ImportedGraphPayload;
  tokensIn: number;
  tokensOut: number;
  estimatedCostInr: number;
  model: string | null;
}> {
  const loader = params.loader ?? new DefaultTreeSitterLoader();
  const maxFiles = params.maxFiles ?? 5000;
  const allowSet = params.allowedLanguages?.length
    ? new Set(params.allowedLanguages.map((l) => l.toLowerCase()))
    : null;

  const limitedFiles = params.files.slice(0, maxFiles);
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const fileNodeIdByPath = new Map<string, string>();
  const fileNodeIdByBasename = new Map<string, string>();
  let redactedSecretCount = 0;
  const redactedCats = new Set<string>();

  const pendingImports: Array<{ fromId: string; spec: string }> = [];

  for (const f of limitedFiles) {
    const safePath = validateSafeRepoPath(f.path);
    if (!safePath) continue;
    const language = detectLanguage(safePath);
    if (!language) continue;
    if (allowSet && !allowSet.has(language.toLowerCase())) continue;

    // Secret scan raw snippet preview
    const scan = redactSecretsInText(f.content.slice(0, 4000));
    if (scan.redactionCount > 0) {
      redactedSecretCount += scan.redactionCount;
      scan.categories.forEach((c) => redactedCats.add(c));
    }

    const fileId = `file:${safePath}`;
    const name = safePath.split('/').pop() ?? safePath;
    const folderIdx = safePath.lastIndexOf('/');
    const folder = folderIdx > 0 ? safePath.slice(0, folderIdx) : '.';

    nodes.push({
      id: fileId,
      kind: /test|spec/i.test(name) ? 'TEST' : 'FILE',
      name,
      path: safePath,
      folder,
      language,
      layerInferred: true,
      loc: f.content.split('\n').length,
      docPresent: /\/\*\*|"""|'''|#\s/.test(f.content.slice(0, 500)),
    });
    fileNodeIdByPath.set(safePath, fileId);
    fileNodeIdByPath.set(safePath.replace(/\.[^.]+$/, ''), fileId);
    fileNodeIdByBasename.set(name.replace(/\.[^.]+$/, '').toLowerCase(), fileId);

    const parsed = await loader.parseImportsAndSymbols(f, language);
    for (const imp of parsed.imports) {
      pendingImports.push({ fromId: fileId, spec: imp });
    }
    for (const sym of parsed.symbols.slice(0, 30)) {
      const symId = `sym:${safePath}:${sym.name}`;
      nodes.push({
        id: symId,
        kind: sym.kind,
        name: sym.name,
        path: safePath,
        folder,
        language,
        layerInferred: true,
      });
      edges.push({
        id: `e_contains_${edges.length + 1}`,
        from: fileId,
        to: symId,
        kind: 'CONTAINS',
        weight: 1,
      });
    }
  }

  // Resolve internal import edges deterministically
  const edgeKeys = new Set<string>(edges.map((e) => `${e.from}|${e.to}|${e.kind}`));
  for (const imp of pendingImports) {
    const cleaned = imp.spec.replace(/^\.\//, '').replace(/\.[jt]sx?$|\.py$/i, '');
    const seg = cleaned.split('/').pop()?.toLowerCase() ?? '';
    const targetId =
      fileNodeIdByPath.get(cleaned) ??
      fileNodeIdByPath.get(imp.spec) ??
      fileNodeIdByBasename.get(seg);
    if (targetId && targetId !== imp.fromId) {
      const key = `${imp.fromId}|${targetId}|IMPORTS`;
      if (!edgeKeys.has(key)) {
        edgeKeys.add(key);
        edges.push({
          id: `e_imp_${edges.length + 1}`,
          from: imp.fromId,
          to: targetId,
          kind: 'IMPORTS',
          weight: 1,
        });
      }
    }
  }

  // Optional summarisation pass
  let tokensIn = 0;
  let tokensOut = 0;
  let estimatedCostInr = 0;
  let model: string | null = null;
  if (params.summaryProvider && params.summaryProvider.mode !== 'NONE') {
    const fileNodes = nodes.filter((n) => n.kind === 'FILE' || n.kind === 'TEST');
    const batch = await params.summaryProvider.summariseNodes(
      fileNodes.slice(0, 25).map((n) => ({
        id: n.id,
        name: n.name,
        kind: n.kind,
        path: n.path,
      }))
    );
    tokensIn = batch.tokensIn;
    tokensOut = batch.tokensOut;
    estimatedCostInr = batch.estimatedCostInr;
    model = batch.model;
    for (const n of nodes) {
      if (batch.summaries[n.id]) {
        n.summary = toSafePlainText(batch.summaries[n.id], 320);
        n.docPresent = true;
      }
    }
  }

  return {
    payload: {
      toolVersion: loader.isAvailable() ? 'web-tree-sitter-wasm' : 'native-static-regex-fallback-v1',
      schemaVariant: 'native-ast',
      synthetic: false,
      nodes,
      edges,
      layers: [],
      clusters: [],
      tour: [],
      domain: { entities: [], flows: [] },
      redactedSecretCount,
      redactedCategories: Array.from(redactedCats),
      warnings: loader.isAvailable()
        ? []
        : ['web-tree-sitter WASM grammars not bundled; used deterministic static regex fallback.'],
    },
    tokensIn,
    tokensOut,
    estimatedCostInr,
    model,
  };
}
