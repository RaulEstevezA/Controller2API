/**
 * The verification scenarios: an input (controllers written by hand, or by CRUD2Controller over DB2CRUD's code),
 * the framework to write its HTTP layer in, and every combination of authentication and validation. Each one is
 * written with the minimal application (decision 21), so it builds and runs on its own.
 *
 * The inputs are in projects/: each one keeps the controllers, their types and errors, and the services they
 * call, with rules in their DTOs so the validation of those rules is tested too.
 */

/** An input, the files of it that are read as the controllers, and who may call what in it. */
const INPUTS = {
  'java-shop': { language: 'java', include: /^src\/main\/java\/.*\.java$/, roles: [['ProductController.delete', ['admin']]] },
  'python-library': { language: 'python', include: /^controllers\/.*\.py$/, roles: [['LoanController.return_book', ['librarian']]] },
  'typescript-tasks': { language: 'typescript', include: /^src\/.*\.ts$/, roles: [['TaskController.delete', ['admin']]] },
  'typescript-tasks-plain': { language: 'typescript', include: /^src\/.*\.ts$/, roles: [['TaskController.delete', ['admin']]] },
  'csharp-orders': { language: 'csharp', include: /^src\/.*\.cs$/, roles: [['OrderController.CancelAsync', ['admin']]] },
  'php-library': { language: 'php', include: /^src\/.*\.php$/, roles: [['BookController.delete', ['librarian']]] },
}

/** The framework each input is written in, and the folder name of its scenarios. */
const TARGETS = [
  ['springBoot', 'java-shop'],
  ['fastapi', 'python-library'],
  ['djangoRest', 'python-library'],
  ['express', 'typescript-tasks-plain'],
  ['nestjs', 'typescript-tasks'],
  ['aspnetCore', 'csharp-orders'],
  ['laravel', 'php-library'],
  ['symfony', 'php-library'],
]

const AUTHS = ['jwt', 'apiKey', 'none']
const VALIDATIONS = ['http', 'rules', 'none']

/** @type {{ id: string; input: string; framework: string; language: string; include: RegExp; settings: object; roles: [string, string[]][] }[]} */
export const SCENARIOS = TARGETS.flatMap(([framework, input]) =>
  AUTHS.flatMap((auth) =>
    VALIDATIONS.map((validation) => ({
      id: `${framework}-${auth}-${validation}`,
      input,
      framework,
      ...INPUTS[input],
      settings: { framework, auth, validation, hasApp: false },
    })),
  ),
)
