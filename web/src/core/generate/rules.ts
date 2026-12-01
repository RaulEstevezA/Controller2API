/**
 * The rules a DTO declares on its fields, read from its annotations, the same in every language: lengths, ranges
 * and e-mail addresses. They are checked in the HTTP layer at the validation level "HTTP and the rules of the DTO"
 * (decision 23), answered as 422, and described in the OpenAPI contract. Each language's usual way of writing them
 * is read (Bean Validation, DataAnnotations, Symfony's Assert, class-validator, pydantic's Field); patterns and
 * strict comparisons are not, and stay with the controller.
 */
import type { Annotation, FieldDecl } from '../code/declarations.ts'

export interface FieldRules {
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  email?: boolean
}

const simple = (name: string) => name.split(/[.\\]/).pop()!

/** The parts of an annotation's arguments at the top level: `min = 2, max = 40` → [`min = 2`, `max = 40`]. */
function parts(args: string): string[] {
  const result: string[] = []
  let depth = 0
  let current = ''
  for (const char of args) {
    if ('([{'.includes(char)) depth++
    if (')]}'.includes(char)) depth--
    if (char === ',' && depth === 0) {
      result.push(current.trim())
      current = ''
    } else current += char
  }
  if (current.trim() !== '') result.push(current.trim())
  return result
}

/** A number written in an argument: `40`, `"1.5"`, `'3'`; `undefined` when it is not one. */
function numberOf(text: string | undefined): number | undefined {
  if (text === undefined) return undefined
  const value = Number(text.trim().replace(/^["']|["']$/g, ''))
  return Number.isFinite(value) ? value : undefined
}

/** The value of an argument by its name (`max = 40`, `max: 40`, `MinimumLength = 3`), else by its position. */
function argument(args: string | undefined, names: string[], position: number | null): number | undefined {
  if (!args) return undefined
  const list = parts(args.replace(/^\(|\)$/g, ''))
  for (const item of list) {
    const match = /^([A-Za-z_]\w*)\s*[:=]\s*(.+)$/.exec(item)
    if (match && names.includes(match[1])) return numberOf(match[2])
  }
  if (position === null) return undefined
  const positional = list.filter((item) => !/^[A-Za-z_]\w*\s*[:=]/.test(item))
  return numberOf(positional[position])
}

/** The rules one annotation says. */
function rulesOfAnnotation(annotation: Annotation): FieldRules {
  const name = simple(annotation.name)
  const args = annotation.args
  switch (name) {
    // Bean Validation (Java), Hibernate's Length, Symfony's Assert\Length, class-validator's Length
    case 'Size':
    case 'Length':
      return { minLength: argument(args, ['min'], 0), maxLength: argument(args, ['max'], 1) }
    case 'Min':
    case 'DecimalMin':
    case 'GreaterThanOrEqual':
      return { minimum: argument(args, ['value'], 0) }
    case 'Max':
    case 'DecimalMax':
    case 'LessThanOrEqual':
      return { maximum: argument(args, ['value'], 0) }
    case 'Email':
    case 'EmailAddress':
    case 'IsEmail':
      return { email: true }
    case 'NotBlank':
    case 'NotEmpty':
    case 'IsNotEmpty':
      return { minLength: 1 }
    // DataAnnotations (C#)
    case 'StringLength':
      return { maxLength: argument(args, ['maximumLength'], 0), minLength: argument(args, ['MinimumLength'], null) }
    case 'MaxLength':
      return { maxLength: argument(args, ['length'], 0) }
    case 'MinLength':
      return { minLength: argument(args, ['length'], 0) }
    case 'Range':
      return { minimum: argument(args, ['min', 'minimum'], 0), maximum: argument(args, ['max', 'maximum'], 1) }
    default:
      return {}
  }
}

/** The rules pydantic's `Field(...)`, `constr(...)` or `conint(...)` say in a Python type, and `EmailStr`. */
function rulesOfPythonType(typeText: string): FieldRules {
  const rules: FieldRules = {}
  if (/\bEmailStr\b/.test(typeText)) rules.email = true
  const call = /\b(?:Field|constr|conint|confloat|condecimal)\(([^)]*)\)/.exec(typeText)
  if (!call) return rules
  return {
    ...rules,
    minLength: argument(call[1], ['min_length'], null),
    maxLength: argument(call[1], ['max_length'], null),
    minimum: argument(call[1], ['ge'], null),
    maximum: argument(call[1], ['le'], null),
  }
}

/** Only the rules that are there. */
function defined(rules: FieldRules): FieldRules {
  return Object.fromEntries(Object.entries(rules).filter(([, value]) => value !== undefined)) as FieldRules
}

/** The rules of a field or a parameter, from its annotations and, in Python, its type; `undefined` without any. */
export function rulesOf(field: Pick<FieldDecl, 'annotations' | 'typeText'>): FieldRules | undefined {
  const rules = defined(Object.assign({}, ...field.annotations.map(rulesOfAnnotation), rulesOfPythonType(field.typeText)))
  return Object.keys(rules).length > 0 ? rules : undefined
}

/** A text of a string kind that keeps the rules: an address when it must be one, else long enough and short enough. */
export function stringSample(rules: FieldRules | undefined): string {
  if (rules?.email) return 'someone@example.com'
  const length = Math.min(Math.max(6, rules?.minLength ?? 0), rules?.maxLength ?? Infinity)
  return 'sample'.padEnd(length, 'x').slice(0, length)
}

/** A number that keeps the rules. */
export function numberSample(rules: FieldRules | undefined, fallback: number): number {
  let value = fallback
  if (rules?.minimum !== undefined && value < rules.minimum) value = rules.minimum
  if (rules?.maximum !== undefined && value > rules.maximum) value = rules.maximum
  return value
}

/** A value that breaks one of the rules, to test that it is answered as 422; `null` when nothing can break them. */
export function brokenSample(rules: FieldRules | undefined, kind: string | null): unknown {
  if (!rules) return null
  if (kind === 'string' || kind === null) {
    if (rules.maxLength !== undefined) return 'x'.repeat(rules.maxLength + 1)
    if (rules.minLength !== undefined && rules.minLength > 0) return 'x'.repeat(rules.minLength - 1)
    if (rules.email) return 'not-an-address'
  }
  if (kind === 'integer' || kind === 'number' || kind === 'decimal') {
    if (rules.maximum !== undefined) return rules.maximum + 1
    if (rules.minimum !== undefined) return rules.minimum - 1
  }
  return null
}
