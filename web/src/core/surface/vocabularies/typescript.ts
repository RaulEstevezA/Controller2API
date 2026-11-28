/**
 * What TypeScript says about controllers: the `@Controller` decorator of NestJS. A controller of
 * CRUD2Controller has none and is found by its name (`ProductController`).
 */
import type { Vocabulary } from '../build.ts'

export const TYPESCRIPT_VOCABULARY: Vocabulary = {
  language: 'typescript',
  generics: '<>',
  roleAnnotations: { Controller: 'controller' },
  frameworkInterfaces: [],
}
