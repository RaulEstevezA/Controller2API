/**
 * Syntax highlighting of the code editor: the five languages CRUD2Controller reads and writes, and the
 * formats of the files around a generated project. Each one is downloaded only when it is first shown.
 */
import { LanguageSupport, StreamLanguage, type StreamParser } from '@codemirror/language'

const legacy = (parser: StreamParser<unknown>) => new LanguageSupport(StreamLanguage.define(parser))

// Loaded on demand: only the languages being viewed are downloaded
const LOADERS: Record<string, () => Promise<LanguageSupport>> = {
  python: async () => (await import('@codemirror/lang-python')).python(),
  java: async () => (await import('@codemirror/lang-java')).java(),
  typescript: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: true }),
  javascript: async () => (await import('@codemirror/lang-javascript')).javascript(),
  php: async () => (await import('@codemirror/lang-php')).php({ plain: false }),
  csharp: async () => legacy((await import('@codemirror/legacy-modes/mode/clike')).csharp),
  json: async () => (await import('@codemirror/lang-json')).json(),
  xml: async () => (await import('@codemirror/lang-xml')).xml(),
  markdown: async () => (await import('@codemirror/lang-markdown')).markdown(),
  toml: async () => legacy((await import('@codemirror/legacy-modes/mode/toml')).toml),
  properties: async () => legacy((await import('@codemirror/legacy-modes/mode/properties')).properties),
  yaml: async () => legacy((await import('@codemirror/legacy-modes/mode/yaml')).yaml),
  text: async () => new LanguageSupport(StreamLanguage.define({ token: (stream) => (stream.skipToEnd(), null) })),
}

const cache = new Map<string, Promise<LanguageSupport>>()

/** Highlighting for a language or a file format; plain text for an unknown one. */
export function editorLanguage(id: string): Promise<LanguageSupport> {
  if (!cache.has(id)) cache.set(id, (LOADERS[id] ?? LOADERS.text)())
  return cache.get(id)!
}

/** The highlighting of a file, by its name. */
export function languageOfFile(path: string): string {
  const name = path.split('/').pop() ?? path
  if (name === '.env.example' || name.endsWith('.properties') || name.endsWith('.ini')) return 'properties'
  const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : ''
  const byExtension: Record<string, string> = {
    py: 'python',
    ts: 'typescript',
    js: 'javascript',
    mjs: 'javascript',
    java: 'java',
    cs: 'csharp',
    csproj: 'xml',
    php: 'php',
    json: 'json',
    xml: 'xml',
    md: 'markdown',
    toml: 'toml',
    yaml: 'yaml',
    yml: 'yaml',
  }
  return byExtension[extension] ?? 'text'
}
