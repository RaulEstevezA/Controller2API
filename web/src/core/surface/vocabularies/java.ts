/**
 * What Java says about controllers: the stereotypes of Spring MVC. A controller of CRUD2Controller has none
 * of them and is found by its name (`ProductController`).
 */
import type { Vocabulary } from '../build.ts'

export const JAVA_VOCABULARY: Vocabulary = {
  language: 'java',
  generics: '<>',
  roleAnnotations: { RestController: 'controller', Controller: 'controller' },
  frameworkInterfaces: [],
}
