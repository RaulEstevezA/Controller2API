/**
 * What C# says about controllers: ASP.NET Core's `[ApiController]` attribute and its controller base
 * classes. A controller of CRUD2Controller has none of them and is found by its name (`ProductController`).
 */
import { controllerBases, type Vocabulary } from '../build.ts'

export const CSHARP_VOCABULARY: Vocabulary = {
  language: 'csharp',
  generics: '<>',
  roleAnnotations: { ApiController: 'controller' },
  frameworkInterfaces: controllerBases('ControllerBase', 'Controller'),
}
