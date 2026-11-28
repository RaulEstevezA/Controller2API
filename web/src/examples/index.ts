/**
 * Built-in examples, with invented data (personal_web_style UX_GUIDE.md, "Ejemplo incluido"). Each one shows
 * what the tool does with a kind of input; they are also test fixtures.
 *
 * The shop and the library are the controllers CRUD2Controller writes for its own examples, with their
 * controller-contract.json; the tasks are a hand-written NestJS controller that already declares some routes.
 */
import type { LanguageId } from '../core/surface/types.ts'

export interface Example {
  id: 'shop' | 'library' | 'tasks'
  language: LanguageId
  text: string
  /** CRUD2Controller's controller-contract.json, when the controllers come from it */
  contract?: string
}

export type ExampleId = Example['id']

/** An online shop in Java: a controller of CRUD2Controller with its DTOs and its error. */
const SHOP = `package com.example.shop.controller;

import java.math.BigDecimal;
import java.util.List;

// The DTOs of the shop's service (com.example.shop)
public record ProductCreate(String sku, String name, BigDecimal price, Long categoryId) {}

public record ProductRead(Long id, String sku, String name, BigDecimal price) {}

/** No row has the key a controller was given. */
public class NotFoundException extends RuntimeException {
    private final String resource;
    private final Object key;

    public NotFoundException(String resource, Object key) {
        super("No " + resource + " has the key " + key);
        this.resource = resource;
        this.key = key;
    }

    /** The kind of row that was looked for. */
    public String getResource() {
        return resource;
    }

    /** The key it was looked for by. */
    public Object getKey() {
        return key;
    }
}

/**
 * Entry point of the operations on Product: takes what the caller gives, calls ProductService and returns its result.
 * It has nothing of HTTP: the endpoints go on top of it.
 */
public class ProductController {
    private final ProductService productService;

    public ProductController(ProductService productService) {
        this.productService = productService;
    }

    /** Creates a product. Calls ProductService.createProduct. */
    public ProductRead create(ProductCreate input) {
        return productService.createProduct(input);
    }

    /** The product with this key. Calls ProductService.getProduct. */
    public ProductRead get(Long id) {
        return productService.getProduct(id);
    }

    /** The products with this category id. Calls ProductService.listProductsByCategoryId. */
    public List<ProductRead> listByCategoryId(Long categoryId) {
        return productService.listProductsByCategoryId(categoryId);
    }

    /** Changes a product. Calls ProductService.updatePrice. */
    public ProductRead update(Long id, BigDecimal price) {
        return productService.updatePrice(id, price);
    }

    /** Deletes a product. Calls ProductService.deleteProduct. */
    public void delete(Long id) {
        productService.deleteProduct(id);
    }

    /** An operation of its own of the product. Calls ProductService.archiveProduct. */
    public void archiveProduct(Long id) {
        productService.archiveProduct(id);
    }
}
`

/** The shop's controller-contract.json, as CRUD2Controller writes it. */
const SHOP_CONTRACT = `{
  "format": "controller-contract",
  "version": 1,
  "stack": {
    "language": "java",
    "container": "none",
    "execution": "sync"
  },
  "paging": "none",
  "types": [
    {
      "name": "ProductCreate",
      "origin": "crud",
      "fields": [
        {
          "name": "sku",
          "type": "String",
          "kind": "string",
          "optional": false
        },
        {
          "name": "name",
          "type": "String",
          "kind": "string",
          "optional": false
        },
        {
          "name": "price",
          "type": "BigDecimal",
          "kind": "decimal",
          "optional": false
        },
        {
          "name": "categoryId",
          "type": "Long",
          "kind": "integer",
          "optional": false
        }
      ]
    },
    {
      "name": "ProductRead",
      "origin": "crud",
      "fields": [
        {
          "name": "id",
          "type": "Long",
          "kind": "integer",
          "optional": false
        },
        {
          "name": "sku",
          "type": "String",
          "kind": "string",
          "optional": false
        },
        {
          "name": "name",
          "type": "String",
          "kind": "string",
          "optional": false
        },
        {
          "name": "price",
          "type": "BigDecimal",
          "kind": "decimal",
          "optional": false
        }
      ]
    }
  ],
  "errors": [
    {
      "kind": "notFound",
      "name": "NotFoundException",
      "module": "com.example.shop.controller"
    },
    {
      "kind": "notFound",
      "name": "ProductNotFoundException",
      "module": ""
    }
  ],
  "controllers": [
    {
      "name": "ProductController",
      "module": "com.example.shop.controller",
      "calls": "ProductService",
      "resource": "Product",
      "key": {
        "fields": [
          "id"
        ],
        "type": "Long"
      },
      "operations": [
        {
          "name": "create",
          "kind": "create",
          "calls": "createProduct",
          "async": false,
          "parameters": [
            {
              "name": "input",
              "role": "body",
              "type": "ProductCreate",
              "kind": "object",
              "optional": false
            }
          ],
          "returns": {
            "type": "ProductRead",
            "shape": "one"
          },
          "errors": [],
          "todo": false
        },
        {
          "name": "get",
          "kind": "get",
          "calls": "getProduct",
          "async": false,
          "parameters": [
            {
              "name": "id",
              "role": "key",
              "type": "Long",
              "kind": "integer",
              "optional": false
            }
          ],
          "returns": {
            "type": "ProductRead",
            "shape": "one"
          },
          "errors": [
            "notFound"
          ],
          "todo": false
        },
        {
          "name": "listByCategoryId",
          "kind": "listByParent",
          "calls": "listProductsByCategoryId",
          "async": false,
          "parameters": [
            {
              "name": "categoryId",
              "role": "filter",
              "type": "Long",
              "kind": "integer",
              "optional": false,
              "field": "categoryId"
            }
          ],
          "returns": {
            "type": "ProductRead",
            "shape": "many"
          },
          "errors": [],
          "todo": false
        },
        {
          "name": "update",
          "kind": "update",
          "calls": "updatePrice",
          "async": false,
          "parameters": [
            {
              "name": "id",
              "role": "key",
              "type": "Long",
              "kind": "integer",
              "optional": false
            },
            {
              "name": "price",
              "role": "other",
              "type": "BigDecimal",
              "kind": "decimal",
              "optional": false
            }
          ],
          "returns": {
            "type": "ProductRead",
            "shape": "one"
          },
          "errors": [],
          "todo": false
        },
        {
          "name": "delete",
          "kind": "delete",
          "calls": "deleteProduct",
          "async": false,
          "parameters": [
            {
              "name": "id",
              "role": "key",
              "type": "Long",
              "kind": "integer",
              "optional": false
            }
          ],
          "returns": {
            "type": null,
            "shape": "none"
          },
          "errors": [],
          "todo": false
        },
        {
          "name": "archiveProduct",
          "kind": "custom",
          "calls": "archiveProduct",
          "async": false,
          "parameters": [
            {
              "name": "id",
              "role": "other",
              "type": "Long",
              "kind": "integer",
              "optional": false
            }
          ],
          "returns": {
            "type": null,
            "shape": "none"
          },
          "errors": [],
          "todo": false
        }
      ]
    }
  ]
}
`

/** A library in Python: two controllers of CRUD2Controller, one of them with an operation that waits for review. */
const LIBRARY = `from dataclasses import dataclass


@dataclass
class Book:
    isbn: str
    title: str
    author_id: int
    available: bool = True


class NotFoundError(Exception):
    """No row has the key a controller was given."""

    def __init__(self, resource: str, key: object) -> None:
        super().__init__(f"No {resource} has the key {key!r}")
        self.resource = resource
        self.key = key


@dataclass(frozen=True)
class BookResponse:
    """What the controllers return of a Book: its values, apart from the entity."""

    isbn: str
    title: str
    author_id: int
    available: bool

    @classmethod
    def from_entity(cls, book: Book) -> "BookResponse":
        """The response of a Book."""
        return cls(isbn=book.isbn, title=book.title, author_id=book.author_id, available=book.available)


class BookController:
    """Takes what the caller gives, calls BookRepository, as there is no service for it, and returns its result. It has
    nothing of HTTP: the endpoints go on top of it.
    """

    def __init__(self, book_repository: BookRepository) -> None:
        self._book_repository = book_repository

    def find_by_isbn(self, isbn: str) -> BookResponse:
        """The book with this isbn; NotFoundError when there is none. Calls BookRepository.find_by_isbn."""
        found = self._book_repository.find_by_isbn(isbn)
        if found is None:
            raise NotFoundError("Book", isbn)
        return BookResponse.from_entity(found)

    def list_by_author_id(self, author_id: int) -> list[BookResponse]:
        """The books with this author id. Calls BookRepository.list_by_author_id."""
        return [BookResponse.from_entity(item) for item in self._book_repository.list_by_author_id(author_id)]

    def create(self, book: Book) -> BookResponse:
        """Creates a book. Calls BookRepository.save."""
        # TODO: there is no service: the checks and the transaction of this write belong in one.
        return BookResponse.from_entity(self._book_repository.save(book))


class LoanController:
    """Takes what the caller gives, calls LoanService and returns its result. It has nothing of HTTP: the endpoints go
    on top of it.
    """

    def __init__(self, loan_service: LoanService) -> None:
        self._loan_service = loan_service

    def get_loan(self, loan_id):
        """Passed on as it is: what it does waits for review. Calls LoanService.get_loan."""
        # TODO: confirm what get_loan does in CRUD2Controller's design: it reads as get (review). Until then the call is passed on as it is.
        return self._loan_service.get_loan(loan_id)

    def list(self, member_id: int) -> list["Loan"]:
        """The loans. Calls LoanService.list_loans."""
        return self._loan_service.list_loans(member_id)

    def lend_book(self, isbn: str, member_id: int) -> "Loan":
        """An operation of its own of the loan. Calls LoanService.lend_book."""
        return self._loan_service.lend_book(isbn, member_id)

    def return_book(self, loan_id: int) -> None:
        """An operation of its own of the loan. Calls LoanService.return_book."""
        self._loan_service.return_book(loan_id)
`

/** The library's controller-contract.json, as CRUD2Controller writes it. */
const LIBRARY_CONTRACT = `{
  "format": "controller-contract",
  "version": 1,
  "stack": {
    "language": "python",
    "container": "none",
    "execution": "sync"
  },
  "paging": "none",
  "types": [
    {
      "name": "BookResponse",
      "origin": "generated",
      "module": "controllers.responses",
      "fields": [
        {
          "name": "isbn",
          "type": "str",
          "kind": "string",
          "optional": false
        },
        {
          "name": "title",
          "type": "str",
          "kind": "string",
          "optional": false
        },
        {
          "name": "author_id",
          "type": "int",
          "kind": "integer",
          "optional": false
        },
        {
          "name": "available",
          "type": "bool",
          "kind": "boolean",
          "optional": false
        }
      ]
    },
    {
      "name": "Book",
      "origin": "crud",
      "fields": [
        {
          "name": "isbn",
          "type": "str",
          "kind": "string",
          "optional": false
        },
        {
          "name": "title",
          "type": "str",
          "kind": "string",
          "optional": false
        },
        {
          "name": "author_id",
          "type": "int",
          "kind": "integer",
          "optional": false
        },
        {
          "name": "available",
          "type": "bool",
          "kind": "boolean",
          "optional": false
        }
      ]
    }
  ],
  "errors": [
    {
      "kind": "notFound",
      "name": "NotFoundError",
      "module": "controllers.errors"
    }
  ],
  "controllers": [
    {
      "name": "BookController",
      "module": "controllers.book",
      "calls": "BookRepository",
      "resource": "Book",
      "key": null,
      "operations": [
        {
          "name": "find_by_isbn",
          "kind": "find",
          "calls": "find_by_isbn",
          "async": false,
          "parameters": [
            {
              "name": "isbn",
              "role": "filter",
              "type": "str",
              "kind": "string",
              "optional": false,
              "field": "isbn"
            }
          ],
          "returns": {
            "type": "BookResponse",
            "shape": "one"
          },
          "errors": [
            "notFound"
          ],
          "todo": false
        },
        {
          "name": "list_by_author_id",
          "kind": "listByParent",
          "calls": "list_by_author_id",
          "async": false,
          "parameters": [
            {
              "name": "author_id",
              "role": "filter",
              "type": "int",
              "kind": "integer",
              "optional": false,
              "field": "author_id"
            }
          ],
          "returns": {
            "type": "BookResponse",
            "shape": "many"
          },
          "errors": [],
          "todo": false
        },
        {
          "name": "create",
          "kind": "create",
          "calls": "save",
          "async": false,
          "parameters": [
            {
              "name": "book",
              "role": "body",
              "type": "Book",
              "kind": "object",
              "optional": false
            }
          ],
          "returns": {
            "type": "BookResponse",
            "shape": "one"
          },
          "errors": [],
          "todo": true
        }
      ]
    },
    {
      "name": "LoanController",
      "module": "controllers.loan",
      "calls": "LoanService",
      "resource": "Loan",
      "key": null,
      "operations": [
        {
          "name": "get_loan",
          "kind": "custom",
          "calls": "get_loan",
          "async": false,
          "parameters": [
            {
              "name": "loan_id",
              "role": "other",
              "type": null,
              "kind": null,
              "optional": false
            }
          ],
          "returns": {
            "type": null,
            "shape": "one"
          },
          "errors": [],
          "todo": true
        },
        {
          "name": "list",
          "kind": "list",
          "calls": "list_loans",
          "async": false,
          "parameters": [
            {
              "name": "member_id",
              "role": "other",
              "type": "int",
              "kind": "integer",
              "optional": false
            }
          ],
          "returns": {
            "type": "\\"Loan\\"",
            "shape": "many"
          },
          "errors": [],
          "todo": false
        },
        {
          "name": "lend_book",
          "kind": "custom",
          "calls": "lend_book",
          "async": false,
          "parameters": [
            {
              "name": "isbn",
              "role": "other",
              "type": "str",
              "kind": "string",
              "optional": false
            },
            {
              "name": "member_id",
              "role": "other",
              "type": "int",
              "kind": "integer",
              "optional": false
            }
          ],
          "returns": {
            "type": "\\"Loan\\"",
            "shape": "one"
          },
          "errors": [],
          "todo": false
        },
        {
          "name": "return_book",
          "kind": "custom",
          "calls": "return_book",
          "async": false,
          "parameters": [
            {
              "name": "loan_id",
              "role": "other",
              "type": "int",
              "kind": "integer",
              "optional": false
            }
          ],
          "returns": {
            "type": null,
            "shape": "none"
          },
          "errors": [],
          "todo": false
        }
      ]
    }
  ]
}
`

/** Tasks in TypeScript: a hand-written NestJS controller with some routes declared and others missing. */
const TASKS = `import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common'

export interface Task {
  id: number
  title: string
  done: boolean
  dueOn?: string
}

export interface TaskCreate {
  title: string
  dueOn?: string
}

export class TaskNotFoundError extends Error {}

/** Written by hand: two routes are declared, the rest are not yet. */
@Controller('tasks')
export class TaskController {
  constructor(private readonly tasks: TaskService) {}

  @Get()
  list(): Promise<Task[]> {
    return this.tasks.list()
  }

  @Get(':id')
  get(id: number): Promise<Task> {
    return this.tasks.get(id)
  }

  create(input: TaskCreate): Promise<Task> {
    return this.tasks.create(input)
  }

  delete(id: number): Promise<void> {
    return this.tasks.delete(id)
  }

  complete(id: number): Promise<Task> {
    return this.tasks.complete(id)
  }
}
`

export const EXAMPLES: readonly Example[] = [
  { id: 'shop', language: 'java', text: SHOP, contract: SHOP_CONTRACT },
  { id: 'library', language: 'python', text: LIBRARY, contract: LIBRARY_CONTRACT },
  { id: 'tasks', language: 'typescript', text: TASKS },
]

/** The example with this id. */
export const exampleOf = (id: ExampleId): Example => EXAMPLES.find((example) => example.id === id)!
