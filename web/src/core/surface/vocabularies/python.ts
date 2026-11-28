/**
 * What Python says about controllers: the views and view sets of Django REST Framework and Django's
 * class-based views. A controller of CRUD2Controller has none of them and is found by its name
 * (`ProductController`).
 */
import { controllerBases, type Vocabulary } from '../build.ts'

export const PYTHON_VOCABULARY: Vocabulary = {
  language: 'python',
  generics: '[]',
  roleAnnotations: {},
  frameworkInterfaces: controllerBases(
    'APIView',
    'GenericAPIView',
    'ViewSet',
    'GenericViewSet',
    'ModelViewSet',
    'ReadOnlyModelViewSet',
    'View',
  ),
}
