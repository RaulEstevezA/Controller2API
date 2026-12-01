import { MaxLength, MinLength } from 'class-validator'
import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common'

export interface Task {
  id: number
  title: string
  done: boolean
  dueOn?: string
}

/** What creates a task, with the rules its values keep. */
export class TaskCreate {
  @MinLength(1)
  @MaxLength(120)
  title!: string

  dueOn?: string
}

export class TaskNotFoundError extends Error {}

export interface TaskService {
  list(offset: number, limit: number): Promise<Task[]>
  get(id: number): Promise<Task>
  create(input: TaskCreate): Promise<Task>
  delete(id: number): Promise<void>
  complete(id: number): Promise<Task>
}

/** Written by hand: one route is declared, the rest are not yet. */
@Controller('tasks')
export class TaskController {
  constructor(private readonly tasks: TaskService) {}

  list(offset: number, limit: number): Promise<Task[]> {
    return this.tasks.list(offset, limit)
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
