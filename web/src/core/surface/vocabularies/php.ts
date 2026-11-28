/**
 * What PHP says about controllers: the base classes of Laravel and Symfony and Symfony's `#[AsController]`.
 * A controller of CRUD2Controller has none of them and is found by its name (`ProductController`).
 */
import { controllerBases, type Vocabulary } from '../build.ts'

export const PHP_VOCABULARY: Vocabulary = {
  language: 'php',
  generics: '<>',
  roleAnnotations: { AsController: 'controller' },
  frameworkInterfaces: controllerBases('Controller', 'AbstractController'),
}
